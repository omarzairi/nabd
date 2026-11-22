/**
 * Role model of the client. Roles are the Keycloak realm roles carried in `realm_access.roles` of the access
 * token. Guards built on them are a UX concern only: the gateway and every service re-validate the token.
 */
export const ROLES = ['patient', 'medecin', 'infirmier', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const SPACES = ['soignant', 'patient', 'admin'] as const;
export type Space = (typeof SPACES)[number];

/** Which realm roles open which space. */
export const SPACE_ROLES: Record<Space, readonly Role[]> = {
  soignant: ['medecin', 'infirmier'],
  patient: ['patient'],
  admin: ['admin'],
};

export interface AccessClaims {
  roles: Role[];
  /** Platform id of the patient (claim `patient_id`), present for patient accounts only. */
  patientId?: string;
  staffId?: string;
  username?: string;
  displayName?: string;
  /** OAuth scopes granted to this token (claim `scope`). */
  scopes?: string[];
}

const isRole = (value: unknown): value is Role => typeof value === 'string' && (ROLES as readonly string[]).includes(value);

function decodePayload(token: string): Record<string, unknown> | null {
  const segment = token.split('.')[1];
  if (!segment) return null;
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const stringClaim = (payload: Record<string, unknown>, name: string): string | undefined => {
  const value = payload[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

/** Reads the claims the client needs from the access token payload. Never throws: a bad token has no role. */
export function claimsFromAccessToken(token: string): AccessClaims {
  const payload = decodePayload(token);
  if (!payload) return { roles: [] };
  const realmAccess = payload.realm_access;
  const rawRoles =
    typeof realmAccess === 'object' && realmAccess !== null ? (realmAccess as { roles?: unknown }).roles : undefined;
  return {
    roles: Array.isArray(rawRoles) ? rawRoles.filter(isRole) : [],
    patientId: stringClaim(payload, 'patient_id'),
    staffId: stringClaim(payload, 'staff_id'),
    username: stringClaim(payload, 'preferred_username'),
    displayName: stringClaim(payload, 'name'),
    scopes: stringClaim(payload, 'scope')?.split(' ').filter(Boolean) ?? [],
  };
}

export const canAccess = (roles: readonly Role[], space: Space): boolean =>
  SPACE_ROLES[space].some((role) => roles.includes(role));

/** First space the person may open (care first, administration last), or `null` without any known role. */
export const homeSpace = (roles: readonly Role[]): Space | null => SPACES.find((space) => canAccess(roles, space)) ?? null;

export const spacePath = (space: Space): `/${Space}` => `/${space}`;
