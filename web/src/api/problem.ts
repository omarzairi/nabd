import { t, type MessageKey } from '@/i18n';

/**
 * One error model for every protocol the client speaks:
 *  - REST: RFC 9457 `application/problem+json` (portal, hub, AI, simulator);
 *  - FHIR: `OperationOutcome` (`application/fhir+json`);
 *  - GraphQL: `errors[].extensions.code`;
 *  - gRPC-Web: status codes;
 *  - network failures (gateway unreachable).
 */
export type ApiErrorKind = 'http' | 'graphql' | 'grpc' | 'network';

export interface FieldError {
  field: string;
  message: string;
}

export interface ApiErrorInit {
  kind: ApiErrorKind;
  message: string;
  status?: number;
  code?: string;
  detail?: string;
  fieldErrors?: FieldError[];
  traceId?: string;
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly detail?: string;
  readonly fieldErrors: FieldError[];
  readonly traceId?: string;
  readonly retryAfterSeconds?: number;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.kind = init.kind;
    this.status = init.status;
    this.code = init.code;
    this.detail = init.detail;
    this.fieldErrors = init.fieldErrors ?? [];
    this.traceId = init.traceId;
    this.retryAfterSeconds = init.retryAfterSeconds;
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

const asString = (value: unknown): string | undefined => (typeof value === 'string' && value.length > 0 ? value : undefined);

function fieldErrors(value: unknown): FieldError[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const record = asRecord(entry);
    const field = asString(record?.field);
    const message = asString(record?.message);
    return field && message ? [{ field, message }] : [];
  });
}

/** Builds an {@link ApiError} from a non-2xx HTTP response (problem+json, FHIR OperationOutcome or anything else). */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const retryAfter = Number.parseInt(response.headers.get('Retry-After') ?? '', 10);
  const base: ApiErrorInit = {
    kind: 'http',
    status: response.status,
    message: `HTTP ${response.status}`,
    traceId: response.headers.get('X-Request-Id') ?? undefined,
    retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined,
  };

  let body: Record<string, unknown> | null = null;
  try {
    body = asRecord(JSON.parse(await response.text()));
  } catch {
    body = null;
  }
  if (!body) return new ApiError(base);

  if (body.resourceType === 'OperationOutcome' && Array.isArray(body.issue)) {
    const issue = asRecord(body.issue[0]);
    const details = asRecord(issue?.details);
    return new ApiError({
      ...base,
      code: asString(issue?.code),
      detail: asString(issue?.diagnostics) ?? asString(details?.text),
      message: asString(issue?.diagnostics) ?? base.message,
    });
  }

  return new ApiError({
    ...base,
    code: asString(body.code),
    detail: asString(body.detail),
    message: asString(body.title) ?? base.message,
    traceId: asString(body.traceId) ?? base.traceId,
    fieldErrors: fieldErrors(body.errors),
  });
}

interface GraphQLErrorLike {
  message: string;
  extensions?: Record<string, unknown> | null;
}

interface CombinedErrorLike {
  graphQLErrors?: readonly GraphQLErrorLike[];
  networkError?: unknown;
  /** HTTP response of the failed request, when there was one (urql keeps it on the error). */
  response?: unknown;
}

/** Builds an {@link ApiError} from a GraphQL result (urql `CombinedError`). */
export function errorFromGraphQL(error: CombinedErrorLike): ApiError {
  const first = error.graphQLErrors?.[0];
  if (!first) {
    if (error.networkError instanceof ApiError) return error.networkError;
    // The gateway answered without a GraphQL body (401 expired token, 429 rate limit, 502 upstream down).
    const status = asRecord(error.response)?.status;
    if (typeof status === 'number' && status >= 400) {
      return new ApiError({ kind: 'http', status, message: `HTTP ${status}` });
    }
    return new ApiError({ kind: 'network', message: 'GraphQL network error' });
  }
  return new ApiError({
    kind: 'graphql',
    code: asString(first.extensions?.code) ?? 'INTERNAL_SERVER_ERROR',
    message: first.message,
    detail: first.message,
    traceId: asString(first.extensions?.traceId),
  });
}

/** gRPC status codes (https://grpc.io/docs/guides/status-codes/), by numeric value. */
const GRPC_CODES = [
  'OK',
  'CANCELLED',
  'UNKNOWN',
  'INVALID_ARGUMENT',
  'DEADLINE_EXCEEDED',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'FAILED_PRECONDITION',
  'ABORTED',
  'OUT_OF_RANGE',
  'UNIMPLEMENTED',
  'INTERNAL',
  'UNAVAILABLE',
  'DATA_LOSS',
  'UNAUTHENTICATED',
] as const;

/** Builds an {@link ApiError} from a gRPC status (Connect `ConnectError`). */
export function errorFromGrpc(error: { code: number; rawMessage?: string }): ApiError {
  const code = GRPC_CODES[error.code] ?? 'UNKNOWN';
  return new ApiError({ kind: 'grpc', code, message: error.rawMessage ?? code, detail: asString(error.rawMessage) });
}

export interface ErrorView {
  title: string;
  detail?: string;
  hint?: string;
  code?: string;
  traceId?: string;
  fieldErrors: FieldError[];
}

const HTTP_TITLES: Record<number, MessageKey> = {
  400: 'errors.http.400',
  401: 'errors.http.401',
  403: 'errors.http.403',
  404: 'errors.http.404',
  409: 'errors.http.409',
  412: 'errors.http.412',
  422: 'errors.http.422',
  428: 'errors.http.428',
  429: 'errors.http.429',
  502: 'errors.http.502',
  503: 'errors.http.503',
  504: 'errors.http.504',
};

const HTTP_HINTS: Record<number, MessageKey> = {
  401: 'errors.httpHint.401',
  412: 'errors.httpHint.412',
  428: 'errors.httpHint.428',
};

const GRAPHQL_TITLES: Record<string, MessageKey> = {
  UNAUTHENTICATED: 'errors.graphql.UNAUTHENTICATED',
  FORBIDDEN: 'errors.graphql.FORBIDDEN',
  NOT_FOUND: 'errors.graphql.NOT_FOUND',
  BAD_USER_INPUT: 'errors.graphql.BAD_USER_INPUT',
  CONFLICT: 'errors.graphql.CONFLICT',
  QUERY_TOO_COMPLEX: 'errors.graphql.QUERY_TOO_COMPLEX',
  PERSISTED_QUERY_NOT_FOUND: 'errors.graphql.PERSISTED_QUERY_NOT_FOUND',
  UPSTREAM_UNAVAILABLE: 'errors.graphql.UPSTREAM_UNAVAILABLE',
  INTERNAL_SERVER_ERROR: 'errors.graphql.INTERNAL_SERVER_ERROR',
};

const GRPC_TITLES: Record<string, MessageKey> = {
  CANCELLED: 'errors.grpc.CANCELLED',
  INVALID_ARGUMENT: 'errors.grpc.INVALID_ARGUMENT',
  DEADLINE_EXCEEDED: 'errors.grpc.DEADLINE_EXCEEDED',
  NOT_FOUND: 'errors.grpc.NOT_FOUND',
  PERMISSION_DENIED: 'errors.grpc.PERMISSION_DENIED',
  RESOURCE_EXHAUSTED: 'errors.grpc.RESOURCE_EXHAUSTED',
  UNAUTHENTICATED: 'errors.grpc.UNAUTHENTICATED',
  UNAVAILABLE: 'errors.grpc.UNAVAILABLE',
  INTERNAL: 'errors.grpc.INTERNAL',
};

function titleOf(error: ApiError): string {
  switch (error.kind) {
    case 'http': {
      const key = error.status === undefined ? undefined : HTTP_TITLES[error.status];
      return key ? t(key) : t('errors.http.default', { status: error.status ?? '?' });
    }
    case 'graphql':
      return t(GRAPHQL_TITLES[error.code ?? ''] ?? 'errors.graphql.default');
    case 'grpc':
      return t(GRPC_TITLES[error.code ?? ''] ?? 'errors.grpc.default');
    case 'network':
      return t('errors.network');
  }
}

/** Turns anything thrown by an API call into French, user-facing text. Never exposes a raw object. */
export function describeError(error: unknown): ErrorView {
  if (error instanceof ApiError) {
    const hints: string[] = [];
    const hintKey = error.kind === 'http' && error.status !== undefined ? HTTP_HINTS[error.status] : undefined;
    if (hintKey) hints.push(t(hintKey));
    if (error.kind === 'network') hints.push(t('errors.networkDetail'));
    if (error.retryAfterSeconds !== undefined) hints.push(t('errors.retryAfter', { seconds: error.retryAfterSeconds }));
    return {
      title: titleOf(error),
      detail: error.detail,
      hint: hints.length > 0 ? hints.join(' ') : undefined,
      code: error.code,
      traceId: error.traceId,
      fieldErrors: error.fieldErrors,
    };
  }
  // `fetch` rejects with a TypeError when the gateway cannot be reached (DNS, refused connection, CORS).
  if (error instanceof TypeError) {
    return { title: t('errors.network'), hint: t('errors.networkDetail'), fieldErrors: [] };
  }
  return { title: t('errors.unexpected'), fieldErrors: [] };
}
