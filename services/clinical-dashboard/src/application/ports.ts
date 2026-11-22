/**
 * Ports of the hexagon (application layer). Adapters live in `readmodel/`, `datasources/` and `messaging/`;
 * the GraphQL layer and the Kafka consumers only depend on these interfaces.
 */
import type {
  AlertRecord,
  AlertStatus,
  AnomalyRecord,
  AppointmentRecord,
  AppointmentView,
  CareSheetRecord,
  ClinicalService,
  CoverageCheck,
  DispatchRecord,
  Instant,
  InterventionRecord,
  InterventionStatus,
  MedicationLineView,
  PatientProfile,
  PatientRecord,
  StaffMember,
  VitalObservationRecord,
  VitalsSnapshot,
} from '../domain/model.js';

// ----------------------------------------------------------------------------------------------------------------
// Read model (CQRS query side)
// ----------------------------------------------------------------------------------------------------------------

/** Directory criteria evaluated by the repository (riskLevel needs live telemetry: applied by the use case). */
export interface PatientCriteria {
  service?: ClinicalService | null | undefined;
  pathology?: string | null | undefined;
  search?: string | null | undefined;
}

export interface TimeRange {
  from: Instant;
  to: Instant;
}

/** Writes of one projection, applied atomically together with the processed-event mark. */
export interface ReadModelTransaction {
  /** Idempotent Consumer: records the CloudEvents `ce_id`; `false` when it was already processed. */
  markProcessed(eventId: string, eventType: string, processedAt: Instant): Promise<boolean>;
  getAlert(id: string): Promise<AlertRecord | null>;
  saveAlert(alert: AlertRecord): Promise<void>;
  getIntervention(id: string): Promise<InterventionRecord | null>;
  saveIntervention(intervention: InterventionRecord): Promise<void>;
  getAppointment(id: string): Promise<AppointmentRecord | null>;
  saveAppointment(appointment: AppointmentRecord): Promise<void>;
  getDispatch(id: string): Promise<DispatchRecord | null>;
  saveDispatch(dispatch: DispatchRecord): Promise<void>;
  getAnomaly(id: string): Promise<AnomalyRecord | null>;
  saveAnomaly(anomaly: AnomalyRecord): Promise<void>;
}

export interface ReadModelRepository {
  /** Unit of work: every write of `work` is committed together, or none is. */
  transaction<T>(work: (tx: ReadModelTransaction) => Promise<T>): Promise<T>;
  /** Idempotent upsert of the seeded reference data (patient directory). */
  upsertPatients(patients: readonly PatientRecord[]): Promise<void>;
  /** Seed appointments are inserted only when absent (the projection owns them afterwards). */
  insertAppointmentsIfAbsent(appointments: readonly AppointmentRecord[]): Promise<void>;

  getPatients(ids: readonly string[]): Promise<Array<PatientRecord | null>>;
  /** Patients matching the criteria, ordered by family name, given name, id (stable cursor order). */
  findPatients(criteria: PatientCriteria): Promise<PatientRecord[]>;

  getAlerts(ids: readonly string[]): Promise<Array<AlertRecord | null>>;
  /** Most recent first, at most `first` per patient; one list per requested patient (batched). */
  listAlertsForPatients(
    patientIds: readonly string[],
    options: { status: AlertStatus | null; first: number },
  ): Promise<AlertRecord[][]>;
  listAlertsForPatient(patientId: string, range?: TimeRange): Promise<AlertRecord[]>;

  getInterventions(ids: readonly string[]): Promise<Array<InterventionRecord | null>>;
  getInterventionsByAlertIds(alertIds: readonly string[]): Promise<Array<InterventionRecord | null>>;
  /** Most recent first. */
  listInterventions(status: InterventionStatus | null): Promise<InterventionRecord[]>;
  listInterventionsForPatients(
    patientIds: readonly string[],
    status: InterventionStatus | null,
  ): Promise<InterventionRecord[][]>;

  listAppointmentsForPatient(patientId: string, range?: TimeRange): Promise<AppointmentRecord[]>;

  /** AI pre-alerts (ruling R21), most recent first, at most `first` per patient; one list per requested patient. */
  listAnomaliesForPatients(patientIds: readonly string[], options: { first: number }): Promise<AnomalyRecord[][]>;

  /** Liveness of the store (readiness probe). */
  ping(): Promise<void>;
}

/** Pushes read-model changes to the live subscriptions (Observer). */
export interface ChangeNotifier {
  alertRaised(alert: AlertRecord): void;
  interventionUpdated(intervention: InterventionRecord): void;
  /** A new AI pre-alert (never decisional: display only). */
  anomalyDetected(anomaly: AnomalyRecord): void;
}

// ----------------------------------------------------------------------------------------------------------------
// Datasources (API Composition). Batch methods return one entry per key, in key order: a value, or an Error for
// that key only. A rejected promise means the whole upstream is unavailable.
// ----------------------------------------------------------------------------------------------------------------

export type BatchResult<T> = Array<T | Error>;

export interface UpcomingAppointmentsRequest {
  patientId: string;
  from: Instant;
  limit: number;
}

/** patient-portal (REST, OpenAPI `patient-portal.v1.yaml`). */
export interface PortalPort {
  getProfiles(patientIds: readonly string[]): Promise<BatchResult<PatientProfile | null>>;
  getActiveTreatments(patientIds: readonly string[]): Promise<BatchResult<MedicationLineView[]>>;
  getUpcomingAppointments(requests: readonly UpcomingAppointmentsRequest[]): Promise<BatchResult<AppointmentView[]>>;
}

/** telemetry (gRPC, `nabd.telemetry.v1.MonitoringService`). */
export interface TelemetryPort {
  getVitalsSnapshots(patientIds: readonly string[]): Promise<BatchResult<VitalsSnapshot>>;
  /** Live samples of one patient until `signal` aborts. */
  watchVitals(patientId: string, signal: AbortSignal): AsyncIterable<VitalObservationRecord>;
}

/** integration-hub (REST/FHIR, OpenAPI `integration-hub.v1.yaml`). */
export interface HubPort {
  checkCoverages(patientIds: readonly string[]): Promise<BatchResult<CoverageCheck>>;
  searchCareSheets(patientId: string, from: string, to: string): Promise<CareSheetRecord[]>;
}

/** Reference data loaded from the seed (staff names). */
export interface StaffDirectory {
  get(id: string): StaffMember | undefined;
}

// ----------------------------------------------------------------------------------------------------------------
// Commands (outbound events)
// ----------------------------------------------------------------------------------------------------------------

export type CareCommandType = 'tn.nabd.care.intervention.acknowledge.v1' | 'tn.nabd.care.intervention.false-alarm.v1';

export interface CareCommand {
  type: CareCommandType;
  /**
   * (interventionId, command, actor, request id): the CloudEvents `ce_id` is derived from it, so a retried command
   * keeps its id and the orchestrator (Idempotent Consumer on `ce_id`) applies it once.
   */
  idempotencyKey: string;
  patientId: string;
  /** Chain of the alert: the alertId. */
  correlationId: string;
  data: Record<string, unknown>;
}

/** Publishes physicians' commands on `nabd.care.commands.v1`. */
export interface CommandPublisher {
  publish(command: CareCommand): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Error raised by an adapter when its upstream service cannot answer (timeout, 5xx, transport failure). */
export class UpstreamUnavailableError extends Error {
  constructor(
    readonly datasource: 'patient-portal' | 'telemetry' | 'integration-hub',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'UpstreamUnavailableError';
  }
}
