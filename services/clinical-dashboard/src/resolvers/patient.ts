import { ageOn, DEVICE_ONLINE_WINDOW_MS } from '../domain/clinical.js';
import type { PatientProfile, PatientRecord, VitalsSnapshot } from '../domain/model.js';
import type { PatientResolvers } from '../generated/graphql.js';
import type { GraphQLContext } from './context.js';
import { orDegraded } from './upstream.js';

/** Upper bound of `Patient.aiAnomalies(first)` (contract: « `first` est limité à 50 »). */
const AI_ANOMALIES_MAX = 50;

type Identity = Pick<PatientProfile, 'cnamIdentifier' | 'givenName' | 'familyName' | 'birthDate' | 'sex'>;

/** Identity from the patient portal (source of truth), falling back to the read-model copy when it is down. */
async function identityOf(patient: PatientRecord, context: GraphQLContext): Promise<Identity> {
  const profile = await orDegraded(context, 'patient-portal', () => context.loaders.profile.load(patient.id), null);
  return profile ?? patient;
}

function vitalsOf(patient: PatientRecord, context: GraphQLContext): Promise<VitalsSnapshot | null> {
  return orDegraded(context, 'telemetry', () => context.loaders.vitals.load(patient.id), null);
}

export const Patient: PatientResolvers<GraphQLContext> = {
  cnamIdentifier: async (p, _args, ctx) => (await identityOf(p, ctx)).cnamIdentifier,
  givenName: async (p, _args, ctx) => (await identityOf(p, ctx)).givenName,
  familyName: async (p, _args, ctx) => (await identityOf(p, ctx)).familyName,
  fullName: async (p, _args, ctx) => {
    const identity = await identityOf(p, ctx);
    return `${identity.givenName} ${identity.familyName}`;
  },
  birthDate: async (p, _args, ctx) => (await identityOf(p, ctx)).birthDate,
  age: async (p, _args, ctx) => ageOn((await identityOf(p, ctx)).birthDate, ctx.services.clock.now()),
  sex: async (p, _args, ctx) => (await identityOf(p, ctx)).sex,

  latestVitals: async (p, _args, ctx) => (await vitalsOf(p, ctx))?.observations ?? [],
  news2: async (p, _args, ctx) => (await vitalsOf(p, ctx))?.news2 ?? null,
  riskLevel: async (p, _args, ctx) => (await vitalsOf(p, ctx))?.news2?.risk ?? null,

  alerts: (p, { status, first }, ctx) =>
    ctx.loaders.alertsByPatient.load({ patientId: p.id, status: status ?? null, first: Math.max(0, Math.min(first, 100)) }),
  interventions: (p, { status }, ctx) => ctx.loaders.interventionsByPatient.load({ patientId: p.id, status: status ?? null }),
  aiAnomalies: (p, { first }, ctx) =>
    ctx.loaders.anomaliesByPatient.load({ patientId: p.id, first: Math.max(0, Math.min(first, AI_ANOMALIES_MAX)) }),

  currentTreatment: (p, _args, ctx) =>
    orDegraded(ctx, 'patient-portal', () => ctx.loaders.treatments.load(p.id), []),
  upcomingAppointments: async (p, { first }, ctx) =>
    first <= 0
      ? []
      : orDegraded(
          ctx,
          'patient-portal',
          () => ctx.loaders.upcomingAppointments.load({ patientId: p.id, limit: Math.min(first, 100) }),
          [],
        ),

  coverage: async (p, _args, ctx) => {
    const check = await orDegraded(ctx, 'integration-hub', () => ctx.loaders.coverage.load(p.id), null);
    return check && { ...check, pathway: p.coverageReference.pathway, activeApci: p.coverageReference.activeApci };
  },

  devices: async (p, _args, ctx) => {
    const observations = (await vitalsOf(p, ctx))?.observations ?? [];
    const now = ctx.services.clock.now().getTime();
    return p.devices.map((device) => {
      const times = observations
        .filter((o) => o.deviceId === null || o.deviceId === device.id)
        .map((o) => Date.parse(o.effectiveAt));
      const last = times.length > 0 ? Math.max(...times) : null;
      return {
        ...device,
        lastSeenAt: last === null ? null : new Date(last).toISOString(),
        online: last !== null && now - last <= DEVICE_ONLINE_WINDOW_MS,
      };
    });
  },
};
