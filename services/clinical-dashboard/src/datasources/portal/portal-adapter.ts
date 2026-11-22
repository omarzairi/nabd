import createClient from 'openapi-fetch';
import type { AppointmentView, MedicationLineView, PatientProfile } from '../../domain/model.js';
import {
  UpstreamUnavailableError,
  type BatchResult,
  type PortalPort,
  type StaffDirectory,
  type UpcomingAppointmentsRequest,
} from '../../application/ports.js';
import type { components, paths } from '../../generated/portal-api.js';
import { batchCall, serviceFetch, type FetchFn } from '../http.js';
import type { TokenProvider } from '../service-token.js';

type Schemas = components['schemas'];

export interface PortalSettings {
  /** `PORTAL_BASE_URL`, e.g. `http://patient-portal:8083/api/v1`. */
  baseUrl: string;
  tokens: TokenProvider;
  staff: StaffDirectory;
  timeoutMs: number;
  concurrency?: number;
  fetch?: FetchFn;
}

const DATASOURCE = 'patient-portal';

export function toProfile(patient: Schemas['Patient']): PatientProfile {
  return {
    id: patient.id,
    cnamIdentifier: patient.cnamIdentifier,
    givenName: patient.givenName,
    familyName: patient.familyName,
    birthDate: patient.birthDate,
    sex: patient.sex,
    service: patient.service,
  };
}

export function toMedicationLines(prescriptions: Schemas['Prescription'][], staff: StaffDirectory): MedicationLineView[] {
  return prescriptions.flatMap((prescription) =>
    prescription.lines.map((line) => ({
      codePct: line.codePct,
      brandName: line.brandName,
      dci: line.dci,
      atcCode: line.atcCode ?? null,
      category: line.category,
      dosage: line.dosage,
      prescribedAt: prescription.issuedAt,
      prescriber: staff.get(prescription.prescriberId)?.displayName ?? null,
    })),
  );
}

export function toAppointmentView(appointment: Schemas['Appointment'], staff: StaffDirectory): AppointmentView {
  return {
    id: appointment.id,
    start: appointment.start,
    end: appointment.end,
    status: appointment.status,
    type: appointment.type,
    mode: appointment.mode,
    reason: appointment.reason ?? null,
    practitioner: staff.get(appointment.practitionerId)?.displayName ?? null,
  };
}

function unavailable(status: number, operation: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(DATASOURCE, `patient-portal ${operation} : HTTP ${status}`);
}

/**
 * Adapter of the patient portal REST API (types generated from `contracts/openapi/patient-portal.v1.yaml`).
 * The contract has no batch endpoint: each DataLoader batch is one bounded fan-out.
 */
export class PortalRestAdapter implements PortalPort {
  private readonly client;
  private readonly concurrency: number;

  constructor(private readonly settings: PortalSettings) {
    this.client = createClient<paths>({
      baseUrl: settings.baseUrl,
      fetch: serviceFetch(settings.tokens, settings.timeoutMs, settings.fetch),
    });
    this.concurrency = settings.concurrency ?? 8;
  }

  getProfiles(patientIds: readonly string[]): Promise<BatchResult<PatientProfile | null>> {
    return batchCall(DATASOURCE, patientIds, this.concurrency, async (patientId) => {
      const { data, response } = await this.client.GET('/patients/{patientId}', {
        params: { path: { patientId } },
      });
      if (response.status === 404) return null;
      if (!data) throw unavailable(response.status, 'getPatient');
      return toProfile(data);
    });
  }

  getActiveTreatments(patientIds: readonly string[]): Promise<BatchResult<MedicationLineView[]>> {
    return batchCall(DATASOURCE, patientIds, this.concurrency, async (patientId) => {
      const { data, response } = await this.client.GET('/patients/{patientId}/prescriptions', {
        params: { path: { patientId }, query: { status: 'ACTIVE', limit: 100 } },
      });
      if (response.status === 404) return [];
      if (!data) throw unavailable(response.status, 'listPatientPrescriptions');
      return toMedicationLines(data.items, this.settings.staff);
    });
  }

  getUpcomingAppointments(requests: readonly UpcomingAppointmentsRequest[]): Promise<BatchResult<AppointmentView[]>> {
    return batchCall(DATASOURCE, requests, this.concurrency, async ({ patientId, from, limit }) => {
      const { data, response } = await this.client.GET('/patients/{patientId}/appointments', {
        params: { path: { patientId }, query: { status: 'BOOKED', from, limit } },
      });
      if (response.status === 404) return [];
      if (!data) throw unavailable(response.status, 'listPatientAppointments');
      return data.items
        .map((a) => toAppointmentView(a, this.settings.staff))
        .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
        .slice(0, limit);
    });
  }
}

