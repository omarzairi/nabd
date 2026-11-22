import type { InboundEvent, ProjectionOutcome } from '../readmodel/projections.js';
import { ReadModelProjector } from '../readmodel/projections.js';
import { decodeCloudEvent, InvalidMessageError } from './cloudevents.js';
import { isTransientInfrastructureError, TransientProcessingError } from './errors.js';
import type { RawMessage, RecordSender } from './kafka-types.js';
import type { EventSchemaValidator } from './schema-validator.js';

export type { RawMessage } from './kafka-types.js';
export type ProcessOutcome = ProjectionOutcome | 'dead-lettered';

export interface MessageProcessorDeps {
  projector: { project(event: InboundEvent): Promise<ProjectionOutcome> };
  validator: EventSchemaValidator;
  deadLetters: RecordSender;
  /** Kafka consumer group id, used in the DLQ topic name `<topic>.dlq.<consumer>`. */
  consumer: string;
  maxAttempts: number;
  backoffMs: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  logger?: { warn(details: Record<string, unknown>, message: string): void };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with full jitter: random(0, base × 2^(attempt-1)), capped. */
export function jitteredBackoff(baseMs: number, capMs: number): (attempt: number) => number {
  return (attempt) => Math.round(Math.random() * Math.min(capMs, baseMs * 2 ** (attempt - 1)));
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/**
 * Inbound pipeline of every consumed record: CloudEvents decoding → JSON Schema validation → projection (itself an
 * Idempotent Consumer) with bounded retries → Dead Letter Channel `<topic>.dlq.<consumer>` when the record can
 * never be processed. Returns once the record may be committed; throws only if even the DLQ is unreachable.
 */
export class MessageProcessor {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;

  constructor(private readonly deps: MessageProcessorDeps) {
    this.sleep = deps.sleep ?? defaultSleep;
    this.now = deps.now ?? (() => new Date());
  }

  async process(message: RawMessage): Promise<ProcessOutcome> {
    let event: InboundEvent;
    try {
      event = decodeCloudEvent(message);
    } catch (error) {
      if (error instanceof InvalidMessageError) return this.deadLetter(message, reasonOf(error), 1);
      throw error;
    }

    if (!ReadModelProjector.handles(event.type)) return 'ignored'; // tolerant reader

    const validation = this.deps.validator.validate(event.type, event.data);
    if (!validation.valid) return this.deadLetter(message, `SchemaValidationError: ${validation.errors}`, 1);

    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.deps.projector.project(event);
      } catch (error) {
        if (attempt >= this.deps.maxAttempts) {
          if (isTransientInfrastructureError(error)) {
            // Valid event, unavailable infrastructure: not committed, the consumer loop retries it later.
            throw new TransientProcessingError(`projection impossible pour l'instant : ${reasonOf(error)}`, { cause: error });
          }
          return this.deadLetter(message, reasonOf(error), attempt);
        }
        this.deps.logger?.warn(
          { err: error, ce_id: event.id, ce_type: event.type, attempt },
          'projection failed, retrying',
        );
        await this.sleep(this.deps.backoffMs(attempt));
      }
    }
  }

  /** Dead Letter Channel: original key, value and headers, plus the `dlq_*` headers of the AsyncAPI contract. */
  private async deadLetter(message: RawMessage, reason: string, attempts: number): Promise<'dead-lettered'> {
    await this.deps.deadLetters.send({
      topic: `${message.topic}.dlq.${this.deps.consumer}`,
      key: message.key,
      value: message.value ?? Buffer.alloc(0),
      headers: {
        ...message.headers,
        dlq_original_topic: message.topic,
        dlq_consumer: this.deps.consumer,
        dlq_reason: reason.slice(0, 1000),
        dlq_attempts: String(attempts),
        dlq_failed_at: this.now().toISOString(),
      },
    });
    this.deps.logger?.warn(
      { topic: message.topic, partition: message.partition, offset: message.offset, ce_id: message.headers.ce_id, reason },
      'message moved to the dead letter channel',
    );
    return 'dead-lettered';
  }
}
