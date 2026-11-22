import DataLoader from 'dataloader';
import type {
  AlertRecord,
  AlertStatus,
  AnomalyRecord,
  AppointmentView,
  CoverageCheck,
  InterventionRecord,
  InterventionStatus,
  MedicationLineView,
  PatientProfile,
  PatientRecord,
  VitalsSnapshot,
} from '../domain/model.js';
import type {
  BatchResult,
  HubPort,
  PortalPort,
  ReadModelRepository,
  TelemetryPort,
  UpcomingAppointmentsRequest,
} from '../application/ports.js';

/**
 * Per-request DataLoaders (anti N+1): every batch function calls its port exactly once with all the keys collected
 * during one tick of resolution, and results are cached for the request. A new set is created for every operation
 * (and for every event of a subscription) so data never leaks between requests or goes stale.
 */
export interface Loaders {
  patient: DataLoader<string, PatientRecord | null>;
  profile: DataLoader<string, PatientProfile | null>;
  treatments: DataLoader<string, MedicationLineView[]>;
  upcomingAppointments: DataLoader<{ patientId: string; limit: number }, AppointmentView[], string>;
  vitals: DataLoader<string, VitalsSnapshot>;
  coverage: DataLoader<string, CoverageCheck>;
  alert: DataLoader<string, AlertRecord | null>;
  alertsByPatient: DataLoader<{ patientId: string; status: AlertStatus | null; first: number }, AlertRecord[], string>;
  intervention: DataLoader<string, InterventionRecord | null>;
  interventionByAlert: DataLoader<string, InterventionRecord | null>;
  interventionsByPatient: DataLoader<{ patientId: string; status: InterventionStatus | null }, InterventionRecord[], string>;
  anomaliesByPatient: DataLoader<{ patientId: string; first: number }, AnomalyRecord[], string>;
}

export interface LoaderSources {
  repository: ReadModelRepository;
  portal: PortalPort;
  telemetry: TelemetryPort;
  hub: HubPort;
  now: () => Date;
}

/** A whole-batch failure (upstream down) becomes one Error per key, as DataLoader expects. */
async function perKey<K, V>(keys: readonly K[], call: () => Promise<BatchResult<V>>): Promise<Array<V | Error>> {
  try {
    return await call();
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    return keys.map(() => failure);
  }
}

/** Groups parametrised keys sharing the same parameters into one repository call per group. */
async function groupedBy<K, V>(
  keys: readonly K[],
  groupOf: (key: K) => string,
  load: (group: K[]) => Promise<V[]>,
): Promise<V[]> {
  const groups = new Map<string, { keys: K[]; indexes: number[] }>();
  keys.forEach((key, index) => {
    const id = groupOf(key);
    const group = groups.get(id) ?? { keys: [], indexes: [] };
    group.keys.push(key);
    group.indexes.push(index);
    groups.set(id, group);
  });
  const results: V[] = new Array<V>(keys.length);
  await Promise.all(
    [...groups.values()].map(async (group) => {
      const values = await load(group.keys);
      group.indexes.forEach((index, i) => (results[index] = values[i] as V));
    }),
  );
  return results;
}

export function createLoaders(sources: LoaderSources): Loaders {
  const { repository, portal, telemetry, hub } = sources;
  return {
    patient: new DataLoader((ids) => repository.getPatients(ids)),
    profile: new DataLoader((ids) => perKey(ids, () => portal.getProfiles(ids))),
    treatments: new DataLoader((ids) => perKey(ids, () => portal.getActiveTreatments(ids))),
    upcomingAppointments: new DataLoader(
      (keys) => {
        const from = sources.now().toISOString();
        const requests: UpcomingAppointmentsRequest[] = keys.map((k) => ({ ...k, from }));
        return perKey(keys, () => portal.getUpcomingAppointments(requests));
      },
      { cacheKeyFn: (k) => `${k.patientId}|${k.limit}` },
    ),
    vitals: new DataLoader((ids) => perKey(ids, () => telemetry.getVitalsSnapshots(ids))),
    coverage: new DataLoader((ids) => perKey(ids, () => hub.checkCoverages(ids))),
    alert: new DataLoader((ids) => repository.getAlerts(ids)),
    alertsByPatient: new DataLoader(
      (keys) =>
        groupedBy(
          keys,
          (k) => `${k.status ?? '*'}|${k.first}`,
          (group) =>
            repository.listAlertsForPatients(
              group.map((k) => k.patientId),
              { status: group[0]?.status ?? null, first: group[0]?.first ?? 10 },
            ),
        ),
      { cacheKeyFn: (k) => `${k.patientId}|${k.status ?? '*'}|${k.first}` },
    ),
    intervention: new DataLoader((ids) => repository.getInterventions(ids)),
    interventionByAlert: new DataLoader((ids) => repository.getInterventionsByAlertIds(ids)),
    interventionsByPatient: new DataLoader(
      (keys) =>
        groupedBy(
          keys,
          (k) => k.status ?? '*',
          (group) =>
            repository.listInterventionsForPatients(
              group.map((k) => k.patientId),
              group[0]?.status ?? null,
            ),
        ),
      { cacheKeyFn: (k) => `${k.patientId}|${k.status ?? '*'}` },
    ),
    anomaliesByPatient: new DataLoader(
      (keys) =>
        groupedBy(
          keys,
          (k) => String(k.first),
          (group) => repository.listAnomaliesForPatients(group.map((k) => k.patientId), { first: group[0]?.first ?? 5 }),
        ),
      { cacheKeyFn: (k) => `${k.patientId}|${k.first}` },
    ),
  };
}
