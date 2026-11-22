/**
 * Read-model view types of the clinical dashboard (pure domain, no framework).
 * Enumerated values are identical to the contracts (`contracts/jsonschema/common.schema.json`, GraphQL SDL).
 */

export const ROLES = ['patient', 'medecin', 'infirmier', 'admin', 'service'] as const;
export type RealmRole = (typeof ROLES)[number];

export type Sex = 'MALE' | 'FEMALE';
export type ClinicalService = 'CARDIOLOGY' | 'PNEUMOLOGY' | 'ENDOCRINOLOGY' | 'GERIATRICS' | 'EMERGENCY';
export type VitalType =
  | 'HEART_RATE'
  | 'RESPIRATORY_RATE'
  | 'SPO2'
  | 'SYSTOLIC_BP'
  | 'DIASTOLIC_BP'
  | 'TEMPERATURE'
  | 'BLOOD_GLUCOSE';
export type RiskLevel = 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';
export type Spo2Scale = 'SCALE_1' | 'SCALE_2';
export type News2Parameter =
  | 'RESPIRATORY_RATE'
  | 'SPO2'
  | 'SUPPLEMENTAL_OXYGEN'
  | 'SYSTOLIC_BP'
  | 'PULSE'
  | 'CONSCIOUSNESS'
  | 'TEMPERATURE';
export type AlertType =
  | 'TACHYCARDIA'
  | 'BRADYCARDIA'
  | 'HYPOXEMIA'
  | 'RESPIRATORY_DISTRESS'
  | 'FALL'
  | 'SUSPECTED_CARDIAC_EVENT'
  | 'NEWS2_THRESHOLD';
export type AlertStatus = 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
export type CoverageStatus = 'COVERED' | 'CLOSED' | 'UNKNOWN';
export type BillingStatus = 'ACCEPTED' | 'REJECTED' | 'TO_REGULARIZE';
export type CarePathway = 'PUBLIC' | 'PRIVATE' | 'REIMBURSEMENT';
export type ClosureReason =
  | 'INSUFFICIENT_CONTRIBUTIONS'
  | 'AFFILIATION_SUSPENDED'
  | 'STRUCK_OFF'
  | 'OTHER'
  | 'CARD_EXPIRED';
export type MedicineCategory = 'V' | 'E' | 'I' | 'NOT_REIMBURSABLE';
export type AppointmentStatus = 'BOOKED' | 'CANCELLED' | 'COMPLETED';
export type AppointmentType = 'ROUTINE' | 'EMERGENCY';
export type ConsultationMode = 'IN_PERSON' | 'TELECONSULTATION';
export const INTERVENTION_STEPS = [
  'TRIGGERED',
  'PATIENT_CONTEXT',
  'COVERAGE_CHECK',
  'ROUTING_DECISION',
  'AMBULANCE_DISPATCH',
  'EMERGENCY_APPOINTMENT',
  'AI_BRIEFING',
  'SHEET_PUBLISHED',
  'AWAITING_ACK',
  'ESCALATED',
  'CARE_SHEET_ISSUED',
  'COMPENSATING',
  'COMPLETED',
  'FALSE_ALARM',
] as const;
export type InterventionStep = (typeof INTERVENTION_STEPS)[number];
export type StepStatus = 'PENDING' | 'STARTED' | 'COMPLETED' | 'FAILED' | 'SKIPPED' | 'COMPENSATED';
export type InterventionStatus = 'IN_PROGRESS' | 'AWAITING_ACK' | 'ESCALATED' | 'COMPLETED' | 'FALSE_ALARM' | 'FAILED';
export type RoutingDecision = 'AMBULANCE' | 'EMERGENCY_APPOINTMENT';
export type BriefingSource = 'LLM' | 'RULES';

/** ISO 8601 UTC instant, e.g. `2026-11-17T10:20:42Z`. */
export type Instant = string;
/** ISO 8601 calendar date, e.g. `2026-11-17`. */
export type CalendarDate = string;

export interface ConditionRecord {
  icd10Code: string;
  label: string;
  apci: boolean;
  apciCode: number | null;
}

export interface DeviceRecord {
  id: string;
  model: string;
  firmwareVersion: string | null;
  capabilities: VitalType[];
}

export interface ApciDecisionRecord {
  decisionNumber: string;
  apciCode: number;
  label: string;
  icd10Code: string;
  startDate: CalendarDate;
  durationMonths: number;
}

/** Reference coverage data copied from the CNAM seed (the FHIR `$check` answer does not carry them). */
export interface CoverageReference {
  pathway: CarePathway | null;
  activeApci: ApciDecisionRecord[];
}

/** Patient directory entry of the read model (seeded; profile copy used for search and as a fallback). */
export interface PatientRecord {
  id: string;
  cnamIdentifier: string;
  givenName: string;
  familyName: string;
  birthDate: CalendarDate;
  sex: Sex;
  service: ClinicalService;
  spo2Scale: Spo2Scale;
  attendingPractitionerId: string | null;
  conditions: ConditionRecord[];
  devices: DeviceRecord[];
  coverageReference: CoverageReference;
}

/** Profile as served by the patient portal (source of truth for identity data). */
export interface PatientProfile {
  id: string;
  cnamIdentifier: string;
  givenName: string;
  familyName: string;
  birthDate: CalendarDate;
  sex: Sex;
  service: ClinicalService;
}

export interface StaffMember {
  id: string;
  username: string | null;
  displayName: string;
}

export interface VitalReading {
  type: VitalType;
  loincCode: string;
  value: number;
  unit: string;
  effectiveAt: Instant;
}

export interface VitalObservationRecord extends VitalReading {
  deviceId: string | null;
  news2Points: number | null;
}

export interface News2ComponentRecord {
  parameter: News2Parameter;
  value: number;
  points: number;
}

export interface News2Record {
  total: number;
  risk: RiskLevel;
  spo2Scale: Spo2Scale;
  components: News2ComponentRecord[];
  redParameter: News2Parameter | null;
  complete: boolean;
  computedAt: Instant;
}

/** Current vitals of a patient, from the telemetry service (`GetVitalsWindow`). */
export interface VitalsSnapshot {
  patientId: string;
  observations: VitalObservationRecord[];
  news2: News2Record | null;
}

export interface AlertRecord {
  id: string;
  patientId: string;
  deviceId: string;
  type: AlertType;
  risk: RiskLevel;
  status: AlertStatus;
  message: string;
  news2: News2Record | null;
  evidence: VitalReading[];
  raisedAt: Instant;
  acknowledgedAt: Instant | null;
  acknowledgedBy: string | null;
  acknowledgementNote: string | null;
}

export interface SheetFindingRecord {
  statement: string;
  sourceRef: string;
}

export interface SheetRecord {
  summary: string;
  source: BriefingSource;
  model: string | null;
  findings: SheetFindingRecord[];
  recommendations: string[];
  allergies: string[];
  currentTreatments: string[];
  generatedAt: Instant;
  publishedAt: Instant;
}

export interface StepStateRecord {
  step: InterventionStep;
  status: StepStatus;
  startedAt: Instant | null;
  completedAt: Instant | null;
  detail: string | null;
  /** Sequence of the first event that reported the step (execution order). */
  firstSequence: number;
  /** Sequence of the last event applied to the step (out-of-order protection). */
  lastSequence: number;
}

export interface InterventionRecord {
  id: string;
  alertId: string;
  patientId: string;
  status: InterventionStatus;
  currentStep: InterventionStep;
  steps: StepStateRecord[];
  /** Highest `sequence` applied from `intervention.step.changed` events. */
  lastSequence: number;
  /** True once `intervention.completed` was projected: later step events no longer change the status. */
  closed: boolean;
  routingDecision: RoutingDecision | null;
  coverageStatus: CoverageStatus | null;
  billingStatus: BillingStatus | null;
  ambulanceDispatchId: string | null;
  appointmentId: string | null;
  careSheetNumber: string | null;
  sheet: SheetRecord | null;
  escalated: boolean;
  acknowledgedBy: string | null;
  acknowledgedAt: Instant | null;
  acknowledgementNote: string | null;
  falseAlarmReason: string | null;
  startedAt: Instant;
  completedAt: Instant | null;
}

export interface AppointmentRecord {
  id: string;
  patientId: string;
  practitionerId: string | null;
  start: Instant;
  end: Instant;
  status: AppointmentStatus;
  type: AppointmentType;
  mode: ConsultationMode | null;
  reason: string | null;
  interventionId: string | null;
}

export interface AppointmentView {
  id: string;
  start: Instant;
  end: Instant;
  status: AppointmentStatus;
  type: AppointmentType;
  mode: ConsultationMode;
  reason: string | null;
  practitioner: string | null;
}

export interface DispatchRecord {
  id: string;
  patientId: string;
  interventionId: string;
  alertId: string | null;
  ambulanceId: string;
  etaMinutes: number | null;
  status: 'DISPATCHED' | 'CANCELLED';
  dispatchedAt: Instant | null;
  cancelledAt: Instant | null;
  cancellationReason: string | null;
}

export interface AnomalyRecord {
  id: string;
  patientId: string;
  deviceId: string | null;
  detector: string;
  score: number;
  severity: 'INFO' | 'WATCH';
  vitalTypes: VitalType[];
  windowStart: Instant;
  windowEnd: Instant;
  explanation: string | null;
  detectedAt: Instant;
}

export interface MedicationLineView {
  codePct: string;
  brandName: string;
  dci: string;
  atcCode: string | null;
  category: MedicineCategory;
  dosage: string;
  prescribedAt: Instant;
  prescriber: string | null;
}

/** Result of the CNAM coverage check through the mediation hub (FHIR `CoverageEligibilityResponse`). */
export interface CoverageCheck {
  status: CoverageStatus;
  closureReason: ClosureReason | null;
  fiscalYear: number | null;
  ceiling: { ceilingMillimes: number; consumedMillimes: number; remainingMillimes: number } | null;
  checkedAt: Instant;
}

export interface CoverageView extends CoverageCheck {
  pathway: CarePathway | null;
  activeApci: ApciDecisionRecord[];
}

export interface DeviceView extends DeviceRecord {
  lastSeenAt: Instant | null;
  online: boolean;
}

/** Certified care sheet (CNAM history, FHIR `ExplanationOfBenefit`), amounts in millimes. */
export interface CareSheetRecord {
  number: string | null;
  careDate: CalendarDate;
  totalMillimes: bigint;
  cnamShareMillimes: bigint;
}

export interface VitalsUpdateEvent {
  patientId: string;
  observations: VitalObservationRecord[];
  news2: News2Record | null;
}

export interface PatientEdgeView {
  cursor: string;
  node: PatientRecord;
}

export interface PatientConnectionView {
  edges: PatientEdgeView[];
  pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null };
  totalCount: number;
}
