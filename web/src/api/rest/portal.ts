import type { components, paths } from './generated/portal';
import { createRestClient, expectData } from './http';
import { ApiError } from '@/api/problem';
import { endpoints } from '@/config';

/** Typed client of the patient portal (REST, OpenAPI 3.1) — `/api/portal/v1` behind the gateway. */
type Schemas = components['schemas'];
export type Patient = Schemas['Patient'];
export type PatientPatch = Schemas['PatientPatch'];
export type Appointment = Schemas['Appointment'];
export type AppointmentCreate = Schemas['AppointmentCreate'];
export type AppointmentUpdate = Schemas['AppointmentUpdate'];
export type Practitioner = Schemas['Practitioner'];
export type Slot = Schemas['Slot'];
export type Prescription = Schemas['Prescription'];
export type Specialty = Schemas['Specialty'];
export type ConsultationMode = Schemas['ConsultationMode'];

/** A resource with the entity tag needed for conditional updates (`If-Match`). */
export interface Versioned<T> {
  value: T;
  etag: string;
}

const client = createRestClient<paths>(endpoints.portal);

function versioned<T>(result: { data?: T; response: Response }): Versioned<T> {
  const etag = result.response.headers.get('ETag');
  if (!etag) throw new ApiError({ kind: 'http', status: result.response.status, message: 'Missing ETag header' });
  return { value: expectData(result), etag };
}

export const portal = {
  async getPatient(patientId: string): Promise<Versioned<Patient>> {
    return versioned(await client.GET('/patients/{patientId}', { params: { path: { patientId } } }));
  },

  /** JSON Merge Patch (RFC 7396) guarded by `If-Match`: a stale version yields 412 instead of a lost update. */
  async updatePatient(patientId: string, patch: PatientPatch, etag: string): Promise<Versioned<Patient>> {
    return versioned(
      await client.PATCH('/patients/{patientId}', {
        params: { path: { patientId }, header: { 'If-Match': etag } },
        body: patch,
        headers: { 'Content-Type': 'application/merge-patch+json' },
      }),
    );
  },

  async listPractitioners(specialty?: Specialty): Promise<Practitioner[]> {
    const page = expectData(await client.GET('/practitioners', { params: { query: { specialty, limit: 100 } } }));
    return page.items;
  },

  async listFreeSlots(practitionerId: string, from: Date, to: Date): Promise<Slot[]> {
    const page = expectData(
      await client.GET('/practitioners/{practitionerId}/slots', {
        params: {
          path: { practitionerId },
          query: { from: from.toISOString(), to: to.toISOString(), status: 'FREE', limit: 100 },
        },
      }),
    );
    return page.items;
  },

  async listAppointments(patientId: string, cursor?: string): Promise<{ items: Appointment[]; nextCursor: string | null }> {
    return expectData(
      await client.GET('/patients/{patientId}/appointments', { params: { path: { patientId }, query: { cursor, limit: 20 } } }),
    );
  },

  /** `Idempotency-Key` makes the creation safe to retry: the same key never books twice. */
  async bookAppointment(patientId: string, body: AppointmentCreate, idempotencyKey: string): Promise<Appointment> {
    return expectData(
      await client.POST('/patients/{patientId}/appointments', {
        params: { path: { patientId }, header: { 'Idempotency-Key': idempotencyKey } },
        body,
      }),
    );
  },

  async getAppointment(appointmentId: string): Promise<Versioned<Appointment>> {
    return versioned(await client.GET('/appointments/{appointmentId}', { params: { path: { appointmentId } } }));
  },

  async rescheduleAppointment(appointmentId: string, body: AppointmentUpdate, etag: string): Promise<Appointment> {
    return expectData(
      await client.PUT('/appointments/{appointmentId}', {
        params: { path: { appointmentId }, header: { 'If-Match': etag } },
        body,
      }),
    );
  },

  async cancelAppointment(appointmentId: string, reason?: string): Promise<void> {
    await client.DELETE('/appointments/{appointmentId}', { params: { path: { appointmentId }, query: { reason } } });
  },

  async listPrescriptions(patientId: string): Promise<Prescription[]> {
    const page = expectData(
      await client.GET('/patients/{patientId}/prescriptions', { params: { path: { patientId }, query: { limit: 100 } } }),
    );
    return page.items;
  },
};
