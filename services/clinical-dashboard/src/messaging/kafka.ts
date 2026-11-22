import {
  Consumer,
  MessagesStreamFallbackModes,
  MessagesStreamModes,
  Producer,
  ProduceAcks,
  stringDeserializer,
  stringSerializer,
  type MessagesStream,
} from '@platformatic/kafka';
import { withMessageContext } from '../observability/messaging.js';
import type { OutboundRecord, RawMessage, RecordSender } from './kafka-types.js';
import { ConsumerLoop, type ConsumedRecord, type RecordStreamSource } from './consumer-loop.js';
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

/**
 * Event-driven consumer of the read-model topics (consumer group `clinical-dashboard`) on top of the self-healing
 * `ConsumerLoop`: a dead stream is reopened with a new consumer-group session, and a record is committed manually
 * only once processed (projected or dead-lettered). Records of one stream are handled one at a time, which keeps
 * the per-patient order given by the partition key.
 */
export class KafkaEventConsumer implements RecordStreamSource {
  private consumer: Consumer<string, Buffer, string, string> | null = null;
  private stream: MessagesStream<string, Buffer, string, string> | null = null;
  private readonly loop: ConsumerLoop;

  constructor(
    private readonly settings: ConsumerSettings,
    processor: MessageProcessor,
    private readonly logger: Logger,
  ) {
    this.loop = new ConsumerLoop(
      this,
      (raw) => withMessageContext(raw.headers, raw.topic, settings.groupId, () => processor.process(raw)),
      { logger },
    );
  }

  async open(): Promise<AsyncIterable<ConsumedRecord>> {
    this.consumer = new Consumer<string, Buffer, string, string>({
      clientId: `${this.settings.clientId}-consumer`,
      groupId: this.settings.groupId,
      bootstrapBrokers: this.settings.bootstrapBrokers,
      timeout: 10_000,
      retries: 10,
      retryDelay: 1_000,
      deserializers: { key: stringDeserializer, value: rawValue, headerKey: stringDeserializer, headerValue: stringDeserializer },
    });
    const stream = await this.consumer.consume({
      topics: [...this.settings.topics],
      autocommit: false,
      mode: MessagesStreamModes.COMMITTED,
      fallbackMode: MessagesStreamFallbackModes.EARLIEST,
      sessionTimeout: 30_000,
      heartbeatInterval: 3_000,
    });
    this.stream = stream;
    this.logger.info({ topics: this.settings.topics, groupId: this.settings.groupId }, 'kafka consumer started');
    return (async function* () {
      for await (const message of stream) {
        yield {
          raw: {
            topic: message.topic,
            partition: message.partition,
            offset: message.offset.toString(),
            key: message.key ?? null,
            value: message.value ?? null,
            headers: Object.fromEntries(message.headers),
          },
          commit: async () => {
            await message.commit();
          },
        } satisfies ConsumedRecord;
      }
    })();
  }

  async close(): Promise<void> {
    const { stream, consumer } = this;
    this.stream = null;
    this.consumer = null;
    await stream?.close().catch(() => undefined);
    await consumer?.close(true).catch(() => undefined);
  }

  async start(): Promise<void> {
    this.loop.start();
  }

  isRunning(): boolean {
    return this.loop.isRunning();
  }

  stop(): Promise<void> {
    return this.loop.stop();
  }
}
