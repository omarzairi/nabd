import { describe, expect, it } from 'vitest';
import {
  applyCompleted,
  applySheetPublished,
  applyStepChanged,
  isClosed,
  recordAcknowledgement,
  type InterventionCompletedEvent,
  type StepChangedEvent,
} from '../../src/domain/intervention.js';

const AHMED = '0190a000-0000-7000-8000-000000000001';
const ALERT = '0190a000-0000-7000-8005-000000000001';

function step(overrides: Partial<StepChangedEvent>): StepChangedEvent {
  return {
    interventionId: ALERT,
    alertId: ALERT,
    patientId: AHMED,
    step: 'TRIGGERED',
    stepStatus: 'STARTED',
    status: 'IN_PROGRESS',
    sequence: 1,
    occurredAt: '2026-11-17T10:20:31Z',
    ...overrides,
  };
}

describe('intervention projection — step.changed', () => {
  it('creates the intervention from its first step event', () => {
    const { intervention, changed } = applyStepChanged(null, step({}));

    expect(changed).toBe(true);
    expect(intervention).toMatchObject({
      id: ALERT,
      alertId: ALERT,
      patientId: AHMED,
      status: 'IN_PROGRESS',
      currentStep: 'TRIGGERED',
      lastSequence: 1,
      startedAt: '2026-11-17T10:20:31Z',
      escalated: false,
      closed: false,
    });
    expect(intervention.steps).toEqual([
      {
        step: 'TRIGGERED',
        status: 'STARTED',
        startedAt: '2026-11-17T10:20:31Z',
        completedAt: null,
        detail: null,
        firstSequence: 1,
        lastSequence: 1,
      },
    ]);
  });

  it('moves the current step and copies the step attributes', () => {
    const first = applyStepChanged(null, step({})).intervention;
    const { intervention, changed } = applyStepChanged(
      first,
      step({
        step: 'AMBULANCE_DISPATCH',
        stepStatus: 'COMPLETED',
        previousStep: 'ROUTING_DECISION',
        detail: 'Ambulance AMB-01 dépêchée, arrivée estimée 8 min',
        attributes: {
          routingDecision: 'AMBULANCE',
          dispatchId: '0190a000-0000-7000-8006-000000000001',
          ambulanceId: 'AMB-01',
          etaMinutes: 8,
        },
        sequence: 8,
        occurredAt: '2026-11-17T10:20:43Z',
      }),
    );

    expect(changed).toBe(true);
    expect(intervention.currentStep).toBe('AMBULANCE_DISPATCH');
    expect(intervention.routingDecision).toBe('AMBULANCE');
    expect(intervention.ambulanceDispatchId).toBe('0190a000-0000-7000-8006-000000000001');
    expect(intervention.lastSequence).toBe(8);
    expect(intervention.steps.map((s) => s.step)).toEqual(['TRIGGERED', 'AMBULANCE_DISPATCH']);
    expect(intervention.steps[1]).toMatchObject({
      status: 'COMPLETED',
      startedAt: '2026-11-17T10:20:43Z',
      completedAt: '2026-11-17T10:20:43Z',
      detail: 'Ambulance AMB-01 dépêchée, arrivée estimée 8 min',
    });
  });

  it('reports no change when the same step event is applied twice', () => {
    const first = applyStepChanged(null, step({})).intervention;
    const again = applyStepChanged(first, step({}));

    expect(again.changed).toBe(false);
    expect(again.intervention).toEqual(first);
  });

  it('never moves the current step backwards on an out-of-order event', () => {
    let current = applyStepChanged(null, step({ step: 'TRIGGERED', stepStatus: 'COMPLETED', sequence: 2 })).intervention;
    current = applyStepChanged(current, step({ step: 'PATIENT_CONTEXT', stepStatus: 'STARTED', sequence: 3 })).intervention;

    const late = applyStepChanged(current, step({ step: 'TRIGGERED', stepStatus: 'STARTED', sequence: 1 }));

    expect(late.intervention.currentStep).toBe('PATIENT_CONTEXT');
    expect(late.intervention.lastSequence).toBe(3);
    expect(late.intervention.steps.find((s) => s.step === 'TRIGGERED')?.status).toBe('COMPLETED');
  });

  it('keeps the steps in execution order and flags an escalation', () => {
    let current = applyStepChanged(null, step({ step: 'SHEET_PUBLISHED', stepStatus: 'COMPLETED', sequence: 10 })).intervention;
    current = applyStepChanged(current, step({ step: 'TRIGGERED', stepStatus: 'COMPLETED', sequence: 2 })).intervention;
    current = applyStepChanged(
      current,
      step({ step: 'ESCALATED', stepStatus: 'STARTED', status: 'ESCALATED', sequence: 12 }),
    ).intervention;

    expect(current.steps.map((s) => s.step)).toEqual(['TRIGGERED', 'SHEET_PUBLISHED', 'ESCALATED']);
    expect(current.escalated).toBe(true);
    expect(current.status).toBe('ESCALATED');
  });
});

describe('intervention projection — completed', () => {
  const completed: InterventionCompletedEvent = {
    interventionId: ALERT,
    alertId: ALERT,
    patientId: AHMED,
    outcome: 'COMPLETED',
    routingDecision: 'AMBULANCE',
    coverageStatus: 'COVERED',
    billingStatus: 'ACCEPTED',
    careSheetNumber: 'BS-2026-000102',
    ambulanceDispatchId: '0190a000-0000-7000-8006-000000000001',
    acknowledgedBy: 'dr.belhadj',
    escalated: false,
    compensations: [],
    startedAt: '2026-11-17T10:20:31Z',
    completedAt: '2026-11-17T10:22:19Z',
    durationMs: 108000,
  };

  it('closes the intervention and later step events no longer reopen it', () => {
    const open = applyStepChanged(null, step({ step: 'AWAITING_ACK', status: 'AWAITING_ACK', sequence: 11 })).intervention;
    const closed = applyCompleted(open, completed);

    expect(closed.changed).toBe(true);
    expect(closed.intervention).toMatchObject({
      status: 'COMPLETED',
      currentStep: 'COMPLETED',
      closed: true,
      billingStatus: 'ACCEPTED',
      careSheetNumber: 'BS-2026-000102',
      acknowledgedBy: 'dr.belhadj',
      completedAt: '2026-11-17T10:22:19Z',
    });
    expect(isClosed(closed.intervention)).toBe(true);

    const late = applyStepChanged(
      closed.intervention,
      step({ step: 'CARE_SHEET_ISSUED', stepStatus: 'COMPLETED', status: 'IN_PROGRESS', sequence: 13 }),
    ).intervention;
    expect(late.status).toBe('COMPLETED');
    expect(late.currentStep).toBe('COMPLETED');
    expect(late.steps.some((s) => s.step === 'CARE_SHEET_ISSUED')).toBe(true);
  });

  it('marks a false alarm with the FALSE_ALARM step', () => {
    const { intervention } = applyCompleted(null, { ...completed, outcome: 'FALSE_ALARM', billingStatus: undefined });
    expect(intervention.status).toBe('FALSE_ALARM');
    expect(intervention.currentStep).toBe('FALSE_ALARM');
  });
});

describe('intervention projection — sheet and acknowledgement', () => {
  const publication = {
    interventionId: ALERT,
    alertId: ALERT,
    patientId: AHMED,
    routingDecision: 'AMBULANCE' as const,
    coverageStatus: 'COVERED' as const,
    ambulanceDispatchId: '0190a000-0000-7000-8006-000000000001',
    appointmentId: null,
    sheet: {
      summary: 'Suspicion d’événement cardiaque, NEWS2 = 9.',
      source: 'RULES' as const,
      model: null,
      findings: [{ statement: 'FC 132/min', sourceRef: 'vitals.HEART_RATE' }],
      recommendations: ['ECG 12 dérivations'],
      allergies: ['Pénicilline'],
      currentTreatments: ['Bisoprolol'],
      generatedAt: '2026-11-17T10:20:44Z',
    },
  };

  it('creates the intervention when the sheet arrives before any step event, and republishing replaces it', () => {
    const first = applySheetPublished(null, publication, '2026-11-17T10:20:45Z');
    expect(first.changed).toBe(true);
    expect(first.intervention.sheet?.publishedAt).toBe('2026-11-17T10:20:45Z');
    expect(first.intervention.currentStep).toBe('SHEET_PUBLISHED');

    const second = applySheetPublished(
      first.intervention,
      { ...publication, sheet: { ...publication.sheet, summary: 'Fiche révisée.' } },
      '2026-11-17T10:21:00Z',
    );
    expect(second.intervention.sheet?.summary).toBe('Fiche révisée.');
    expect(second.intervention.sheet?.publishedAt).toBe('2026-11-17T10:21:00Z');
  });

  it('records the acknowledgement of a physician', () => {
    const open = applyStepChanged(null, step({ step: 'AWAITING_ACK', status: 'AWAITING_ACK', sequence: 11 })).intervention;
    const acknowledged = recordAcknowledgement(open, { by: 'dr.belhadj', note: 'Vu.', at: '2026-11-17T10:22:05Z' });
    expect(acknowledged).toMatchObject({
      acknowledgedBy: 'dr.belhadj',
      acknowledgedAt: '2026-11-17T10:22:05Z',
      acknowledgementNote: 'Vu.',
    });
  });
});
