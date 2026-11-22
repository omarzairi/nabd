import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from 'jose';
import { JoseTokenVerifier } from '../../src/auth/jwt.js';

export const ISSUER = 'http://localhost:8000/auth/realms/nabd';
export const AUDIENCE = 'nabd-api';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const publicJwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
export const testKeys: JWTVerifyGetKey = createLocalJWKSet({ keys: [publicJwk] });

export const testVerifier = new JoseTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: testKeys });

export interface TokenOptions {
  subject?: string;
  username?: string;
  roles?: string[];
  patientId?: string;
  azp?: string;
  issuer?: string;
  audience?: string | string[];
  expiresIn?: string | number;
  key?: Parameters<SignJWT['sign']>[0];
}

/** Signs a Keycloak-shaped access token with the test key (validated locally, never against a real IdP). */
export async function issueToken(options: TokenOptions = {}): Promise<string> {
  const claims: Record<string, unknown> = {
    realm_access: { roles: options.roles ?? [] },
    azp: options.azp ?? 'nabd-web',
    preferred_username: options.username ?? 'dr.belhadj',
  };
  if (options.patientId) claims.patient_id = options.patientId;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setSubject(options.subject ?? 'f2d6c0a4-1b7e-4b52-9a37-1c1f2b3d4e5f')
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? '5m')
    .sign(options.key ?? privateKey);
}

export const tokens = {
  medecin: () => issueToken({ roles: ['medecin'], username: 'dr.belhadj' }),
  infirmier: () => issueToken({ roles: ['infirmier'], username: 'inf.ayari' }),
  admin: () => issueToken({ roles: ['admin'], username: 'admin.nabd' }),
  patient: (patientId: string, username = 'ahmed.bensalah') =>
    issueToken({ roles: ['patient'], username, patientId }),
  service: (clientId: string) =>
    issueToken({ roles: ['service'], username: `service-account-${clientId}`, azp: clientId }),
};
