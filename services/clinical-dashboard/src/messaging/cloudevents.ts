import type { CareCommand } from '../application/ports.js';
import { COMMANDS_TOPIC, type InboundCloudEvent } from '../readmodel/events.js';
import type { OutboundRecord, RawMessage } from './kafka-types.js';

/** CloudEvents source of everything this service emits. */
export const SOURCE = '/nabd/clinical-dashboard';

/** Message that can never be processed (malformed envelope or payload): sent to the DLQ without retry. */
export class InvalidMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMessageError';
  }
}

/**
 * Message Translator for the CloudEvents 1.0 Kafka binding, binary mode: attributes travel in `ce_*` headers, the
 * record value is the bare payload (JSON for the consumed topics).
 */
export function decodeCloudEvent(message: RawMessage): InboundCloudEvent {
  const h = message.headers;
  if (h.ce_specversion !== '1.0') {
    throw new InvalidMessageError(`ce_specversion « ${h.ce_specversion ?? ''} » non pris en charge (1.0 attendu)`);
  }
  for (const attribute of ['ce_id', 'ce_type', 'ce_source', 'ce_time'] as const) {
    if (!h[attribute]) throw new InvalidMessageError(`attribut CloudEvents obligatoire absent : ${attribute}`);
  }
  const contentType = h['content-type'] ?? 'application/json';
  if (!/^application\/(.+\+)?json\b/.test(contentType)) {
    throw new InvalidMessageError(`content-type « ${contentType} » non pris en charge (JSON attendu)`);
  }
  let data: unknown;
  try {
    data = JSON.parse(message.value?.toString('utf8') ?? '');
  } catch {
    throw new InvalidMessageError('charge utile JSON illisible');
  }
  return {
    id: h.ce_id as string,
    type: h.ce_type as string,
    source: h.ce_source as string,
    subject: h.ce_subject,
    time: h.ce_time as string,
    correlationId: h.correlationid,
    traceparent: h.traceparent,
    data,
  };
}

export interface EnvelopeOptions {
  id: string;
  time: Date;
  traceparent: string;
}

/** Physician command → binary-mode CloudEvent on `nabd.care.commands.v1`, partitioned by patient. */
export function encodeCommand(command: CareCommand, envelope: EnvelopeOptions): OutboundRecord {
  return {
    topic: COMMANDS_TOPIC,
    key: command.patientId,
    value: Buffer.from(JSON.stringify(command.data), 'utf8'),
    headers: {
      ce_specversion: '1.0',
      ce_id: envelope.id,
      ce_source: SOURCE,
      ce_type: command.type,
      ce_time: envelope.time.toISOString(),
      ce_subject: command.patientId,
      'content-type': 'application/json',
      traceparent: envelope.traceparent,
      correlationid: command.correlationId,
    },
  };
}
