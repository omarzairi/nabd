import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { KafkaCommandPublisher } from '../../src/messaging/command-publisher.js';
import type { OutboundRecord } from '../../src/messaging/kafka-types.js';
import { EventSchemaValidator } from '../../src/messaging/schema-validator.js';
import { AHMED } from '../fixtures.js';

const SCHEMAS_DIR = fileURLToPath(new URL('../../../../contracts/jsonschema/', import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TRACEPARENT = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;

let validator: EventSchemaValidator;
beforeAll(async () => {
  validator = await EventSchemaValidator.load(SCHEMAS_DIR);
});

describe('KafkaCommandPublisher (nabd.care.commands.v1)', () => {
  const sent: OutboundRecord[] = [];
  const sender = { send: async (record: OutboundRecord) => void sent.push(record) };
  const clock = { now: () => new Date('2026-11-17T11:02:40Z') };

  it('sends a schema-valid false-alarm command with a UUIDv7 ce_id and a W3C traceparent', async () => {
    const publisher = new KafkaCommandPublisher(sender, validator, clock);
    await publisher.publish({
      type: 'tn.nabd.care.intervention.false-alarm.v1',
      idempotencyKey: 'i1|false-alarm|dr.dridi|req-1',
      patientId: AHMED,
      correlationId: '0190a000-0000-7000-8005-000000000001',
      data: {
        interventionId: '0190a000-0000-7000-8005-000000000001',
        patientId: AHMED,
        declaredBy: 'dr.dridi',
        reason: 'Capteur tombé de la table de chevet.',
        declaredAt: '2026-11-17T11:02:40Z',
      },
    });

    const [record] = sent;
    expect(record?.topic).toBe('nabd.care.commands.v1');
    expect(record?.key).toBe(AHMED);
    expect(record?.headers.ce_id).toMatch(UUID);
    expect(record?.headers.traceparent).toMatch(TRACEPARENT);
    expect(record?.headers).toMatchObject({
      ce_type: 'tn.nabd.care.intervention.false-alarm.v1',
      ce_source: '/nabd/clinical-dashboard',
      ce_time: '2026-11-17T11:02:40.000Z',
      correlationid: '0190a000-0000-7000-8005-000000000001',
    });
  });

  it('derives the ce_id from the idempotency key: a retried command keeps its id', async () => {
    const publisher = new KafkaCommandPublisher(sender, validator, clock);
    const command = (key: string) => ({
      type: 'tn.nabd.care.intervention.acknowledge.v1' as const,
      idempotencyKey: key,
      patientId: AHMED,
      correlationId: '0190a000-0000-7000-8005-000000000001',
      data: {
        interventionId: '0190a000-0000-7000-8005-000000000001',
        patientId: AHMED,
        acknowledgedBy: 'dr.belhadj',
        acknowledgedAt: '2026-11-17T10:22:05Z',
      },
    });
    sent.length = 0;
    await publisher.publish(command('i1|acknowledge|dr.belhadj|req-7'));
    await publisher.publish(command('i1|acknowledge|dr.belhadj|req-7'));
    await publisher.publish(command('i1|acknowledge|dr.belhadj|req-8'));
    const [first, retried, other] = sent.map((r) => r.headers.ce_id);
    expect(retried).toBe(first);
    expect(other).not.toBe(first);
  });

  it('refuses to emit a command that breaks its contract', async () => {
    const publisher = new KafkaCommandPublisher(sender, validator, clock);
    await expect(
      publisher.publish({
        type: 'tn.nabd.care.intervention.acknowledge.v1',
        idempotencyKey: 'i1|acknowledge|x|req',
        patientId: AHMED,
        correlationId: '0190a000-0000-7000-8005-000000000001',
        data: { interventionId: 'not-a-uuid', patientId: AHMED, acknowledgedAt: '2026-11-17T10:22:05Z' },
      }),
    ).rejects.toThrow(/contrat/);
  });
});
