import { describe, expect, it } from 'vitest';
import { errors as joseErrors, generateKeyPair } from 'jose';
import { authenticate, JoseTokenVerifier } from '../../src/auth/jwt.js';
import {
  assertOrchestrator,
  assertPatientAccess,
  assertRoles,
  assertStaff,
  canSeeSensitive,
} from '../../src/auth/policies.js';
import { DomainError } from '../../src/domain/errors.js';
import { AHMED, FATMA } from '../fixtures.js';
import { AUDIENCE, ISSUER, issueToken, testKeys, testVerifier, tokens } from '../support/tokens.js';

const request = (token?: string): Request =>
  new Request('http://localhost/graphql', { headers: token ? { authorization: `Bearer ${token}` } : {} });

async function codeOf(promise: Promise<unknown> | (() => unknown)): Promise<string | undefined> {
  try {
    await (typeof promise === 'function' ? promise() : promise);
    return undefined;
  } catch (error) {
    return error instanceof DomainError ? error.code : `unexpected: ${String(error)}`;
  }
}

describe('JWT authentication (Keycloak realm nabd)', () => {
  it('builds the principal from a valid token', async () => {
    const principal = await authenticate(request(await tokens.patient(AHMED)), testVerifier);
    expect(principal).toMatchObject({ username: 'ahmed.bensalah', patientId: AHMED, clientId: 'nabd-web' });
    expect([...principal.roles]).toEqual(['patient']);
  });

  it('keeps only the realm roles of the platform', async () => {
    const token = await issueToken({ roles: ['medecin', 'offline_access', 'uma_authorization'] });
    expect([...(await authenticate(request(token), testVerifier)).roles]).toEqual(['medecin']);
  });

  it.each([
    ['no token', async () => undefined],
    ['an expired token', () => issueToken({ roles: ['medecin'], expiresIn: Math.floor(Date.now() / 1000) - 120 })],
    ['another issuer', () => issueToken({ roles: ['medecin'], issuer: 'http://evil.example/realms/nabd' })],
    ['another audience', () => issueToken({ roles: ['medecin'], audience: 'other-api' })],
    [
      'a foreign signing key',
      async () => issueToken({ roles: ['medecin'], key: (await generateKeyPair('RS256')).privateKey }),
    ],
  ])('rejects %s with UNAUTHENTICATED', async (_case, makeToken) => {
    const token = await makeToken();
    expect(await codeOf(authenticate(request(token), testVerifier))).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['the JWKS endpoint is unreachable', () => Promise.reject(new TypeError('fetch failed'))],
    ['the JWKS fetch times out', () => Promise.reject(new joseErrors.JWKSTimeout())],
  ])('fails closed with a distinct, logged UPSTREAM_UNAVAILABLE when %s', async (_case, keys) => {
    const logged: string[] = [];
    const verifier = new JoseTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      keys: keys as never,
      logger: { error: (_details, message) => void logged.push(message) },
    });
    expect(await codeOf(verifier.verify(await tokens.medecin()))).toBe('UPSTREAM_UNAVAILABLE');
    expect(logged).toEqual(['identity provider keys unavailable: token cannot be validated']);
  });

  it('does not report a claim-mapping failure as an identity-provider outage', async () => {
    const logged: string[] = [];
    const bug = new TypeError('claim mapping bug');
    const verifier = new JoseTokenVerifier({
      issuer: ISSUER,
      audience: AUDIENCE,
      keys: testKeys,
      logger: { error: (_details, message) => void logged.push(message) },
      mapClaims: () => {
        throw bug;
      },
    });

    await expect(verifier.verify(await tokens.medecin())).rejects.toBe(bug);
    expect(logged).toEqual([]);
  });

  it('rejects a malformed Authorization header', async () => {
    const malformed = new Request('http://localhost/graphql', { headers: { authorization: 'Basic abc' } });
    expect(await codeOf(authenticate(malformed, testVerifier))).toBe('UNAUTHENTICATED');
  });
});

describe('authorisation policies', () => {
  const principal = async (token: Promise<string>) => authenticate(request(await token), testVerifier);

  it('lets clinicians read every patient and a patient only their own record (BOLA)', async () => {
    expect(await codeOf(async () => assertPatientAccess(await principal(tokens.medecin()), FATMA))).toBeUndefined();
    expect(await codeOf(async () => assertPatientAccess(await principal(tokens.infirmier()), FATMA))).toBeUndefined();
    expect(await codeOf(async () => assertPatientAccess(await principal(tokens.patient(AHMED)), AHMED))).toBeUndefined();
    expect(await codeOf(async () => assertPatientAccess(await principal(tokens.patient(AHMED)), FATMA))).toBe('FORBIDDEN');
    expect(await codeOf(async () => assertPatientAccess(await principal(tokens.service('svc-mcp')), FATMA))).toBe(
      'FORBIDDEN',
    );
  });

  it('reserves staff-wide reads to MEDECIN, INFIRMIER and ADMIN', async () => {
    expect(await codeOf(async () => assertStaff(await principal(tokens.admin())))).toBeUndefined();
    expect(await codeOf(async () => assertStaff(await principal(tokens.patient(AHMED))))).toBe('FORBIDDEN');
    expect(await codeOf(async () => assertStaff(await principal(tokens.service('svc-orchestrator'))))).toBe('FORBIDDEN');
  });

  it('accepts the sheet publication only from the orchestrator service account', async () => {
    expect(await codeOf(async () => assertOrchestrator(await principal(tokens.service('svc-orchestrator'))))).toBeUndefined();
    expect(await codeOf(async () => assertOrchestrator(await principal(tokens.service('svc-hub'))))).toBe('FORBIDDEN');
    expect(
      await codeOf(async () =>
        assertOrchestrator(await principal(issueToken({ roles: ['medecin'], azp: 'svc-orchestrator' }))),
      ),
    ).toBe('FORBIDDEN');
  });

  it('checks @auth role lists and masks sensitive fields', async () => {
    const medecin = await principal(tokens.medecin());
    const infirmier = await principal(tokens.infirmier());
    expect(await codeOf(() => assertRoles(medecin, ['MEDECIN']))).toBeUndefined();
    expect(await codeOf(() => assertRoles(infirmier, ['MEDECIN']))).toBe('FORBIDDEN');
    expect(canSeeSensitive(medecin, ['MEDECIN', 'ADMIN'])).toBe(true);
    expect(canSeeSensitive(infirmier, ['MEDECIN', 'ADMIN'])).toBe(false);
  });
});
