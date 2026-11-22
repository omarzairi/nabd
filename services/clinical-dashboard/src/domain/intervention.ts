import type {
  BillingStatus,
  BriefingSource,
  CoverageStatus,
  Instant,
  InterventionRecord,
  InterventionStatus,
  InterventionStep,
  RoutingDecision,
  SheetFindingRecord,
  StepStateRecord,
  StepStatus,
} from './model.js';

/**
 * Projection of the emergency-care process (saga `EmergencyCareWorkflow`) into the dashboard read model.
 * Pure functions: each returns the next state and whether it changed, so the caller (event-driven projection)
 * persists and notifies subscribers only on a real change — replays and out-of-order events are absorbed here.
 */

/** Payload of `tn.nabd.care.intervention.step.changed.v1`. */
export interface StepChangedEvent {
  interventionId: string;
  alertId: string;
  patientId: string;
  step: InterventionStep;
  stepStatus: StepStatus;
  previousStep?: InterventionStep;
  status: InterventionStatus;
  detail?: string;
  attributes?: Record<string, string | number | boolean>;
  sequence: number;
  occurredAt: Instant;
}

/** Payload of `tn.nabd.care.intervention.completed.v1`. */
export interface InterventionCompletedEvent {
  interventionId: string;
  alertId: string;
  patientId: string;
  outcome: 'COMPLETED' | 'FALSE_ALARM' | 'FAILED';
  routingDecision?: RoutingDecision | undefined;
  coverageStatus?: CoverageStatus | undefined;
  billingStatus?: BillingStatus | undefined;
  careSheetNumber?: string | undefined;
  ambulanceDispatchId?: string | undefined;
  appointmentId?: string | undefined;
  acknowledgedBy?: string | undefined;
  escalated: boolean;
  compensations?: Array<'AMBULANCE_CANCELLED' | 'APPOINTMENT_RELEASED'>;
  startedAt: Instant;
  completedAt: Instant;
  durationMs: number;
}

/** Sheet published by the orchestrator through `Mutation.publishInterventionSheet`. */
export interface SheetPublication {
  interventionId: string;
  alertId: string;
  patientId: string;
  routingDecision: RoutingDecision;
  coverageStatus: CoverageStatus;
  ambulanceDispatchId: string | null;
  appointmentId: string | null;
  sheet: {
    summary: string;
    source: BriefingSource;
    model: string | null;
    findings: SheetFindingRecord[];
    recommendations: string[];
    allergies: string[];
    currentTreatments: string[];
    generatedAt: Instant;
  };
}

export interface ProjectionResult {
  intervention: InterventionRecord;
  changed: boolean;
}

const CLOSED_STATUSES: ReadonlySet<InterventionStatus> = new Set(['COMPLETED', 'FALSE_ALARM', 'FAILED']);
const TERMINAL_STEP_STATUSES: ReadonlySet<StepStatus> = new Set(['COMPLETED', 'FAILED', 'SKIPPED', 'COMPENSATED']);
const ROUTING_DECISIONS: ReadonlySet<string> = new Set(['AMBULANCE', 'EMERGENCY_APPOINTMENT']);
const COVERAGE_STATUSES: ReadonlySet<string> = new Set(['COVERED', 'CLOSED', 'UNKNOWN']);
const BILLING_STATUSES: ReadonlySet<string> = new Set(['ACCEPTED', 'REJECTED', 'TO_REGULARIZE']);

/** An intervention is closed once completed, declared a false alarm, or definitively failed. */
export function isClosed(intervention: InterventionRecord): boolean {
  return intervention.closed || CLOSED_STATUSES.has(intervention.status);
}

function emptyIntervention(id: string, alertId: string, patientId: string, startedAt: Instant): InterventionRecord {
  return {
    id,
    alertId,
    patientId,
    status: 'IN_PROGRESS',
    currentStep: 'TRIGGERED',
    steps: [],
    lastSequence: 0,
    closed: false,
    routingDecision: null,
    coverageStatus: null,
    billingStatus: null,
    ambulanceDispatchId: null,
    appointmentId: null,
    careSheetNumber: null,
    sheet: null,
    escalated: false,
    acknowledgedBy: null,
    acknowledgedAt: null,
    acknowledgementNote: null,
    falseAlarmReason: null,
    startedAt,
    completedAt: null,
  };
}

function earliest(a: Instant, b: Instant): Instant {
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function result(before: InterventionRecord | null, after: InterventionRecord): ProjectionResult {
  return { intervention: after, changed: before === null || JSON.stringify(before) !== JSON.stringify(after) };
}

function stringAttribute(attributes: StepChangedEvent['attributes'], key: string): string | undefined {
  const value = attributes?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function applyStepState(steps: StepStateRecord[], event: StepChangedEvent): StepStateRecord[] {
  const terminal = TERMINAL_STEP_STATUSES.has(event.stepStatus);
  const existing = steps.find((s) => s.step === event.step);
  let next: StepStateRecord;
  if (!existing) {
    next = {
      step: event.step,
      status: event.stepStatus,
      startedAt: event.stepStatus === 'PENDING' ? null : event.occurredAt,
      completedAt: terminal ? event.occurredAt : null,
      detail: event.detail ?? null,
      firstSequence: event.sequence,
      lastSequence: event.sequence,
    };
  } else if (event.sequence > existing.lastSequence) {
    next = {
      ...existing,
      status: event.stepStatus,
      startedAt: existing.startedAt ?? (event.stepStatus === 'PENDING' ? null : event.occurredAt),
      completedAt: terminal ? event.occurredAt : existing.completedAt,
      detail: event.detail ?? existing.detail,
      lastSequence: event.sequence,
    };
  } else {
    // Older (or replayed) report of a step already known: only fill gaps, never overwrite newer state.
    next = {
      ...existing,
      startedAt: existing.startedAt ?? (event.stepStatus === 'PENDING' ? null : event.occurredAt),
      firstSequence: Math.min(existing.firstSequence, event.sequence),
    };
  }
  return [...steps.filter((s) => s.step !== event.step), next].sort((a, b) => a.firstSequence - b.firstSequence);
}

/** Applies `intervention.step.changed` — Event-Carried State Transfer into the read model. */
export function applyStepChanged(current: InterventionRecord | null, event: StepChangedEvent): ProjectionResult {
  const base = current ?? emptyIntervention(event.interventionId, event.alertId, event.patientId, event.occurredAt);
  const next: InterventionRecord = {
    ...base,
    steps: applyStepState(base.steps, event),
    startedAt: earliest(base.startedAt, event.occurredAt),
  };

  if (event.sequence > base.lastSequence) {
    next.lastSequence = event.sequence;
    if (!base.closed) {
      next.currentStep = event.step;
      next.status = event.status;
    }
  }

  const attributes = event.attributes;
  const routing = stringAttribute(attributes, 'routingDecision');
  if (routing && ROUTING_DECISIONS.has(routing)) next.routingDecision = routing as RoutingDecision;
  const coverage = stringAttribute(attributes, 'coverageStatus');
  if (coverage && COVERAGE_STATUSES.has(coverage)) next.coverageStatus = coverage as CoverageStatus;
  const billing = stringAttribute(attributes, 'billingStatus');
  if (billing && BILLING_STATUSES.has(billing)) next.billingStatus = billing as BillingStatus;
  next.ambulanceDispatchId = stringAttribute(attributes, 'dispatchId') ?? next.ambulanceDispatchId;
  next.appointmentId = stringAttribute(attributes, 'appointmentId') ?? next.appointmentId;
  next.careSheetNumber = stringAttribute(attributes, 'careSheetNumber') ?? next.careSheetNumber;
  if (event.step === 'ESCALATED' || event.status === 'ESCALATED') next.escalated = true;

  return result(current, next);
}

/** Applies `intervention.completed`: the process is closed (success, false alarm or failure). */
export function applyCompleted(current: InterventionRecord | null, event: InterventionCompletedEvent): ProjectionResult {
  const base = current ?? emptyIntervention(event.interventionId, event.alertId, event.patientId, event.startedAt);
  const next: InterventionRecord = {
    ...base,
    status: event.outcome,
    currentStep: event.outcome === 'FAILED' ? base.currentStep : event.outcome,
    closed: true,
    routingDecision: event.routingDecision ?? base.routingDecision,
    coverageStatus: event.coverageStatus ?? base.coverageStatus,
    billingStatus: event.billingStatus ?? base.billingStatus,
    careSheetNumber: event.careSheetNumber ?? base.careSheetNumber,
    ambulanceDispatchId: event.ambulanceDispatchId ?? base.ambulanceDispatchId,
    appointmentId: event.appointmentId ?? base.appointmentId,
    acknowledgedBy: event.acknowledgedBy ?? base.acknowledgedBy,
    escalated: base.escalated || event.escalated,
    startedAt: earliest(base.startedAt, event.startedAt),
    completedAt: event.completedAt,
  };
  return result(current, next);
}

/** Stores (or replaces — idempotent on interventionId) the sheet published by the orchestrator. */
export function applySheetPublished(
  current: InterventionRecord | null,
  publication: SheetPublication,
  publishedAt: Instant,
): ProjectionResult {
  const base =
    current ?? {
      ...emptyIntervention(publication.interventionId, publication.alertId, publication.patientId, publishedAt),
      currentStep: 'SHEET_PUBLISHED' as const,
    };
  const next: InterventionRecord = {
    ...base,
    routingDecision: publication.routingDecision,
    coverageStatus: publication.coverageStatus,
    ambulanceDispatchId: publication.ambulanceDispatchId ?? base.ambulanceDispatchId,
    appointmentId: publication.appointmentId ?? base.appointmentId,
    sheet: { ...publication.sheet, publishedAt },
  };
  return result(current, next);
}

/** Local trace of a physician's acknowledgement (the orchestrator confirms it through step events). */
export function recordAcknowledgement(
  current: InterventionRecord,
  acknowledgement: { by: string; note: string | null; at: Instant },
): InterventionRecord {
  return {
    ...current,
    acknowledgedBy: acknowledgement.by,
    acknowledgedAt: acknowledgement.at,
    acknowledgementNote: acknowledgement.note,
  };
}

/** Local trace of a false-alarm declaration (compensations are run by the orchestrator). */
export function recordFalseAlarm(current: InterventionRecord, reason: string): InterventionRecord {
  return { ...current, falseAlarmReason: reason };
}
