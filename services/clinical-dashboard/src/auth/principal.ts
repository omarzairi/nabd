import type { RealmRole } from '../domain/model.js';

/** Authenticated caller, built from a validated Keycloak access token. */
export interface Principal {
  /** `sub` claim. */
  subject: string;
  /** `preferred_username` (e.g. `dr.belhadj`; `service-account-svc-orchestrator` for a service account). */
  username: string | null;
  /** Realm roles of the platform found in `realm_access.roles`. */
  roles: ReadonlySet<RealmRole>;
  /** `patient_id` claim of a patient account. */
  patientId: string | null;
  /** Authorised party (`azp`, or `client_id`) — the calling client / service account. */
  clientId: string | null;
}

/** Name recorded as the author of a command (acknowledgement, false alarm). */
export function actorName(principal: Principal): string {
  return principal.username ?? principal.subject;
}
