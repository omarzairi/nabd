import type { RealmRole } from '../domain/model.js';
import { DomainError } from '../domain/errors.js';
import type { Principal } from './principal.js';

/** Roles of the SDL `Role` enum (`@auth(roles: [...])`) and their Keycloak realm role. */
export type SchemaRole = 'MEDECIN' | 'INFIRMIER' | 'ADMIN' | 'SERVICE';

const REALM_ROLE: Readonly<Record<SchemaRole, RealmRole>> = {
  MEDECIN: 'medecin',
  INFIRMIER: 'infirmier',
  ADMIN: 'admin',
  SERVICE: 'service',
};

/** SDL rule: without `@auth`, an operation is open to MEDECIN, INFIRMIER or ADMIN. */
export const STAFF_ROLES: readonly SchemaRole[] = ['MEDECIN', 'INFIRMIER', 'ADMIN'];

/** The only service account allowed to publish intervention sheets (spec §6.3, §7 step 6). */
export const ORCHESTRATOR_CLIENT_ID = 'svc-orchestrator';

const forbidden = (message = 'Rôle insuffisant pour cette opération.') => new DomainError('FORBIDDEN', message);

export function hasAnyRole(principal: Principal, roles: readonly SchemaRole[]): boolean {
  return roles.some((role) => principal.roles.has(REALM_ROLE[role]));
}

export function assertRoles(principal: Principal, roles: readonly SchemaRole[]): void {
  if (!hasAnyRole(principal, roles)) throw forbidden();
}

export function assertStaff(principal: Principal): void {
  assertRoles(principal, STAFF_ROLES);
}

export function isStaff(principal: Principal): boolean {
  return hasAnyRole(principal, STAFF_ROLES);
}

/**
 * Object-level authorisation (OWASP API1 — BOLA): clinicians see every patient; a patient account sees only the
 * patient designated by its `patient_id` claim; anybody else is refused.
 */
export function canAccessPatient(principal: Principal, patientId: string): boolean {
  if (isStaff(principal)) return true;
  return principal.roles.has('patient') && principal.patientId !== null && principal.patientId === patientId;
}

export function assertPatientAccess(principal: Principal, patientId: string): void {
  if (!canAccessPatient(principal, patientId)) throw forbidden('Accès refusé : ce dossier patient ne vous appartient pas.');
}

/** `publishInterventionSheet`: role `service` (`@auth(roles: [SERVICE])`) and caller `svc-orchestrator`. */
export function assertOrchestrator(principal: Principal): void {
  if (!principal.roles.has('service') || principal.clientId !== ORCHESTRATOR_CLIENT_ID) {
    throw forbidden('Opération réservée au compte de service de l’orchestrateur.');
  }
}

/** Field-level authorisation: a sensitive field not allowed to the caller is masked (`null`). */
export function canSeeSensitive(principal: Principal, roles: readonly SchemaRole[]): boolean {
  return hasAnyRole(principal, roles);
}
