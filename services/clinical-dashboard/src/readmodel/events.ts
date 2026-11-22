/**
 * Consumed CloudEvents types and payloads (AsyncAPI `nabd-events.v1.yaml`, JSON Schemas in `contracts/jsonschema`).
 * Payloads are validated against their JSON Schema before they reach the projections.
 */
import type {
  AlertType,
  AppointmentType,
  ConsultationMode,
  Instant,
  News2Parameter,
  RiskLevel,
  Spo2Scale,
  VitalReading,
  VitalType,
} from '../domain/model.js';

export const EVENT_TYPES = {
  alertRaised: 'tn.nabd.telemetry.alert.raised.v1',
  alertAcknowledged: 'tn.nabd.telemetry.alert.acknowledged.v1',
  anomalyDetected: 'tn.nabd.ai.anomaly.detected.v1',
  appointmentBooked: 'tn.nabd.portal.appointment.booked.v1',
  appointmentCancelled: 'tn.nabd.portal.appointment.cancelled.v1',
  appointmentRescheduled: 'tn.nabd.portal.appointment.rescheduled.v1',
  ambulanceDispatched: 'tn.nabd.portal.ambulance.dispatched.v1',
  ambulanceCancelled: 'tn.nabd.portal.ambulance.cancelled.v1',
  interventionStepChanged: 'tn.nabd.care.intervention.step.changed.v1',
  interventionCompleted: 'tn.nabd.care.intervention.completed.v1',
} as const;

/** JSON Schema file (in `contracts/jsonschema/`) of each consumed and produced event type. */
export const SCHEMA_FILES: Readonly<Record<string, string>> = {
  [EVENT_TYPES.alertRaised]: 'telemetry.alert.raised.v1.schema.json',
  [EVENT_TYPES.alertAcknowledged]: 'telemetry.alert.acknowledged.v1.schema.json',
  [EVENT_TYPES.anomalyDetected]: 'ai.anomaly.detected.v1.schema.json',
  [EVENT_TYPES.appointmentBooked]: 'portal.appointment.booked.v1.schema.json',
  [EVENT_TYPES.appointmentCancelled]: 'portal.appointment.cancelled.v1.schema.json',
  [EVENT_TYPES.appointmentRescheduled]: 'portal.appointment.rescheduled.v1.schema.json',
  [EVENT_TYPES.ambulanceDispatched]: 'portal.ambulance.dispatched.v1.schema.json',
  [EVENT_TYPES.ambulanceCancelled]: 'portal.ambulance.cancelled.v1.schema.json',
  [EVENT_TYPES.interventionStepChanged]: 'care.intervention.step.changed.v1.schema.json',
  [EVENT_TYPES.interventionCompleted]: 'care.intervention.completed.v1.schema.json',
  'tn.nabd.care.intervention.acknowledge.v1': 'care.intervention.acknowledge.v1.schema.json',
  'tn.nabd.care.intervention.false-alarm.v1': 'care.intervention.false-alarm.v1.schema.json',
};

/** Topics consumed by the dashboard (consumer group `clinical-dashboard`). */
export const CONSUMED_TOPICS = [
  'nabd.telemetry.alerts.v1',
  'nabd.ai.anomalies.v1',
  'nabd.portal.appointments.v1',
  'nabd.portal.dispatches.v1',
  'nabd.care.interventions.v1',
] as const;

export const COMMANDS_TOPIC = 'nabd.care.commands.v1';
export const CONSUMER_GROUP = 'clinical-dashboard';

/** An inbound CloudEvent after binary-mode decoding (attributes from `ce_*` headers, JSON data). */
export interface InboundCloudEvent {
  id: string;
  type: string;
  source: string;
  subject?: string | undefined;
  time: string;
  correlationId?: string | undefined;
  traceparent?: string | undefined;
  data: unknown;
}

export interface News2ScorePayload {
  total: number;
  risk: RiskLevel;
  spo2Scale: Spo2Scale;
  components: Array<{ parameter: News2Parameter; value: number; points: number }>;
  redParameter?: News2Parameter | null;
  complete: boolean;
}

export interface AlertRaisedPayload {
  alertId: string;
  patientId: string;
  deviceId: string;
  type: AlertType;
  risk: RiskLevel;
  message: string;
  news2?: News2ScorePayload;
  evidence: VitalReading[];
  fall?: { impactG: number; immobilitySeconds: number };
  raisedAt: Instant;
}

export interface AlertAcknowledgedPayload {
  alertId: string;
  patientId: string;
  acknowledgedBy: string;
  note?: string;
  acknowledgedAt: Instant;
}

export interface AnomalyDetectedPayload {
  anomalyId: string;
  patientId: string;
  deviceId?: string;
  detector: string;
  score: number;
  severity: 'INFO' | 'WATCH';
  vitalTypes: VitalType[];
  windowStart: Instant;
  windowEnd: Instant;
  explanation?: string;
  decisional: false;
  detectedAt: Instant;
}

export interface AppointmentBookedPayload {
  appointmentId: string;
  patientId: string;
  practitionerId: string;
  slotId: string;
  start: Instant;
  end: Instant;
  type: AppointmentType;
  mode: ConsultationMode;
  reason?: string;
  alertId?: string | null;
  interventionId?: string | null;
  bookedAt: Instant;
}

export interface AppointmentCancelledPayload {
  appointmentId: string;
  patientId: string;
  practitionerId: string;
  slotId: string;
  type: AppointmentType;
  reason?: string;
  cancelledBy?: string;
  interventionId?: string | null;
  cancelledAt: Instant;
}

/** `tn.nabd.portal.appointment.rescheduled.v1` (ruling R20): the appointment moved to another slot. */
export interface AppointmentRescheduledPayload {
  appointmentId: string;
  patientId: string;
  practitionerId: string;
  slotId: string;
  start: Instant;
  end: Instant;
  previousPractitionerId: string;
  previousSlotId: string;
  previousStart: Instant;
  previousEnd: Instant;
  type: AppointmentType;
  mode: ConsultationMode;
  reason?: string;
  rescheduledBy?: string;
  interventionId?: string | null;
  rescheduledAt: Instant;
}

export interface AmbulanceDispatchedPayload {
  dispatchId: string;
  patientId: string;
  alertId: string;
  interventionId: string;
  ambulanceId: string;
  priority: 'P1' | 'P2';
  pickupAddress: { line: string; city: string; postalCode?: string; governorate?: string };
  destination?: string;
  etaMinutes: number;
  dispatchedAt: Instant;
}

export interface AmbulanceCancelledPayload {
  dispatchId: string;
  patientId: string;
  interventionId: string;
  ambulanceId: string;
  reason: string;
  cancelledAt: Instant;
}
