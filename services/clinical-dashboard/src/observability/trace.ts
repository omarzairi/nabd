import { randomBytes } from 'node:crypto';
import { context, propagation, trace } from '@opentelemetry/api';

/**
 * W3C `traceparent` of the current span, for the `traceparent` header of produced events. When no span is active
 * (collector absent, SDK disabled) a fresh, valid trace context is created so the AsyncAPI header is always set.
 */
export function currentTraceparent(): string {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  if (carrier.traceparent) return carrier.traceparent;
  const span = trace.getActiveSpan()?.spanContext();
  if (span && trace.isSpanContextValid(span)) {
    return `00-${span.traceId}-${span.spanId}-${span.traceFlags.toString(16).padStart(2, '0')}`;
  }
  return `00-${randomBytes(16).toString('hex')}-${randomBytes(8).toString('hex')}-01`;
}

/** Ids of the active span, for the JSON log lines. */
export function activeSpanIds(): { trace_id?: string; span_id?: string } {
  const span = trace.getActiveSpan()?.spanContext();
  if (!span || !trace.isSpanContextValid(span)) return {};
  return { trace_id: span.traceId, span_id: span.spanId };
}
