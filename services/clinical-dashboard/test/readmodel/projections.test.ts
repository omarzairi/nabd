import { beforeEach, describe, expect, it } from 'vitest';
import type { AlertRecord, AnomalyRecord, InterventionRecord } from '../../src/domain/model.js';
import type { ChangeNotifier } from '../../src/application/ports.js';
import { InMemoryReadModelRepository } from '../../src/readmodel/memory-repository.js';
import { ReadModelProjector, type InboundEvent } from '../../src/readmodel/projections.js';

const AHMED = '0190a000-0000-7000-8000-000000000001';
const ALERT = '0190a000-0000-7000-8005-000000000001';

class RecordingNotifier implements ChangeNotifier {
  readonly alerts: AlertRecord[] = [];
  readonly interventions: InterventionRecord[] = [];
  readonly anomalies: AnomalyRecord[] = [];
  alertRaised(alert: AlertRecord): void {
    this.alerts.push(alert);
  }
  interventionUpdated(intervention: InterventionRecord): void {
    this.interventions.push(intervention);
  }
  anomalyDetected(anomaly: AnomalyRecord): void {
    this.anomalies.push(anomaly);
  }
}

function anomalyDetected(ceId: string): InboundEvent {
  return {
    id: ceId,
    type: 'tn.nabd.ai.anomaly.detected.v1',
    source: '/nabd/ai-copilot',
    subject: AHMED,
    time: '2026-11-17T10:18:05Z',
    correlationId: '0190a000-0000-7000-8007-000000000003',
    data: {
      anomalyId: '0190a000-0000-7000-8007-000000000003',
      patientId: AHMED,
      deviceId: 'NBD-DEV-0001',
      detector: 'half-space-trees/1',
      score: 0.87,
      severity: 'WATCH',
      vitalTypes: ['HEART_RATE'],
      windowStart: '2026-11-17T10:13:00Z',
      windowEnd: '2026-11-17T10:18:00Z',
      explanation: 'Fréquence cardiaque inhabituellement élevée au repos.',
      decisional: false,
      detectedAt: '2026-11-17T10:18:05Z',
    },
  };
}

function stepChanged(ceId: string, sequence: number, step = 'AMBULANCE_DISPATCH'): InboundEvent {
  return {
    id: ceId,
    type: 'tn.nabd.care.intervention.step.changed.v1',
    source: '/nabd/care-orchestrator',
    subject: AHMED,
    time: '2026-11-17T10:20:43Z',
    correlationId: ALERT,
    data: {
      interventionId: ALERT,
      alertId: ALERT,
      patientId: AHMED,
      step,
      stepStatus: 'COMPLETED',
      previousStep: 'ROUTING_DECISION',
      status: 'IN_PROGRESS',
      detail: 'Ambulance AMB-01 dépêchée, arrivée estimée 8 min',
      attributes: { routingDecision: 'AMBULANCE', dispatchId: '0190a000-0000-7000-8006-000000000001' },
      sequence,
      occurredAt: '2026-11-17T10:20:43Z',
    },
  };
}

const alertRaised: InboundEvent = {
  id: '0190a000-0000-7000-8009-000000000001',
  type: 'tn.nabd.telemetry.alert.raised.v1',
  source: '/nabd/telemetry',
  subject: AHMED,
  time: '2026-11-17T10:20:30Z',
  correlationId: ALERT,
  data: {
    alertId: ALERT,
    patientId: AHMED,
    deviceId: 'NBD-DEV-0001',
    type: 'SUSPECTED_CARDIAC_EVENT',
    risk: 'HIGH',
    message: 'Suspicion d’événement cardiaque — NEWS2 = 9 (risque élevé)',
    news2: {
      total: 9,
      risk: 'HIGH',
      spo2Scale: 'SCALE_1',
      components: [{ parameter: 'PULSE', value: 132, points: 3 }],
      redParameter: 'PULSE',
      complete: true,
    },
    evidence: [{ type: 'HEART_RATE', loincCode: '8867-4', value: 132, unit: '/min', effectiveAt: '2026-11-17T10:20:28Z' }],
    raisedAt: '2026-11-17T10:20:30Z',
  },
};

describe('ReadModelProjector — Idempotent Consumer on ce_id', () => {
  let repository: InMemoryReadModelRepository;
  let notifier: RecordingNotifier;
  let projector: ReadModelProjector;

  beforeEach(() => {
    repository = new InMemoryReadModelRepository();
    notifier = new RecordingNotifier();
    projector = new ReadModelProjector(repository, notifier);
  });

  it('projects an intervention step and notifies the subscribers once', async () => {
    expect(await projector.project(stepChanged('0190a000-0000-7000-8009-000000000008', 8))).toBe('applied');

    const [stored] = await repository.getInterventions([ALERT]);
    expect(stored?.currentStep).toBe('AMBULANCE_DISPATCH');
    expect(stored?.ambulanceDispatchId).toBe('0190a000-0000-7000-8006-000000000001');
    expect(notifier.interventions).toHaveLength(1);
  });

  it('ignores a replayed ce_id: same read model, no second notification', async () => {
    const event = stepChanged('0190a000-0000-7000-8009-000000000008', 8);
    await projector.project(event);
    const [before] = await repository.getInterventions([ALERT]);

    expect(await projector.project(event)).toBe('duplicate');
    expect(await projector.project(structuredClone(event))).toBe('duplicate');

    const [after] = await repository.getInterventions([ALERT]);
    expect(after).toEqual(before);
    expect(notifier.interventions).toHaveLength(1);
  });

  it('does not notify when a re-published event (new ce_id, same step) changes nothing', async () => {
    await projector.project(stepChanged('0190a000-0000-7000-8009-000000000008', 8));
    expect(await projector.project(stepChanged('0190a000-0000-7000-8009-0000000000f8', 8))).toBe('applied');
    expect(notifier.interventions).toHaveLength(1);

    await projector.project(stepChanged('0190a000-0000-7000-8009-0000000000f9', 9, 'AI_BRIEFING'));
    expect(notifier.interventions).toHaveLength(2);
    expect(notifier.interventions[1]?.currentStep).toBe('AI_BRIEFING');
  });

  it('stores an alert once and pushes alertRaised once on redelivery', async () => {
    await projector.project(alertRaised);
    await projector.project(alertRaised);

    const [alert] = await repository.getAlerts([ALERT]);
    expect(alert).toMatchObject({ status: 'ACTIVE', risk: 'HIGH', type: 'SUSPECTED_CARDIAC_EVENT' });
    expect(alert?.news2?.computedAt).toBe('2026-11-17T10:20:30Z');
    expect(notifier.alerts).toHaveLength(1);
  });

  it('stores an AI pre-alert and pushes anomalyDetected once, even when re-published under a new ce_id (R21)', async () => {
    expect(await projector.project(anomalyDetected('0190a000-0000-7000-8009-000000000a01'))).toBe('applied');
    expect(await projector.project(anomalyDetected('0190a000-0000-7000-8009-000000000a01'))).toBe('duplicate');
    expect(await projector.project(anomalyDetected('0190a000-0000-7000-8009-000000000a02'))).toBe('applied');

    const [stored] = await repository.listAnomaliesForPatients([AHMED], { first: 10 });
    expect(stored).toEqual([
      {
        id: '0190a000-0000-7000-8007-000000000003',
        patientId: AHMED,
        deviceId: 'NBD-DEV-0001',
        detector: 'half-space-trees/1',
        score: 0.87,
        severity: 'WATCH',
        vitalTypes: ['HEART_RATE'],
        windowStart: '2026-11-17T10:13:00Z',
        windowEnd: '2026-11-17T10:18:00Z',
        explanation: 'Fréquence cardiaque inhabituellement élevée au repos.',
        detectedAt: '2026-11-17T10:18:05Z',
      },
    ]);
    expect(notifier.anomalies.map((a) => a.id)).toEqual(['0190a000-0000-7000-8007-000000000003']);
    // Never decisional: a pre-alert creates no alert and no intervention.
    expect(notifier.alerts).toHaveLength(0);
    expect(notifier.interventions).toHaveLength(0);
  });

  it('acknowledges a known alert', async () => {
    await projector.project(alertRaised);
    await projector.project({
      ...alertRaised,
      id: '0190a000-0000-7000-8009-000000000002',
      type: 'tn.nabd.telemetry.alert.acknowledged.v1',
      data: {
        alertId: ALERT,
        patientId: AHMED,
        acknowledgedBy: 'dr.belhadj',
        note: 'Patient pris en charge.',
        acknowledgedAt: '2026-11-17T10:22:05Z',
      },
    });

    const [alert] = await repository.getAlerts([ALERT]);
    expect(alert).toMatchObject({ status: 'ACKNOWLEDGED', acknowledgedBy: 'dr.belhadj', acknowledgedAt: '2026-11-17T10:22:05Z' });
  });

  it('rolls back the processed mark when the projection fails, so a retry can apply it', async () => {
    const event = stepChanged('0190a000-0000-7000-8009-000000000008', 8);
    repository.failNextWrite(new Error('disk full'));

    await expect(projector.project(event)).rejects.toThrow('disk full');
    expect(await repository.getInterventions([ALERT])).toEqual([null]);

    expect(await projector.project(event)).toBe('applied');
    expect(notifier.interventions).toHaveLength(1);
  });

  it('ignores event types it does not know (tolerant reader)', async () => {
    expect(await projector.project({ ...alertRaised, id: '0190a000-0000-7000-8009-0000000000aa', type: 'tn.nabd.other.v1' })).toBe(
      'ignored',
    );
  });

  it('links the emergency appointment and the ambulance to their intervention', async () => {
    await projector.project(stepChanged('0190a000-0000-7000-8009-000000000008', 8, 'ROUTING_DECISION'));
    await projector.project({
      id: '0190a000-0000-7000-8009-000000000004',
      type: 'tn.nabd.portal.appointment.booked.v1',
      source: '/nabd/patient-portal',
      subject: AHMED,
      time: '2026-11-17T10:21:07Z',
      correlationId: ALERT,
      data: {
        appointmentId: '0190a000-0000-7000-8003-000000000004',
        patientId: AHMED,
        practitionerId: '0190a000-0000-7000-8001-000000000001',
        slotId: '0190a000-0000-7000-8002-000000000009',
        start: '2026-11-17T10:30:00Z',
        end: '2026-11-17T10:45:00Z',
        type: 'EMERGENCY',
        mode: 'TELECONSULTATION',
        alertId: ALERT,
        interventionId: ALERT,
        bookedAt: '2026-11-17T10:21:07Z',
      },
    });

    const [intervention] = await repository.getInterventions([ALERT]);
    expect(intervention?.appointmentId).toBe('0190a000-0000-7000-8003-000000000004');
    const appointments = await repository.listAppointmentsForPatient(AHMED);
    expect(appointments).toHaveLength(1);
    expect(appointments[0]).toMatchObject({ status: 'BOOKED', type: 'EMERGENCY' });
  });

  describe('appointment.rescheduled (ruling R20)', () => {
    const APPOINTMENT = '0190a000-0000-7000-8003-000000000001';
    const booked: InboundEvent = {
      id: '0190a000-0000-7000-8009-0000000000b1',
      type: 'tn.nabd.portal.appointment.booked.v1',
      source: '/nabd/patient-portal',
      subject: AHMED,
      time: '2026-11-17T09:00:00Z',
      data: {
        appointmentId: APPOINTMENT,
        patientId: AHMED,
        practitionerId: '0190a000-0000-7000-8001-000000000001',
        slotId: '0190a000-0000-7000-8002-000000000001',
        start: '2026-11-18T08:00:00Z',
        end: '2026-11-18T08:30:00Z',
        type: 'ROUTINE',
        mode: 'IN_PERSON',
        reason: 'Consultation de suivi',
        bookedAt: '2026-11-17T09:00:00Z',
      },
    };
    const rescheduled = (ceId: string): InboundEvent => ({
      id: ceId,
      type: 'tn.nabd.portal.appointment.rescheduled.v1',
      source: '/nabd/patient-portal',
      subject: AHMED,
      time: '2026-11-17T09:12:00Z',
      data: {
        appointmentId: APPOINTMENT,
        patientId: AHMED,
        practitionerId: '0190a000-0000-7000-8001-000000000002',
        slotId: '0190a000-0000-7000-8002-000000000006',
        start: '2026-11-19T09:30:00Z',
        end: '2026-11-19T10:00:00Z',
        previousPractitionerId: '0190a000-0000-7000-8001-000000000001',
        previousSlotId: '0190a000-0000-7000-8002-000000000001',
        previousStart: '2026-11-18T08:00:00Z',
        previousEnd: '2026-11-18T08:30:00Z',
        type: 'ROUTINE',
        mode: 'TELECONSULTATION',
        reason: 'Contrôle à distance',
        rescheduledBy: 'patient',
        rescheduledAt: '2026-11-17T09:12:00Z',
      },
    });

    it('moves the projected appointment to the new slot, practitioner and mode', async () => {
      await projector.project(booked);

      expect(await projector.project(rescheduled('0190a000-0000-7000-8009-0000000000b2'))).toBe('applied');

      const [appointment] = await repository.listAppointmentsForPatient(AHMED);
      expect(appointment).toMatchObject({
        id: APPOINTMENT,
        status: 'BOOKED',
        practitionerId: '0190a000-0000-7000-8001-000000000002',
        start: '2026-11-19T09:30:00Z',
        end: '2026-11-19T10:00:00Z',
        mode: 'TELECONSULTATION',
        reason: 'Contrôle à distance',
      });
    });

    it('keeps a cancelled appointment cancelled and creates the appointment when the booking was never seen', async () => {
      expect(await projector.project(rescheduled('0190a000-0000-7000-8009-0000000000b3'))).toBe('applied');
      const [created] = await repository.listAppointmentsForPatient(AHMED);
      expect(created).toMatchObject({ id: APPOINTMENT, status: 'BOOKED', start: '2026-11-19T09:30:00Z' });

      await projector.project({
        id: '0190a000-0000-7000-8009-0000000000b4',
        type: 'tn.nabd.portal.appointment.cancelled.v1',
        source: '/nabd/patient-portal',
        subject: AHMED,
        time: '2026-11-17T09:20:00Z',
        data: {
          appointmentId: APPOINTMENT,
          patientId: AHMED,
          practitionerId: '0190a000-0000-7000-8001-000000000002',
          slotId: '0190a000-0000-7000-8002-000000000006',
          type: 'ROUTINE',
          cancelledAt: '2026-11-17T09:20:00Z',
        },
      });
      await projector.project(rescheduled('0190a000-0000-7000-8009-0000000000b5'));

      const [after] = await repository.listAppointmentsForPatient(AHMED);
      expect(after?.status).toBe('CANCELLED');
    });
  });
});
