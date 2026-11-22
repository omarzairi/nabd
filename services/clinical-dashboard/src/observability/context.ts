import { AsyncLocalStorage } from 'node:async_hooks';

/** Business correlation id of the current request or event (`correlationid` header / `x-correlation-id`). */
const storage = new AsyncLocalStorage<{ correlationId: string }>();

export function withCorrelation<T>(correlationId: string, work: () => T): T {
  return storage.run({ correlationId }, work);
}

export function correlationId(): string | undefined {
  return storage.getStore()?.correlationId;
}
