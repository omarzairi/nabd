import {
  Consumer,
  MessagesStreamFallbackModes,
  MessagesStreamModes,
  Producer,
  ProduceAcks,
  stringDeserializer,
  stringSerializer,
  type Message,
  type MessagesStream,
} from '@platformatic/kafka';
import { withMessageContext } from '../observability/messaging.js';
import type { OutboundRecord, RawMessage, RecordSender } from './kafka-types.js';
import type { MessageProcessor } from './message-processor.js';

/**
 * Kafka adapters built on @platformatic/kafka (ADR-001). Keys and headers are UTF-8 strings (CloudEvents binary
 * mode); values stay raw bytes so a dead-lettered record is copied byte for byte.
 */

type Logger = {
  info(details: Record<string, unknown>, message: string): void;
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
};

const rawValue = (data?: Buffer) => data;

export interface KafkaSettings {
  bootstrapBrokers: string[];
  clientId: string;
}

/** Producer shared by the command publisher and the Dead Letter Channel (acks = all, idempotent producer). */
export class KafkaRecordSender implements RecordSender {
  private readonly producer: Producer<string, Buffer, string, string>;

  constructor(settings: KafkaSettings) {
    this.producer = new Producer<string, Buffer, string, string>({
      clientId: `${settings.clientId}-producer`,
      bootstrapBrokers: settings.bootstrapBrokers,
      idempotent: true,
      timeout: 10_000,
      retries: 3,
      serializers: {
        key: stringSerializer,
        value: rawValue,
        headerKey: stringSerializer,
        headerValue: stringSerializer,
      },
    });
  }

  async send(record: OutboundRecord): Promise<void> {
    await this.producer.send({
      acks: ProduceAcks.ALL,
      messages: [
        {
          topic: record.topic,
          ...(record.key === null ? {} : { key: record.key }),
          value: record.value,
          headers: new Map(Object.entries(record.headers)),
        },
      ],
    });
  }

  async close(): Promise<void> {
    await this.producer.close();
  }
}

export interface ConsumerSettings extends KafkaSettings {
  groupId: string;
  topics: readonly string[];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Event-driven consumer of the read-model topics (consumer group `clinical-dashboard`). Records are processed one
 * at a time per stream, which keeps the per-patient order given by the partition key, and committed manually once
 * the processor has projected or dead-lettered them (at-least-once). If even the DLQ is unreachable the record is
 * retried with backoff instead of being skipped.
 */
export class KafkaEventConsumer {
  private consumer: Consumer<string, Buffer, string, string> | null = null;
  private stream: MessagesStream<string, Buffer, string, string> | null = null;
  private loop: Promise<void> | null = null;
  private running = false;
  private stopping = false;

  constructor(
    private readonly settings: ConsumerSettings,
    private readonly processor: MessageProcessor,
    private readonly logger: Logger,
  ) {}

  async start(): Promise<void> {
    this.consumer = new Consumer<string, Buffer, string, string>({
      clientId: `${this.settings.clientId}-consumer`,
      groupId: this.settings.groupId,
      bootstrapBrokers: this.settings.bootstrapBrokers,
      timeout: 10_000,
      retries: 10,
      retryDelay: 1_000,
      deserializers: {
        key: stringDeserializer,
        value: rawValue,
        headerKey: stringDeserializer,
        headerValue: stringDeserializer,
      },
    });
    this.stream = await this.consumer.consume({
      topics: [...this.settings.topics],
      autocommit: false,
      mode: MessagesStreamModes.COMMITTED,
      fallbackMode: MessagesStreamFallbackModes.EARLIEST,
      sessionTimeout: 30_000,
      heartbeatInterval: 3_000,
    });
    this.running = true;
    this.loop = this.run(this.stream);
    this.logger.info({ topics: this.settings.topics, groupId: this.settings.groupId }, 'kafka consumer started');
  }

  isRunning(): boolean {
    return this.running;
  }

  private async run(stream: MessagesStream<string, Buffer, string, string>): Promise<void> {
    try {
      for await (const message of stream) {
        await this.handle(message);
        if (this.stopping) break;
      }
    } catch (error) {
      if (!this.stopping) this.logger.error({ err: error }, 'kafka consumer stopped on error');
    } finally {
      this.running = false;
    }
  }

  private async handle(message: Message<string, Buffer, string, string>): Promise<void> {
    const raw: RawMessage = {
      topic: message.topic,
      partition: message.partition,
      offset: message.offset.toString(),
      key: message.key ?? null,
      value: message.value ?? null,
      headers: Object.fromEntries(message.headers),
    };
    for (let delay = 1_000; ; delay = Math.min(delay * 2, 30_000)) {
      try {
        await withMessageContext(raw.headers, raw.topic, this.settings.groupId, () => this.processor.process(raw));
        await message.commit();
        return;
      } catch (error) {
        if (this.stopping) return; // not committed: redelivered after restart
        this.logger.error(
          { err: error, topic: raw.topic, partition: raw.partition, offset: raw.offset, retryInMs: delay },
          'record could not be processed nor dead-lettered; retrying',
        );
        await sleep(delay);
      }
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.stream?.close().catch(() => undefined);
    await this.loop;
    await this.consumer?.close().catch(() => undefined);
    this.running = false;
  }
}
