/**
 * Wraps a subscription source so that a resource is acquired when the client starts reading and released as soon
 * as it leaves. An async generator cannot do this reliably: its `return()` waits for the pending `next()`, i.e. for
 * the next event, so a quiet stream would never be released.
 */
export function withResource<T>(
  source: AsyncIterator<T> & Partial<AsyncIterable<T>>,
  acquire: () => () => void,
): AsyncIterableIterator<T> {
  let release: (() => void) | null = null;
  let finished = false;
  const finish = () => {
    finished = true;
    release?.();
    release = null;
  };
  const iterator: AsyncIterableIterator<T> = {
    [Symbol.asyncIterator]() {
      return iterator;
    },
    async next() {
      if (!finished && !release) release = acquire();
      const result = await source.next();
      if (result.done) finish();
      return result;
    },
    async return(value?: unknown) {
      finish();
      return source.return ? source.return(value) : { done: true, value: value as T };
    },
    async throw(error?: unknown) {
      finish();
      if (source.throw) return source.throw(error);
      throw error;
    },
  };
  return iterator;
}
