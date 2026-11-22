/**
 * Failure classification of the inbound pipeline. Only deterministic failures (bad envelope, contract violation,
 * projection bug on this data) go to the Dead Letter Channel; an infrastructure failure (database unreachable,
 * timeout, dropped connection) must never dead-letter a valid event — the record stays uncommitted and is retried.
 */
export class TransientProcessingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TransientProcessingError';
  }
}

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH']);
/** SQLSTATE classes: 08 connection exception, 53 insufficient resources, 57 operator intervention, 58 system error. */
const TRANSIENT_SQLSTATE_CLASSES = new Set(['08', '53', '57', '58']);
/** Serialization failure and deadlock: retrying the transaction succeeds. */
const TRANSIENT_SQLSTATES = new Set(['40001', '40P01']);
const TRANSIENT_MESSAGES = [/timeout exceeded when trying to connect/i, /connection terminated/i, /Connection terminated/];

export function isTransientInfrastructureError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof TransientProcessingError) return true;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (NETWORK_CODES.has(code) || TRANSIENT_SQLSTATES.has(code)) return true;
    if (/^[0-9A-Z]{5}$/.test(code) && TRANSIENT_SQLSTATE_CLASSES.has(code.slice(0, 2))) return true;
  }
  return TRANSIENT_MESSAGES.some((pattern) => pattern.test(error.message));
}
