import {
  applyCompleted,
  applyStepChanged,
  type InterventionCompletedEvent,
  type StepChangedEvent,
} from '../domain/intervention.js';
import type { AlertRecord, AnomalyRecord, InterventionRecord, News2Record } from '../domain/model.js';
import type { ChangeNotifier, ReadModelRepository, ReadModelTransaction } from '../application/ports.js';
import {
  EVENT_TYPES,
  type AlertAcknowledgedPayload,
  type AlertRaisedPayload,
  type AmbulanceCancelledPayload,
  type AmbulanceDispatchedPayload,
  type AnomalyDetectedPayload,
  type AppointmentBookedPayload,
  type AppointmentCancelledPayload,
  type AppointmentRescheduledPayload,
  type InboundCloudEvent,
  type News2ScorePayload,
} from './events.js';

export type InboundEvent = InboundCloudEvent;
export type ProjectionOutcome = 'applied' | 'duplicate' | 'ignored';

const HANDLED_TYPES: ReadonlySet<string> = new Set(Object.values(EVENT_TYPES));

/** Changes to push to subscribers once the transaction is committed (never before: no phantom notifications). */
interface PendingNotifications {
  alerts: AlertRecord[];
  interventions: Map<string, InterventionRecord>;
  anomalies: AnomalyRecord[];
}

export function toNews2Record(score: News2ScorePayload, computedAt: string): News2Record {
  return {
    total: score.total,
    risk: score.risk,
    spo2Scale: score.spo2Scale,
    components: score.components.map((c) => ({ parameter: c.parameter, value: c.value, points: c.points })),
    redParameter: score.redParameter ?? null,
    complete: score.complete,
    computedAt,
  };
}

/**
 * CQRS projections of the platform events into the dashboard read model.
 *
 * Idempotent Consumer: the `ce_id` is recorded in the same transaction as the projection writes, so a redelivered
 * event (same `ce_id`) is a no-op, and a failed projection leaves no mark (the retry applies it). On top of that,
 * every projection is itself idempotent on its business key (alertId, interventionId + sequence, appointmentId…),
 * which absorbs re-publications under a new `ce_id`.
 */
export class ReadModelProjector {
  constructor(
    private readonly repository: ReadModelRepository,
    private readonly notifier: ChangeNotifier,
    private readonly now: () => Date = () => new Date(),
  ) {}

  static handles(type: string): boolean {
    return HANDLED_TYPES.has(type);
  }

  async project(event: InboundEvent): Promise<ProjectionOutcome> {
    if (!ReadModelProjector.handles(event.type)) return 'ignored';

    const pending: PendingNotifications = { alerts: [], interventions: new Map(), anomalies: [] };
    const outcome = await this.repository.transaction(async (tx) => {
      if (!(await tx.markProcessed(event.id, event.type, this.now().toISOString()))) return 'duplicate' as const;
      await this.apply(tx, event, pending);
      return 'applied' as const;
    });

    for (const alert of pending.alerts) this.notifier.alertRaised(alert);
    for (const intervention of pending.interventions.values()) this.notifier.interventionUpdated(intervention);
    for (const anomaly of pending.anomalies) this.notifier.anomalyDetected(anomaly);
    return outcome;
  }

  private async apply(tx: ReadModelTransaction, event: InboundEvent, pending: PendingNotifications): Promise<void> {
    switch (event.type) {
      case EVENT_TYPES.alertRaised:
        return this.onAlertRaised(tx, event.data as AlertRaisedPayload, pending);
      case EVENT_TYPES.alertAcknowledged:
        return this.onAlertAcknowledged(tx, event.data as AlertAcknowledgedPayload);
      case EVENT_TYPES.anomalyDetected:
        return this.onAnomalyDetected(tx, event.data as AnomalyDetectedPayload, pending);
      case EVENT_TYPES.appointmentBooked:
        return this.onAppointmentBooked(tx, event.data as AppointmentBookedPayload, pending);
      case EVENT_TYPES.appointmentCancelled:
        return this.onAppointmentCancelled(tx, event.data as AppointmentCancelledPayload);
      case EVENT_TYPES.appointmentRescheduled:
        return this.onAppointmentRescheduled(tx, event.data as AppointmentRescheduledPayload);
      case EVENT_TYPES.ambulanceDispatched:
        return this.onAmbulanceDispatched(tx, event.data as AmbulanceDispatchedPayload, pending);
      case EVENT_TYPES.ambulanceCancelled:
        return this.onAmbulanceCancelled(tx, event.data as AmbulanceCancelledPayload);
      case EVENT_TYPES.interventionStepChanged:
        return this.onIntervention(tx, event.data as StepChangedEvent, applyStepChanged, pending);
      case EVENT_TYPES.interventionCompleted:
        return this.onIntervention(tx, event.data as InterventionCompletedEvent, applyCompleted, pending);
      default:
        return undefined;
    }
  }

  private async onAlertRaised(tx: ReadModelTransaction, data: AlertRaisedPayload, pending: PendingNotifications) {
    if (await tx.getAlert(data.alertId)) return; // re-publication of a known alert
    const alert: AlertRecord = {
      id: data.alertId,
      patientId: data.patientId,
      deviceId: data.deviceId,
      type: data.type,
      risk: data.risk,
      status: 'ACTIVE',
      message: data.message,
      news2: data.news2 ? toNews2Record(data.news2, data.raisedAt) : null,
      evidence: data.evidence.map((e) => ({ ...e })),
      raisedAt: data.raisedAt,
      acknowledgedAt: null,
      acknowledgedBy: null,
      acknowledgementNote: null,
    };
    await tx.saveAlert(alert);
    pending.alerts.push(alert);
  }

  private async onAlertAcknowledged(tx: ReadModelTransaction, data: AlertAcknowledgedPayload) {
    const alert = await tx.getAlert(data.alertId);
    if (!alert || alert.status !== 'ACTIVE') return;
    await tx.saveAlert({
      ...alert,
      status: 'ACKNOWLEDGED',
      acknowledgedAt: data.acknowledgedAt,
      acknowledgedBy: data.acknowledgedBy,
      acknowledgementNote: data.note ?? null,
    });
  }

  /** AI pre-alert (ruling R21): stored and pushed for display only — it never raises an alert or an intervention. */
  private async onAnomalyDetected(tx: ReadModelTransaction, data: AnomalyDetectedPayload, pending: PendingNotifications) {
    if (await tx.getAnomaly(data.anomalyId)) return; // re-publication of a known pre-alert
    const anomaly: AnomalyRecord = {
      id: data.anomalyId,
      patientId: data.patientId,
      deviceId: data.deviceId ?? null,
      detector: data.detector,
      score: data.score,
      severity: data.severity,
      vitalTypes: [...data.vitalTypes],
      windowStart: data.windowStart,
      windowEnd: data.windowEnd,
      explanation: data.explanation ?? null,
      detectedAt: data.detectedAt,
    };
    await tx.saveAnomaly(anomaly);
    pending.anomalies.push(anomaly);
  }

  private async onAppointmentBooked(
    tx: ReadModelTransaction,
    data: AppointmentBookedPayload,
    pending: PendingNotifications,
  ) {
    const existing = await tx.getAppointment(data.appointmentId);
    await tx.saveAppointment({
      id: data.appointmentId,
      patientId: data.patientId,
      practitionerId: data.practitionerId,
      start: data.start,
      end: data.end,
      status: existing?.status === 'CANCELLED' ? 'CANCELLED' : 'BOOKED',
      type: data.type,
      mode: data.mode,
      reason: data.reason ?? null,
      interventionId: data.interventionId ?? null,
    });
    if (data.interventionId) {
      await this.linkIntervention(tx, data.interventionId, { appointmentId: data.appointmentId }, pending);
    }
  }

  private async onAppointmentCancelled(tx: ReadModelTransaction, data: AppointmentCancelledPayload) {
    const existing = await tx.getAppointment(data.appointmentId);
    if (!existing) return; // booked event never seen (outside retention): nothing to show
    await tx.saveAppointment({ ...existing, status: 'CANCELLED', reason: existing.reason ?? data.reason ?? null });
  }

  /**
   * Ruling R20: the event carries the whole new placement, so the projection also creates an appointment whose
   * booking it never saw. Events of one patient arrive in order (partition key = patientId); a later move never
   * resurrects a cancelled appointment.
   */
  private async onAppointmentRescheduled(tx: ReadModelTransaction, data: AppointmentRescheduledPayload) {
    const existing = await tx.getAppointment(data.appointmentId);
    await tx.saveAppointment({
      id: data.appointmentId,
      patientId: data.patientId,
      practitionerId: data.practitionerId,
      start: data.start,
      end: data.end,
      status: existing?.status ?? 'BOOKED',
      type: data.type,
      mode: data.mode,
      reason: data.reason ?? existing?.reason ?? null,
      interventionId: data.interventionId ?? existing?.interventionId ?? null,
    });
  }

  private async onAmbulanceDispatched(
    tx: ReadModelTransaction,
    data: AmbulanceDispatchedPayload,
    pending: PendingNotifications,
  ) {
    const existing = await tx.getDispatch(data.dispatchId);
    await tx.saveDispatch({
      id: data.dispatchId,
      patientId: data.patientId,
      interventionId: data.interventionId,
      alertId: data.alertId,
      ambulanceId: data.ambulanceId,
      etaMinutes: data.etaMinutes,
      status: existing?.status ?? 'DISPATCHED',
      dispatchedAt: data.dispatchedAt,
      cancelledAt: existing?.cancelledAt ?? null,
      cancellationReason: existing?.cancellationReason ?? null,
    });
    await this.linkIntervention(tx, data.interventionId, { ambulanceDispatchId: data.dispatchId }, pending);
  }

  private async onAmbulanceCancelled(tx: ReadModelTransaction, data: AmbulanceCancelledPayload) {
    const existing = await tx.getDispatch(data.dispatchId);
    await tx.saveDispatch({
      id: data.dispatchId,
      patientId: data.patientId,
      interventionId: data.interventionId,
      alertId: existing?.alertId ?? null,
      ambulanceId: data.ambulanceId,
      etaMinutes: existing?.etaMinutes ?? null,
      status: 'CANCELLED',
      dispatchedAt: existing?.dispatchedAt ?? null,
      cancelledAt: data.cancelledAt,
      cancellationReason: data.reason,
    });
  }

  private async linkIntervention(
    tx: ReadModelTransaction,
    interventionId: string,
    link: Partial<Pick<InterventionRecord, 'appointmentId' | 'ambulanceDispatchId'>>,
    pending: PendingNotifications,
  ) {
    const intervention = pending.interventions.get(interventionId) ?? (await tx.getIntervention(interventionId));
    if (!intervention) return; // the step events will carry the identifier
    const next = { ...intervention };
    if (link.appointmentId && !next.appointmentId) next.appointmentId = link.appointmentId;
    if (link.ambulanceDispatchId && !next.ambulanceDispatchId) next.ambulanceDispatchId = link.ambulanceDispatchId;
    if (JSON.stringify(next) === JSON.stringify(intervention)) return;
    await tx.saveIntervention(next);
    pending.interventions.set(next.id, next);
  }

  private async onIntervention<E extends { interventionId: string }>(
    tx: ReadModelTransaction,
    data: E,
    apply: (current: InterventionRecord | null, event: E) => { intervention: InterventionRecord; changed: boolean },
    pending: PendingNotifications,
  ) {
    const current = await tx.getIntervention(data.interventionId);
    const { intervention, changed } = apply(current, data);
    if (!changed) return;
    await tx.saveIntervention(intervention);
    pending.interventions.set(intervention.id, intervention);
  }
}
