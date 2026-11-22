import type { RawMessage } from './kafka-types.js';

/** A consumed record and the commit of its offset (library-independent view of the Kafka client). */
export interface ConsumedRecord {
  raw: RawMessage;
  commit(): Promise<void>;
}

/** Opens a stream of records (a new consumer-group session) and closes it. */
export interface RecordStreamSource {
  open(): Promise<AsyncIterable<ConsumedRecord>>;
  close(): Promise<void>;
}

type Logger = {
  warn(details: Record<string, unknown>, message: string): void;
  error(details: Record<string, unknown>, message: string): void;
};

export interface ConsumerLoopOptions {
  logger: Logger;
  sleep?: (ms: number) => Promise<void>;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Self-healing consumption loop (at-least-once):
 *   - a record is committed only after the handler succeeded (projected or dead-lettered); any failure — transient
 *     infrastructure error, DLQ unreachable — retries the same record with capped exponential backoff, so a record is
 *     never skipped and never committed on failure;
 *   - when the stream dies (broker lost, session expired) or ends, it is closed and reopened with backoff until
 *     `stop()`.
 */
export class ConsumerLoop {
  private stopping = false;
  private connected = false;
  private loop: Promise<void> | null = null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;

  constructor(
    private readonly source: RecordStreamSource,
    private readonly handle: (raw: RawMessage) => Promise<unknown>,
    private readonly options: ConsumerLoopOptions,
  ) {
    this.sleep = options.sleep ?? defaultSleep;
    this.initialBackoffMs = options.initialBackoffMs ?? 1_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 30_000;
  }

  start(): void {
    this.loop ??= this.run();
  }

  /** True while a stream is open (readiness). */
  isRunning(): boolean {
    return this.connected;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.source.close().catch(() => undefined);
    await this.loop;
  }

  private async run(): Promise<void> {
    let backoff = this.initialBackoffMs;
    while (!this.stopping) {
      try {
        const stream = await this.source.open();
        this.connected = true;
        backoff = this.initialBackoffMs;
        for await (const record of stream) {
          await this.process(record);
          if (this.stopping) break;
        }
        if (!this.stopping) this.options.logger.warn({}, 'kafka stream ended, reopening');
      } catch (error) {
        if (!this.stopping) this.options.logger.error({ err: error, retryInMs: backoff }, 'kafka stream failed, reopening');
      }
      this.connected = false;
      if (this.stopping) break;
      await this.source.close().catch(() => undefined);
      await this.sleep(backoff);
      backoff = Math.min(backoff * 2, this.maxBackoffMs);
    }
  }

  private async process(record: ConsumedRecord): Promise<void> {
    for (let delay = this.initialBackoffMs; !this.stopping; delay = Math.min(delay * 2, this.maxBackoffMs)) {
      try {
        await this.handle(record.raw);
        await record.commit();
        return;
      } catch (error) {
        if (this.stopping) return; // not committed: redelivered after restart
        const { topic, partition, offset } = record.raw;
        this.options.logger.error({ err: error, topic, partition, offset, retryInMs: delay }, 'record not processed, retrying');
        await this.sleep(delay);
      }
    }
  }
}
