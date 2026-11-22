import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import type {
  ApciDecisionRecord,
  AppointmentRecord,
  CarePathway,
  ClinicalService,
  ConsultationMode,
  PatientRecord,
  Sex,
  Spo2Scale,
  StaffMember,
  VitalType,
} from '../domain/model.js';
import type { ReadModelRepository, StaffDirectory } from '../application/ports.js';

/**
 * Loader of the shared fictitious data set (`contracts/seed/seed-data.yaml`, single source of truth, spec §5).
 * Only the fields the dashboard needs are read; unknown fields are ignored (tolerant reader).
 */

interface SeedCondition {
  icd10Code: string;
  label: string;
  active?: boolean;
  apci?: boolean;
  apciCode?: number;
}

interface SeedPatient {
  id: string;
  cnamIdentifier: string;
  givenName: string;
  familyName: string;
  birthDate: string;
  sex: Sex;
  service: ClinicalService;
  attendingPractitionerId?: string;
  conditions?: SeedCondition[];
  monitoring?: { deviceId?: string; spo2Scale?: Spo2Scale };
}

interface SeedFile {
  staff?: Array<{ id: string; title?: string; givenName: string; familyName: string; username?: string }>;
  patients?: SeedPatient[];
  devices?: Array<{ id: string; patientId: string; model: string; firmwareVersion?: string; capabilities?: VitalType[] }>;
  slots?: Array<{ id: string; practitionerId: string; dayOffset: number; startTimeUtc: string; durationMinutes: number }>;
  appointments?: Array<{
    id: string;
    patientId: string;
    practitionerId?: string;
    slotId: string;
    status: AppointmentRecord['status'];
    type: AppointmentRecord['type'];
    mode?: ConsultationMode;
    reason?: string;
  }>;
  cnam?: {
    referenceTables?: { apciList?: Array<{ code: number; label: string }> };
    insured?: Array<{
      patientId?: string;
      filiere?: 'PUBLIQUE' | 'PRIVEE' | 'REMBOURSEMENT';
      apciDecisions?: Array<{
        numeroDecision: string;
        codeAPCI: number;
        diagnosticCIM10: string;
        dateDebut: string;
        dureeMois: number;
        statut: string;
      }>;
    }>;
  };
}

export interface SeedData {
  patients: PatientRecord[];
  staff: StaffMember[];
  appointments: AppointmentRecord[];
}

const PATHWAYS: Readonly<Record<string, CarePathway>> = {
  PUBLIQUE: 'PUBLIC',
  PRIVEE: 'PRIVATE',
  REMBOURSEMENT: 'REIMBURSEMENT',
};

const DAY_MS = 86_400_000;

/** `start = (load date + dayOffset days) at startTimeUtc` — the rule of the seed file, shared with the portal. */
function slotStart(loadDate: Date, dayOffset: number, startTimeUtc: string): Date {
  const [hours, minutes] = startTimeUtc.split(':').map(Number);
  const midnight = Date.UTC(loadDate.getUTCFullYear(), loadDate.getUTCMonth(), loadDate.getUTCDate());
  return new Date(midnight + dayOffset * DAY_MS + ((hours ?? 0) * 60 + (minutes ?? 0)) * 60_000);
}

export function parseSeed(text: string, loadDate: Date): SeedData {
  const seed = parse(text) as SeedFile;
  const apciLabels = new Map((seed.cnam?.referenceTables?.apciList ?? []).map((a) => [a.code, a.label]));
  const insured = new Map((seed.cnam?.insured ?? []).filter((i) => i.patientId).map((i) => [i.patientId as string, i]));
  const devicesByPatient = new Map<string, NonNullable<SeedFile['devices']>>();
  for (const device of seed.devices ?? []) {
    devicesByPatient.set(device.patientId, [...(devicesByPatient.get(device.patientId) ?? []), device]);
  }

  const patients: PatientRecord[] = (seed.patients ?? []).map((p) => {
    const cnam = insured.get(p.id);
    const conditions = (p.conditions ?? []).filter((c) => c.active !== false);
    const activeApci: ApciDecisionRecord[] = (cnam?.apciDecisions ?? [])
      .filter((d) => d.statut === 'ACCORDEE')
      .map((d) => ({
        decisionNumber: d.numeroDecision,
        apciCode: d.codeAPCI,
        label:
          apciLabels.get(d.codeAPCI) ??
          conditions.find((c) => c.icd10Code === d.diagnosticCIM10)?.label ??
          d.diagnosticCIM10,
        icd10Code: d.diagnosticCIM10,
        startDate: d.dateDebut,
        durationMonths: d.dureeMois,
      }));
    return {
      id: p.id,
      cnamIdentifier: p.cnamIdentifier,
      givenName: p.givenName,
      familyName: p.familyName,
      birthDate: p.birthDate,
      sex: p.sex,
      service: p.service,
      spo2Scale: p.monitoring?.spo2Scale ?? 'SCALE_1',
      attendingPractitionerId: p.attendingPractitionerId ?? null,
      conditions: conditions.map((c) => ({
        icd10Code: c.icd10Code,
        label: c.label,
        apci: c.apci === true,
        apciCode: c.apci === true && c.apciCode !== undefined ? c.apciCode : null,
      })),
      devices: (devicesByPatient.get(p.id) ?? []).map((d) => ({
        id: d.id,
        model: d.model,
        firmwareVersion: d.firmwareVersion ?? null,
        capabilities: [...(d.capabilities ?? [])],
      })),
      coverageReference: {
        pathway: cnam?.filiere ? (PATHWAYS[cnam.filiere] ?? null) : null,
        activeApci,
      },
    };
  });

  const staff: StaffMember[] = (seed.staff ?? []).map((s) => ({
    id: s.id,
    username: s.username ?? null,
    displayName: [s.title, s.givenName, s.familyName].filter(Boolean).join(' '),
  }));

  const slots = new Map((seed.slots ?? []).map((s) => [s.id, s]));
  const appointments: AppointmentRecord[] = [];
  for (const a of seed.appointments ?? []) {
    const slot = slots.get(a.slotId);
    if (!slot) continue;
    const start = slotStart(loadDate, slot.dayOffset, slot.startTimeUtc);
    appointments.push({
      id: a.id,
      patientId: a.patientId,
      practitionerId: a.practitionerId ?? slot.practitionerId,
      start: start.toISOString(),
      end: new Date(start.getTime() + slot.durationMinutes * 60_000).toISOString(),
      status: a.status,
      type: a.type,
      mode: a.mode ?? null,
      reason: a.reason ?? null,
      interventionId: null,
    });
  }

  return { patients, staff, appointments };
}

export async function loadSeedFile(path: string, loadDate: Date = new Date()): Promise<SeedData> {
  return parseSeed(await readFile(path, 'utf8'), loadDate);
}

/** Idempotent: directory upserted, seed appointments inserted only once (projections own them afterwards). */
export async function applySeed(repository: ReadModelRepository, seed: SeedData): Promise<void> {
  await repository.upsertPatients(seed.patients);
  await repository.insertAppointmentsIfAbsent(seed.appointments);
}

export class SeedStaffDirectory implements StaffDirectory {
  private readonly byId: Map<string, StaffMember>;

  constructor(staff: readonly StaffMember[]) {
    this.byId = new Map(staff.map((s) => [s.id, s]));
  }

  get(id: string): StaffMember | undefined {
    return this.byId.get(id);
  }
}
