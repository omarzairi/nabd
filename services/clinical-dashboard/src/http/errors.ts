import { GraphQLError } from 'graphql';
import { maskError as yogaMaskError, type MaskError } from 'graphql-yoga';
import { DomainError, type ErrorCode } from '../domain/errors.js';
import { UpstreamUnavailableError } from '../application/ports.js';

const HTTP_STATUS: Partial<Record<ErrorCode, number>> = { UNAUTHENTICATED: 401 };

export function toGraphQLError(error: DomainError, source?: GraphQLError): GraphQLError {
  const status = HTTP_STATUS[error.code];
  return new GraphQLError(error.message, {
    nodes: source?.nodes ?? null,
    source: source?.source ?? null,
    positions: source?.positions ?? null,
    path: source?.path ?? null,
    extensions: { code: error.code, ...(status ? { http: { status } } : {}) },
  });
}

/**
 * Error masking: contract codes (`ErrorCode`) are kept in `extensions.code`; anything unexpected becomes
 * `INTERNAL_SERVER_ERROR` without internal details (Yoga's default masking).
 */
export const maskDashboardError: MaskError = (error, message, isDev, context) => {
  const original = error instanceof GraphQLError ? (error.originalError ?? error) : error;
  if (original instanceof DomainError) {
    return toGraphQLError(original, error instanceof GraphQLError ? error : undefined);
  }
  if (original instanceof UpstreamUnavailableError) {
    return new GraphQLError('Un service amont est indisponible ; données partielles possibles.', {
      path: error instanceof GraphQLError ? error.path : null,
      extensions: { code: 'UPSTREAM_UNAVAILABLE', datasource: original.datasource },
    });
  }
  return yogaMaskError(error, message, isDev, context);
};
