import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { encodeCommand } from '../../src/messaging/cloudevents.js';
import { isTransientInfrastructureError, TransientProcessingError } from '../../src/messaging/errors.js';
import { MessageProcessor, type RawMessage } from '../../src/messaging/message-processor.js';
import { EventSchemaValidator } from '../../src/messaging/schema-validator.js';
import type { OutboundRecord } from '../../src/messaging/kafka-types.js';
import type { InboundEvent, ProjectionOutcome } from '../../src/readmodel/projections.js';
import { SCHEMA_FILES } from '../../src/readmodel/events.js';
import { AHMED } from '../fixtures.js';

const SCHEMAS_DIR = fileURLToPath(new URL('../../../../contracts/jsonschema/', import.meta.url));
const example = (file: string) =>
  readFileSync(`${SCHEMAS_DIR}examples/${file}.example.json`, 'utf8');

function alertMessage(value: string, overrides: Record<string, string> = {}): RawMessage {
  return {
    topic: 'nabd.telemetry.alerts.v1',
    partition: 1,
    offset: '42',
    key: AHMED,
    value: Buffer.from(value, 'utf8'),
    headers: {
      ce_specversion: '1.0',
      ce_id: '0190a000-0000-7000-8009-000000000001',
      ce_source: '/nabd/telemetry',
      ce_type: 'tn.nabd.telemetry.alert.raised.v1',
      ce_time: '2026-11-17T10:20:30Z',
      ce_subject: AHMED,
      'content-type': 'application/json',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      correlationid: '0190a000-0000-7000-8005-000000000001',
      ...overrides,
    },
  };
}

class ScriptedProjector {
  readonly received: InboundEvent[] = [];
  constructor(private readonly script: Array<ProjectionOutcome | Error> = ['applied']) {}
  async project(event: InboundEvent): Promise<ProjectionOutcome> {
    this.received.push(event);
    const next = this.script.length > 1 ? this.script.shift() : this.script[0];
    if (next instanceof Error) throw next;
    return next ?? 'applied';
  }
}

class RecordingDeadLetters {
  readonly records: OutboundRecord[] = [];
  async send(record: OutboundRecord): Promise<void> {
    this.records.push(record);
  }
}

let validator: EventSchemaValidator;
beforeAll(async () => {
  validator = await EventSchemaValidator.load(SCHEMAS_DIR);
});

function processorWith(projector: ScriptedProjector, deadLetters = new RecordingDeadLetters()) {
  const sleeps: number[] = [];
  const processor = new MessageProcessor({
    projector,
    validator,
    deadLetters,
    consumer: 'clinical-dashboard',
    maxAttempts: 3,
    backoffMs: (attempt) => 100 * 2 ** (attempt - 1),
    sleep: async (ms) => void sleeps.push(ms),
    now: () => new Date('2026-11-17T10:20:36Z'),
  });
  return { processor, deadLetters, sleeps };
}

describe('MessageProcessor — CloudEvents binary mode, retries and Dead Letter Channel', () => {
  it('decodes the ce_* headers and the JSON payload, then projects the event', async () => {
    const projector = new ScriptedProjector();
    const { processor, deadLetters } = processorWith(projector);

    expect(await processor.process(alertMessage(example('telemetry.alert.raised.v1')))).toBe('applied');
    expect(projector.received[0]).toMatchObject({
      id: '0190a000-0000-7000-8009-000000000001',
      type: 'tn.nabd.telemetry.alert.raised.v1',
      source: '/nabd/telemetry',
      subject: AHMED,
      correlationId: '0190a000-0000-7000-8005-000000000001',
      data: { alertId: '0190a000-0000-7000-8005-000000000001', risk: 'HIGH' },
    });
    expect(deadLetters.records).toEqual([]);
  });

  it('dead-letters a payload that violates its JSON Schema at once, keeping the original message', async () => {
    const projector = new ScriptedProjector();
    const { processor, deadLetters } = processorWith(projector);
    const invalid = JSON.parse(example('telemetry.alert.raised.v1')) as Record<string, unknown>;
    delete invalid.patientId;
    const message = alertMessage(JSON.stringify(invalid));

    expect(await processor.process(message)).toBe('dead-lettered');
    expect(projector.received).toEqual([]);
    const [dlq] = deadLetters.records;
    expect(dlq?.topic).toBe('nabd.telemetry.alerts.v1.dlq.clinical-dashboard');
    expect(dlq?.key).toBe(AHMED);
    expect(dlq?.value).toEqual(message.value);
    expect(dlq?.headers).toMatchObject({
      ce_id: '0190a000-0000-7000-8009-000000000001',
      ce_type: 'tn.nabd.telemetry.alert.raised.v1',
      dlq_original_topic: 'nabd.telemetry.alerts.v1',
      dlq_consumer: 'clinical-dashboard',
      dlq_attempts: '1',
      dlq_failed_at: '2026-11-17T10:20:36.000Z',
    });
    expect(dlq?.headers.dlq_reason).toMatch(/^SchemaValidationError: .*patientId/);
  });

  it.each([
    ['a payload that is not JSON', alertMessage('{not json')],
    ['a message without ce_id', alertMessage('{}', { ce_id: '' })],
    ['an unsupported CloudEvents version', alertMessage('{}', { ce_specversion: '0.3' })],
  ])('dead-letters %s', async (_case, message) => {
    const { processor, deadLetters } = processorWith(new ScriptedProjector());
    expect(await processor.process(message)).toBe('dead-lettered');
    expect(deadLetters.records[0]?.headers.dlq_reason).toMatch(/^InvalidMessageError: /);
  });

  it('retries a failing projection with backoff and succeeds without dead-lettering', async () => {
    const projector = new ScriptedProjector([new Error('deadlock detected'), new Error('deadlock detected'), 'applied']);
    const { processor, deadLetters, sleeps } = processorWith(projector);

    expect(await processor.process(alertMessage(example('telemetry.alert.raised.v1')))).toBe('applied');
    expect(projector.received).toHaveLength(3);
    expect(sleeps).toEqual([100, 200]);
    expect(deadLetters.records).toEqual([]);
  });

  it('dead-letters after the bounded number of attempts', async () => {
    const { processor, deadLetters } = processorWith(new ScriptedProjector([new Error('relation does not exist')]));

    expect(await processor.process(alertMessage(example('telemetry.alert.raised.v1')))).toBe('dead-lettered');
    expect(deadLetters.records[0]?.headers).toMatchObject({ dlq_attempts: '3', dlq_reason: 'Error: relation does not exist' });
  });

  it('never dead-letters an infrastructure failure: it is reported as transient so the record is not committed', async () => {
    const connectionRefused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), { code: 'ECONNREFUSED' });
    const projector = new ScriptedProjector([connectionRefused]);
    const { processor, deadLetters } = processorWith(projector);

    await expect(processor.process(alertMessage(example('telemetry.alert.raised.v1')))).rejects.toBeInstanceOf(
      TransientProcessingError,
    );
    expect(projector.received).toHaveLength(3); // bounded local attempts first
    expect(deadLetters.records).toEqual([]);
  });

  it.each([
    ['a PostgreSQL connection failure (SQLSTATE 08006)', Object.assign(new Error('connection failure'), { code: '08006' })],
    ['a PostgreSQL shutdown (57P01)', Object.assign(new Error('terminating connection'), { code: '57P01' })],
    ['a pool timeout', new Error('timeout exceeded when trying to connect')],
    ['a dropped connection', new Error('Connection terminated unexpectedly')],
  ])('classifies %s as transient', (_case, error) => {
    expect(isTransientInfrastructureError(error)).toBe(true);
  });

  it('classifies programming and data errors as deterministic', () => {
    expect(isTransientInfrastructureError(new TypeError("Cannot read properties of undefined (reading 'step')"))).toBe(false);
    expect(isTransientInfrastructureError(Object.assign(new Error('invalid input syntax'), { code: '22P02' }))).toBe(false);
  });

  it('ignores event types it does not know (tolerant reader) without dead-lettering', async () => {
    const projector = new ScriptedProjector();
    const { processor, deadLetters } = processorWith(projector);
    expect(await processor.process(alertMessage('{}', { ce_type: 'tn.nabd.telemetry.alert.escalated.v2' }))).toBe('ignored');
    expect(projector.received).toEqual([]);
    expect(deadLetters.records).toEqual([]);
  });

  it('propagates a Dead Letter Channel failure so the offset is not committed', async () => {
    const failing = { send: async () => Promise.reject(new Error('broker down')) };
    const { processor } = processorWith(new ScriptedProjector(), failing as never);
    await expect(processor.process(alertMessage('{not json'))).rejects.toThrow('broker down');
  });
});

describe('contract conformance of the events', () => {
  it('accepts every example of the consumed and produced event types', () => {
    const examples = readdirSync(`${SCHEMAS_DIR}examples`).filter((f) => f.endsWith('.example.json'));
    expect(examples.length).toBeGreaterThanOrEqual(11);
    for (const [type, schemaFile] of Object.entries(SCHEMA_FILES)) {
      const file = schemaFile.replace('.schema.json', '');
      const result = validator.validate(type, JSON.parse(example(file)));
      expect(result, `${type}`).toEqual({ valid: true });
    }
  });

  it('encodes the acknowledge command as a binary-mode CloudEvent that matches its schema', () => {
    const record = encodeCommand(
      {
        type: 'tn.nabd.care.intervention.acknowledge.v1',
        idempotencyKey: 'i1|acknowledge|dr.belhadj|req-1',
        patientId: AHMED,
        correlationId: '0190a000-0000-7000-8005-000000000001',
        data: {
          interventionId: '0190a000-0000-7000-8005-000000000001',
          patientId: AHMED,
          acknowledgedBy: 'dr.belhadj',
          acknowledgedAt: '2026-11-17T10:22:05Z',
        },
      },
      {
        id: '0190a000-0000-7000-8009-00000000000a',
        time: new Date('2026-11-17T10:22:05Z'),
        traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-1a2b3c4d5e6f7081-01',
      },
    );

    expect(record).toMatchObject({ topic: 'nabd.care.commands.v1', key: AHMED });
    expect(record.headers).toEqual({
      ce_specversion: '1.0',
      ce_id: '0190a000-0000-7000-8009-00000000000a',
      ce_source: '/nabd/clinical-dashboard',
      ce_type: 'tn.nabd.care.intervention.acknowledge.v1',
      ce_time: '2026-11-17T10:22:05.000Z',
      ce_subject: AHMED,
      'content-type': 'application/json',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-1a2b3c4d5e6f7081-01',
      correlationid: '0190a000-0000-7000-8005-000000000001',
    });
    expect(validator.validate(record.headers.ce_type as string, JSON.parse(record.value.toString('utf8')))).toEqual({ valid: true });
  });
});
