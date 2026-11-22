import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { ROLES, type RealmRole } from '../domain/model.js';
import { DomainError } from '../domain/errors.js';
import type { Principal } from './principal.js';

export interface TokenVerifier {
  verify(token: string): Promise<Principal>;
}

export interface JwtSettings {
  issuer: string;
  audience: string;
  keys: JWTVerifyGetKey;
  logger?: { error(details: Record<string, unknown>, message: string): void };
  /** Claims → principal mapping; defaults to the Keycloak realm `nabd` layout. */
  mapClaims?: (payload: JWTPayload) => Principal;
}

const KNOWN_ROLES: ReadonlySet<string> = new Set(ROLES);

function toPrincipal(payload: JWTPayload): Principal {
  const realmAccess = payload.realm_access as { roles?: unknown } | undefined;
  const roles = Array.isArray(realmAccess?.roles)
    ? realmAccess.roles.filter((r): r is RealmRole => typeof r === 'string' && KNOWN_ROLES.has(r))
    : [];
  const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
  return {
    subject: text(payload.sub) ?? 'anonymous',
    username: text(payload.preferred_username),
    roles: new Set(roles),
    patientId: text(payload.patient_id),
    clientId: text(payload.azp) ?? text(payload.client_id),
  };
}

/**
 * Validates Keycloak access tokens locally (zero trust: every service re-validates, spec §9): signature against the
 * realm JWKS, issuer, audience, expiry (30 s clock tolerance).
 */
export class JoseTokenVerifier implements TokenVerifier {
  constructor(private readonly settings: JwtSettings) {}

  /** Production wiring: keys fetched (and cached, with rotation) from `KEYCLOAK_JWKS_URL`. */
  static fromJwksUrl(jwksUrl: string, issuer: string, audience: string, logger?: JwtSettings['logger']): JoseTokenVerifier {
    const keys = createRemoteJWKSet(new URL(jwksUrl), { timeoutDuration: 5_000, cooldownDuration: 30_000 });
    return new JoseTokenVerifier({ issuer, audience, keys, ...(logger ? { logger } : {}) });
  }

  async verify(token: string): Promise<Principal> {
    // Only the verification itself is classified below: a failure while mapping the verified claims is a bug of this
    // service, not an identity-provider outage, and must not surface as UPSTREAM_UNAVAILABLE (503).
    const payload = await this.verifiedPayload(token);
    return (this.settings.mapClaims ?? toPrincipal)(payload);
  }

  private async verifiedPayload(token: string): Promise<JWTPayload> {
    try {
      const { payload } = await jwtVerify(token, this.settings.keys, {
        issuer: this.settings.issuer,
        audience: this.settings.audience,
        algorithms: ['RS256', 'PS256', 'ES256'],
        clockTolerance: 30,
      });
      return payload;
    } catch (error) {
      const keysUnavailable =
        error instanceof joseErrors.JWKSTimeout ||
        error instanceof joseErrors.JWKSInvalid ||
        !(error instanceof joseErrors.JOSEError);
      if (keysUnavailable) {
        // Fail closed, but say why: the caller's token may be fine, the realm keys could not be fetched.
        this.settings.logger?.error({ err: error }, 'identity provider keys unavailable: token cannot be validated');
        throw new DomainError('UPSTREAM_UNAVAILABLE', 'Fournisseur d’identité injoignable : jeton non vérifiable.');
      }
      throw new DomainError('UNAUTHENTICATED', 'Jeton absent, expiré ou invalide.');
    }
  }
}

/** Reads the bearer token of a request and validates it. */
export async function authenticate(request: Request, verifier: TokenVerifier): Promise<Principal> {
  const header = request.headers.get('authorization');
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  if (!match?.[1]) throw new DomainError('UNAUTHENTICATED', 'Jeton absent, expiré ou invalide.');
  return verifier.verify(match[1]);
}
