import { pino, type DestinationStream, type Logger } from 'pino';
import { correlationId } from './context.js';
import { activeSpanIds } from './trace.js';

export type { Logger } from 'pino';

/**
 * JSON logs (one object per line) with the platform fields: `timestamp, level, service, trace_id, span_id,
 * correlation_id, message`. Tokens, secrets and authorisation headers are redacted; patient names are never logged.
 */
export function createLogger(
  options: { level: string; serviceName: string },
  destination?: DestinationStream,
): Logger {
  return pino(
    {
      level: options.level,
      base: { service: options.serviceName },
      messageKey: 'message',
      errorKey: 'err',
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: { level: (label) => ({ level: label }) },
      mixin: () => {
        const correlation = correlationId();
        return { ...activeSpanIds(), ...(correlation ? { correlation_id: correlation } : {}) };
      },
      redact: {
        paths: ['authorization', 'token', 'password', 'clientSecret', '*.authorization', '*.token', '*.password', 'headers.authorization'],
        censor: '[REDACTED]',
      },
    },
    destination,
  );
}
