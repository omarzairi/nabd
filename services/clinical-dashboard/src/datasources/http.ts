import { UpstreamUnavailableError, type BatchResult } from '../application/ports.js';
import type { TokenProvider } from './service-token.js';

export type Datasource = UpstreamUnavailableError['datasource'];
export type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Outbound fetch with the service token and a hard timeout on every call (spec §10: explicit timeouts). */
export function serviceFetch(tokens: TokenProvider, timeoutMs: number, base: FetchFn = fetch) {
  return async (request: Request): Promise<Response> => {
    const token = await tokens.token();
    const headers = new Headers(request.headers);
    if (token) headers.set('authorization', `Bearer ${token}`);
    return base(new Request(request, { headers, signal: AbortSignal.timeout(timeoutMs) }));
  };
}

/** HTTP statuses meaning "the upstream cannot serve now" (5xx, throttling, rejected service identity). */
export function isUnavailableStatus(status: number): boolean {
  return status >= 500 || status === 429 || status === 401 || status === 403;
}

/** Runs `task` on every item with at most `concurrency` calls in flight; results keep the input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Batch over an upstream without a batch endpoint: one bounded fan-out per DataLoader batch. A key that fails yields
 * an Error for that key only; when every key fails the upstream is reported unavailable as a whole.
 */
export async function batchCall<K, V>(
  datasource: Datasource,
  keys: readonly K[],
  concurrency: number,
  call: (key: K) => Promise<V>,
): Promise<BatchResult<V>> {
  const results = await mapWithConcurrency(keys, concurrency, async (key) => {
    try {
      return await call(key);
    } catch (error) {
      return error instanceof UpstreamUnavailableError
        ? error
        : new UpstreamUnavailableError(datasource, `${datasource} : appel en échec`, { cause: error });
    }
  });
  const failures = results.filter((r): r is UpstreamUnavailableError => r instanceof UpstreamUnavailableError);
  if (keys.length > 0 && failures.length === keys.length) throw failures[0];
  return results;
}
