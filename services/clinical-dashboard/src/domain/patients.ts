import type { PatientRecord, RiskLevel } from './model.js';
import { DomainError } from './errors.js';

/** Lower-case, accent-free form used for search and ordering (« Diabète » ~ « diabete »). */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

/**
 * Ordering key of the patient directory: family name, given name, then id (total order → stable cursors). The
 * separator U+0001 sorts before any printable character and, unlike U+0000, can be stored by PostgreSQL; the key is
 * compared code unit by code unit in JavaScript and with `COLLATE "C"` in SQL (same order).
 */
export function patientSortKey(patient: Pick<PatientRecord, 'familyName' | 'givenName' | 'id'>): string {
  return `${normalizeText(patient.familyName)}\u0001${normalizeText(patient.givenName)}\u0001${patient.id}`;
}

export function comparePatients(a: PatientRecord, b: PatientRecord): number {
  const ka = patientSortKey(a);
  const kb = patientSortKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export interface DirectoryCriteria {
  service?: string | null | undefined;
  pathology?: string | null | undefined;
  search?: string | null | undefined;
}

/**
 * Directory filter (criteria are cumulative). `pathology` matches an ICD-10 code prefix or a word of the condition
 * label; `search` matches the given or family name. Both are case- and accent-insensitive.
 */
export function matchesCriteria(patient: PatientRecord, criteria: DirectoryCriteria): boolean {
  if (criteria.service && patient.service !== criteria.service) return false;
  if (criteria.pathology) {
    const needle = normalizeText(criteria.pathology);
    const found = patient.conditions.some(
      (c) => normalizeText(c.icd10Code).startsWith(needle) || normalizeText(c.label).includes(needle),
    );
    if (!found) return false;
  }
  if (criteria.search) {
    const needle = normalizeText(criteria.search);
    const fullName = normalizeText(`${patient.givenName} ${patient.familyName}`);
    const reversed = normalizeText(`${patient.familyName} ${patient.givenName}`);
    if (!fullName.includes(needle) && !reversed.includes(needle)) return false;
  }
  return true;
}

// ----------------------------------------------------------------------------------------------------------------
// Relay Cursor Connections
// ----------------------------------------------------------------------------------------------------------------

const CURSOR_PREFIX = 'patient:';
export const MAX_PAGE_SIZE = 100;

/** Opaque cursor of a node: depends only on the node id, so it is stable across pages, filters and time. */
export function encodeCursor(patientId: string): string {
  return Buffer.from(`${CURSOR_PREFIX}${patientId}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): string {
  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!decoded.startsWith(CURSOR_PREFIX) || decoded.length === CURSOR_PREFIX.length) {
    throw new DomainError('BAD_USER_INPUT', 'Curseur de pagination invalide.');
  }
  return decoded.slice(CURSOR_PREFIX.length);
}

export interface PageRequest {
  first: number;
  /** Sort key of the node designated by the `after` cursor (keyset pagination). */
  afterKey: string | null;
}

export interface Page<T> {
  items: T[];
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  totalCount: number;
}

export function validatePageSize(first: number): void {
  if (!Number.isInteger(first) || first < 0 || first > MAX_PAGE_SIZE) {
    throw new DomainError('BAD_USER_INPUT', `« first » doit être compris entre 0 et ${MAX_PAGE_SIZE}.`);
  }
}

/** Keyset pagination over an already filtered and ordered list. */
export function paginate(ordered: readonly PatientRecord[], request: PageRequest): Page<PatientRecord> {
  validatePageSize(request.first);
  const start =
    request.afterKey === null ? 0 : ordered.findIndex((p) => patientSortKey(p) > (request.afterKey as string));
  const from = start === -1 ? ordered.length : start;
  const items = ordered.slice(from, from + request.first);
  return {
    items,
    hasNextPage: from + request.first < ordered.length,
    hasPreviousPage: from > 0,
    totalCount: ordered.length,
  };
}

/** NEWS2 risk band filter (applied after the directory query: it needs live telemetry). */
export function matchesRisk(riskLevel: RiskLevel | null, wanted: RiskLevel | null | undefined): boolean {
  return !wanted || riskLevel === wanted;
}
