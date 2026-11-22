import createClient, { type Middleware } from 'openapi-fetch';

import { ApiError, errorFromResponse } from '@/api/problem';
import { session } from '@/auth/session';

/**
 * Shared middleware of the typed REST clients: bearer token on the way in, typed {@link ApiError}
 * (RFC 9457 / FHIR OperationOutcome) on the way out. A 401 also tells the auth provider the session is gone.
 */
const gatewayMiddleware: Middleware = {
  onRequest({ request }) {
    const token = session.accessToken();
    if (token) request.headers.set('Authorization', `Bearer ${token}`);
    request.headers.set('Accept-Language', 'fr');
    return request;
  },
  async onResponse({ response }) {
    if (response.ok) return undefined;
    if (response.status === 401) session.notifyUnauthorized();
    throw await errorFromResponse(response);
  },
};

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- openapi-fetch constrains `Paths` to `{}`.
export function createRestClient<Paths extends {}>(baseUrl: string) {
  // `fetch` is resolved at call time, not captured at module load, so instrumentation installed later
  // (tracing, the test HTTP mock) still sees every request.
  const client = createClient<Paths>({ baseUrl, fetch: (request) => globalThis.fetch(request) });
  client.use(gatewayMiddleware);
  return client;
}

/** Narrows an openapi-fetch result: the middleware already threw on HTTP errors, so missing data is a contract breach. */
export function expectData<T>(result: { data?: T; response: Response }): T {
  if (result.data === undefined) {
    throw new ApiError({ kind: 'http', status: result.response.status, message: 'Empty response body' });
  }
  return result.data;
}

/** Idempotency key for unsafe requests that create a resource (one key per user intent, reused on retry). */
export const newIdempotencyKey = (): string => crypto.randomUUID();

/** Authenticated `fetch` for endpoints outside the typed clients (raw SOAP, edge translation). Never throws on HTTP errors. */
export async function rawExchange(url: string, init: RequestInit): Promise<RawExchange> {
  const headers = new Headers(init.headers);
  const token = session.accessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const startedAt = performance.now();
  const response = await fetch(url, { ...init, headers });
  const body = await response.text();
  return {
    status: response.status,
    statusText: response.statusText,
    contentType: response.headers.get('Content-Type') ?? '',
    requestId: response.headers.get('X-Request-Id') ?? undefined,
    body,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

export interface RawExchange {
  status: number;
  statusText: string;
  contentType: string;
  requestId?: string;
  body: string;
  durationMs: number;
}
