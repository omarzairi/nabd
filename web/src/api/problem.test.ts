import { describe, expect, it } from 'vitest';

import { ApiError, describeError, errorFromGraphQL, errorFromGrpc, errorFromResponse } from './problem';

const problemResponse = (body: unknown, status: number, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...headers },
  });

describe('errorFromResponse', () => {
  it('parses an RFC 9457 problem document with field errors and trace id', async () => {
    const error = await errorFromResponse(
      problemResponse(
        {
          type: 'https://nabd.tn/problems/validation',
          title: 'Requête invalide',
          status: 400,
          detail: 'Le numéro de téléphone est invalide.',
          code: 'VALIDATION_FAILED',
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          errors: [{ field: 'phone', message: 'Format international attendu (+216…)' }],
        },
        400,
      ),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.kind).toBe('http');
    expect(error.status).toBe(400);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.detail).toBe('Le numéro de téléphone est invalide.');
    expect(error.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(error.fieldErrors).toEqual([{ field: 'phone', message: 'Format international attendu (+216…)' }]);
  });

  it('keeps Retry-After for throttled requests', async () => {
    const error = await errorFromResponse(
      problemResponse({ type: 'about:blank', title: 'Trop de requêtes', status: 429 }, 429, { 'Retry-After': '12' }),
    );
    expect(error.retryAfterSeconds).toBe(12);
  });

  it('reads a FHIR OperationOutcome', async () => {
    const error = await errorFromResponse(
      new Response(
        JSON.stringify({
          resourceType: 'OperationOutcome',
          issue: [{ severity: 'error', code: 'business-rule', diagnostics: 'Droits fermés : cotisations insuffisantes.' }],
        }),
        { status: 422, headers: { 'Content-Type': 'application/fhir+json' } },
      ),
    );
    expect(error.status).toBe(422);
    expect(error.code).toBe('business-rule');
    expect(error.detail).toBe('Droits fermés : cotisations insuffisantes.');
  });

  it('falls back to the status when the body is not a problem document', async () => {
    const error = await errorFromResponse(new Response('<html>Bad Gateway</html>', { status: 502 }));
    expect(error.status).toBe(502);
    expect(error.detail).toBeUndefined();
  });
});

describe('describeError', () => {
  it('describes HTTP problems in French from the status', async () => {
    const conflict = await errorFromResponse(
      problemResponse({ type: 'about:blank', title: 'Conflict', status: 409, detail: 'Ce créneau vient d’être réservé.' }, 409),
    );
    const view = describeError(conflict);
    expect(view.title).toBe('Cette action entre en conflit avec l’état actuel');
    expect(view.detail).toBe('Ce créneau vient d’être réservé.');
  });

  it('explains a stale ETag (412) as a concurrent modification', async () => {
    const stale = await errorFromResponse(problemResponse({ type: 'about:blank', title: 'Precondition Failed', status: 412 }, 412));
    expect(describeError(stale).title).toBe('La fiche a été modifiée entre-temps');
  });

  it('maps GraphQL extensions.code to a French message', () => {
    const error = errorFromGraphQL({
      graphQLErrors: [{ message: 'Intervention already closed', extensions: { code: 'CONFLICT' } }],
    });
    expect(error.kind).toBe('graphql');
    expect(error.code).toBe('CONFLICT');
    expect(describeError(error).title).toBe('Cette action entre en conflit avec l’état actuel');
  });

  it('reports partial upstream data distinctly', () => {
    const error = errorFromGraphQL({
      graphQLErrors: [{ message: 'cnam unavailable', extensions: { code: 'UPSTREAM_UNAVAILABLE' } }],
    });
    expect(describeError(error).title).toBe('Un service amont ne répond pas');
  });

  it('describes a gateway refusal of a GraphQL request from its HTTP status', () => {
    const expired = errorFromGraphQL({ networkError: new Error('Unauthorized'), response: { status: 401 } });
    expect(expired.kind).toBe('http');
    expect(describeError(expired).title).toBe('Votre session n’est plus valide');
    expect(describeError(expired).hint).toBe('Reconnectez-vous pour continuer.');
    expect(describeError(errorFromGraphQL({ networkError: new TypeError('Failed to fetch') })).title).toBe(
      'La passerelle est injoignable',
    );
  });

  it('maps a gRPC status code to a French message', () => {
    const error = errorFromGrpc({ code: 7, rawMessage: 'role medecin required' });
    expect(error.kind).toBe('grpc');
    expect(error.code).toBe('PERMISSION_DENIED');
    expect(describeError(error).title).toBe('Accès refusé');
    expect(describeError(errorFromGrpc({ code: 14, rawMessage: 'upstream connect error' })).title).toBe(
      'Le flux temps réel est indisponible',
    );
  });

  it('describes a network failure when the gateway cannot be reached', () => {
    const view = describeError(new TypeError('Failed to fetch'));
    expect(view.title).toBe('La passerelle est injoignable');
  });

  it('never leaks a raw object for unknown errors', () => {
    expect(describeError({ weird: true }).title).toBe('Une erreur inattendue est survenue');
  });
});
