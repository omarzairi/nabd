import { context, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { withCorrelation } from './context.js';

const tracer = trace.getTracer('clinical-dashboard');

/**
 * Processes a consumed record inside a CONSUMER span whose parent is the producer's `traceparent` header (W3C Trace
 * Context through Kafka: an alert is followed end to end in Tempo), with its `correlationid` in the logs.
 */
export function withMessageContext<T>(
  headers: Readonly<Record<string, string>>,
  topic: string,
  consumerGroup: string,
  work: () => Promise<T>,
): Promise<T> {
  const parent = propagation.extract(ROOT_CONTEXT, headers);
  return context.with(parent, () =>
    tracer.startActiveSpan(
      `${topic} process`,
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'messaging.system': 'kafka',
          'messaging.operation.type': 'process',
          'messaging.destination.name': topic,
          'messaging.consumer.group.name': consumerGroup,
          ...(headers.ce_id ? { 'messaging.message.id': headers.ce_id } : {}),
          ...(headers.ce_type ? { 'cloudevents.event_type': headers.ce_type } : {}),
        },
      },
      async (span) => {
        try {
          return await withCorrelation(headers.correlationid ?? headers.ce_id ?? 'unknown', work);
        } catch (error) {
          span.recordException(error instanceof Error ? error : String(error));
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      },
    ),
  );
}
