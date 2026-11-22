import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ConsumerLoop, type ConsumedRecord, type RecordStreamSource } from '../../src/messaging/consumer-loop.js';
import type { OutboundRecord, RawMessage } from '../../src/messaging/kafka-types.js';
import { MessageProcessor } from '../../src/messaging/message-processor.js';
import { EventSchemaValidator } from '../../src/messaging/schema-validator.js';
import type { InboundEvent } from '../../src/readmodel/projections.js';
import { waitFor } from '../support/sse.js';
import { AHMED } from '../fixtures.js';

const SCHEMAS_DIR = fileURLToPath(new URL('../../../../contracts/jsonschema/', import.meta.url));
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
const payload = readFileSync(`${SCHEMAS_DIR}examples/telemetry.alert.raised.v1.example.json`);

function record(id: string, value: Buffer, committed: string[]): ConsumedRecord {
  const raw: RawMessage = {
    topic: 'nabd.telemetry.alerts.v1',
    partition: 0,
    offset: id,
    key: AHMED,
    value,
    headers: {
      ce_specversion: '1.0',
      ce_id: `0190a000-0000-7000-8009-00000000000${id}`,
      ce_source: '/nabd/telemetry',
      ce_type: 'tn.nabd.telemetry.alert.raised.v1',
      ce_time: '2026-11-17T10:20:30Z',
      'content-type': 'application/json',
    },
  };
  return { raw, commit: async () => void committed.push(id) };
}

/** Each open() returns the next scripted stream; a stream fails after yielding its records when `fail` is set. */
class ScriptedSource implements RecordStreamSource {
  opened = 0;
  closed = 0;
  constructor(private readonly streams: Array<{ records: ConsumedRecord[]; fail?: boolean }>) {}
  private release: () => void = () => undefined;
  async open(): Promise<AsyncIterable<ConsumedRecord>> {
    const script = this.streams[this.opened] ?? { records: [] };
    this.opened += 1;
    // Like a real stream, an exhausted script stays open (idle) until the source is closed.
    const idle = new Promise<void>((resolve) => (this.release = resolve));
    return (async function* () {
      yield* script.records;
      if (script.fail) throw new Error('MessagesStream destroyed: broker connection lost');
      await idle;
    })();
  }
  async close(): Promise<void> {
    this.closed += 1;
    this.release();
  }
}

describe('ConsumerLoop — resilient Kafka consumption', () => {
  it('reopens the stream after it dies and keeps consuming', async () => {
    const committed: string[] = [];
    const source = new ScriptedSource([
      { records: [record('1', payload, committed)], fail: true },
      { records: [record('2', payload, committed)] },
    ]);
    const handled: string[] = [];
    const loop = new ConsumerLoop(source, async (raw) => void handled.push(raw.offset), { logger: silent, sleep: async () => undefined });

    loop.start();
    await waitFor(() => committed.length === 2);
    expect(handled).toEqual(['1', '2']);
    expect(source.opened).toBeGreaterThanOrEqual(2);
    await loop.stop();
  });

  it('retries a valid event through a database outage without committing it nor dead-lettering it', async () => {
    const committed: string[] = [];
    const deadLetters: OutboundRecord[] = [];
    let failures = 4; // more than the 3 local attempts of the processor
    const projected: InboundEvent[] = [];
    const processor = new MessageProcessor({
      projector: {
        project: async (event) => {
          if (failures-- > 0) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
          projected.push(event);
          return 'applied';
        },
      },
      validator: await EventSchemaValidator.load(SCHEMAS_DIR),
      deadLetters: { send: async (r) => void deadLetters.push(r) },
      consumer: 'clinical-dashboard',
      maxAttempts: 3,
      backoffMs: () => 0,
      sleep: async () => undefined,
    });
    const invalid = record('9', Buffer.from('{"alertId":"broken"}'), committed);
    const source = new ScriptedSource([{ records: [record('1', payload, committed), invalid] }]);
    const loop = new ConsumerLoop(source, (raw) => processor.process(raw), { logger: silent, sleep: async () => undefined });

    loop.start();
    await waitFor(() => committed.length === 2);
    expect(projected).toHaveLength(1); // projected once the database is back
    expect(committed).toEqual(['1', '9']); // never committed while failing
    expect(deadLetters.map((d) => d.headers.ce_id)).toEqual(['0190a000-0000-7000-8009-000000000009']); // schema-invalid only
    await loop.stop();
  });
});
