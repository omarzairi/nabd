import type {
  AlertRecord,
  AlertStatus,
  AnomalyRecord,
  AppointmentRecord,
  DispatchRecord,
  Instant,
  InterventionRecord,
  InterventionStatus,
  PatientRecord,
} from '../domain/model.js';
import { comparePatients, matchesCriteria } from '../domain/patients.js';
import type {
  PatientCriteria,
  ReadModelRepository,
  ReadModelTransaction,
  TimeRange,
} from '../application/ports.js';

interface State {
  patients: Map<string, PatientRecord>;
  alerts: Map<string, AlertRecord>;
  interventions: Map<string, InterventionRecord>;
  appointments: Map<string, AppointmentRecord>;
  dispatches: Map<string, DispatchRecord>;
  anomalies: Map<string, AnomalyRecord>;
  processed: Map<string, { type: string; at: Instant }>;
}

function emptyState(): State {
  return {
    patients: new Map(),
    alerts: new Map(),
    interventions: new Map(),
    appointments: new Map(),
    dispatches: new Map(),
    anomalies: new Map(),
    processed: new Map(),
  };
}

const copy = <T>(value: T): T => structuredClone(value);
const inRange = (instant: Instant, range?: TimeRange): boolean =>
  !range || (Date.parse(instant) >= Date.parse(range.from) && Date.parse(instant) <= Date.parse(range.to));
const newestFirst = (a: Instant, b: Instant): number => Date.parse(b) - Date.parse(a);

/**
 * In-memory adapter of the read model (unit tests and local runs without PostgreSQL). Transactions are serialised
 * and rolled back from a snapshot on failure, giving the same atomicity contract as the PostgreSQL adapter.
 */
export class InMemoryReadModelRepository implements ReadModelRepository {
  private state: State = emptyState();
  private queue: Promise<unknown> = Promise.resolve();
  private pendingFailure: Error | null = null;

  /** Test hook: the next write inside a transaction throws `error`. */
  failNextWrite(error: Error): void {
    this.pendingFailure = error;
  }

  private write(apply: () => void): Promise<void> {
    if (this.pendingFailure) {
      const error = this.pendingFailure;
      this.pendingFailure = null;
      return Promise.reject(error);
    }
    apply();
    return Promise.resolve();
  }

  transaction<T>(work: (tx: ReadModelTransaction) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const snapshot = copy(this.state);
      const s = this.state;
      const tx: ReadModelTransaction = {
        markProcessed: async (eventId, eventType, processedAt) => {
          if (s.processed.has(eventId)) return false;
          await this.write(() => s.processed.set(eventId, { type: eventType, at: processedAt }));
          return true;
        },
        getAlert: async (id) => copy(s.alerts.get(id) ?? null),
        saveAlert: (alert) => this.write(() => s.alerts.set(alert.id, copy(alert))),
        getIntervention: async (id) => copy(s.interventions.get(id) ?? null),
        saveIntervention: (i) => this.write(() => s.interventions.set(i.id, copy(i))),
        getAppointment: async (id) => copy(s.appointments.get(id) ?? null),
        saveAppointment: (a) => this.write(() => s.appointments.set(a.id, copy(a))),
        getDispatch: async (id) => copy(s.dispatches.get(id) ?? null),
        saveDispatch: (d) => this.write(() => s.dispatches.set(d.id, copy(d))),
        getAnomaly: async (id) => copy(s.anomalies.get(id) ?? null),
        saveAnomaly: (a) => this.write(() => s.anomalies.set(a.id, copy(a))),
      };
      try {
        return await work(tx);
      } catch (error) {
        this.state = snapshot;
        throw error;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async upsertPatients(patients: readonly PatientRecord[]): Promise<void> {
    for (const p of patients) this.state.patients.set(p.id, copy(p));
  }

  async insertAppointmentsIfAbsent(appointments: readonly AppointmentRecord[]): Promise<void> {
    for (const a of appointments) if (!this.state.appointments.has(a.id)) this.state.appointments.set(a.id, copy(a));
  }

  async getPatients(ids: readonly string[]): Promise<Array<PatientRecord | null>> {
    return ids.map((id) => copy(this.state.patients.get(id) ?? null));
  }

  async findPatients(criteria: PatientCriteria): Promise<PatientRecord[]> {
    return [...this.state.patients.values()]
      .filter((p) => matchesCriteria(p, criteria))
      .sort(comparePatients)
      .map(copy);
  }

  async getAlerts(ids: readonly string[]): Promise<Array<AlertRecord | null>> {
    return ids.map((id) => copy(this.state.alerts.get(id) ?? null));
  }

  async listAlertsForPatients(
    patientIds: readonly string[],
    options: { status: AlertStatus | null; first: number },
  ): Promise<AlertRecord[][]> {
    const all = [...this.state.alerts.values()].sort((a, b) => newestFirst(a.raisedAt, b.raisedAt));
    return patientIds.map((patientId) =>
      all
        .filter((a) => a.patientId === patientId && (!options.status || a.status === options.status))
        .slice(0, Math.max(0, options.first))
        .map(copy),
    );
  }

  async listAnomaliesForPatients(patientIds: readonly string[], options: { first: number }): Promise<AnomalyRecord[][]> {
    const all = [...this.state.anomalies.values()].sort(
      (a, b) => newestFirst(a.detectedAt, b.detectedAt) || a.id.localeCompare(b.id),
    );
    return patientIds.map((patientId) =>
      all
        .filter((a) => a.patientId === patientId)
        .slice(0, Math.max(0, options.first))
        .map(copy),
    );
  }

  async listAlertsForPatient(patientId: string, range?: TimeRange): Promise<AlertRecord[]> {
    return [...this.state.alerts.values()]
      .filter((a) => a.patientId === patientId && inRange(a.raisedAt, range))
      .sort((a, b) => newestFirst(a.raisedAt, b.raisedAt))
      .map(copy);
  }

  async getInterventions(ids: readonly string[]): Promise<Array<InterventionRecord | null>> {
    return ids.map((id) => copy(this.state.interventions.get(id) ?? null));
  }

  async getInterventionsByAlertIds(alertIds: readonly string[]): Promise<Array<InterventionRecord | null>> {
    const byAlert = new Map([...this.state.interventions.values()].map((i) => [i.alertId, i]));
    return alertIds.map((id) => copy(byAlert.get(id) ?? null));
  }

  async listInterventions(status: InterventionStatus | null): Promise<InterventionRecord[]> {
    return [...this.state.interventions.values()]
      .filter((i) => !status || i.status === status)
      .sort((a, b) => newestFirst(a.startedAt, b.startedAt))
      .map(copy);
  }

  async listInterventionsForPatients(
    patientIds: readonly string[],
    status: InterventionStatus | null,
  ): Promise<InterventionRecord[][]> {
    const all = await this.listInterventions(status);
    return patientIds.map((patientId) => all.filter((i) => i.patientId === patientId));
  }

  async listAppointmentsForPatient(patientId: string, range?: TimeRange): Promise<AppointmentRecord[]> {
    return [...this.state.appointments.values()]
      .filter((a) => a.patientId === patientId && inRange(a.start, range))
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
      .map(copy);
  }

  async ping(): Promise<void> {}
}
