import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InboundEvent } from '../../src/readmodel/projections.js';
import { createTestApp, type TestApp } from '../support/app.js';
import { subscribe, waitFor } from '../support/sse.js';
import { tokens } from '../support/tokens.js';
import { AHMED, FATMA } from '../fixtures.js';

const INTERVENTION = '0190a000-0000-7000-8005-000000000001';

function stepChanged(ceId: string, sequence: number, step: string, stepStatus = 'COMPLETED'): InboundEvent {
  return {
    id: ceId,
    type: 'tn.nabd.care.intervention.step.changed.v1',
    source: '/nabd/care-orchestrator',
    subject: AHMED,
    time: '2026-11-17T10:20:43Z',
    correlationId: INTERVENTION,
    data: {
      interventionId: INTERVENTION,
      alertId: INTERVENTION,
      patientId: AHMED,
      step,
      stepStatus,
      status: 'IN_PROGRESS',
      sequence,
      occurredAt: `2026-11-17T10:20:${String(30 + sequence).padStart(2, '0')}Z`,
    },
  };
}

function alertRaised(ceId: string, alertId: string, patientId: string): InboundEvent {
  return {
    id: ceId,
    type: 'tn.nabd.telemetry.alert.raised.v1',
    source: '/nabd/telemetry',
    subject: patientId,
    time: '2026-11-17T10:20:30Z',
    correlationId: alertId,
    data: {
      alertId,
      patientId,
      deviceId: 'NBD-DEV-0001',
      type: 'TACHYCARDIA',
      risk: 'MEDIUM',
      message: 'Tachycardie persistante',
      evidence: [{ type: 'HEART_RATE', loincCode: '8867-4', value: 125, unit: '/min', effectiveAt: '2026-11-17T10:20:28Z' }],
      raisedAt: '2026-11-17T10:20:30Z',
    },
  };
}

describe('Subscription.interventionUpdated (GraphQL over SSE)', () => {
  let app: TestApp;
  let stream: Awaited<ReturnType<typeof subscribe>>;

  beforeEach(async () => {
    app = await createTestApp();
    stream = await subscribe(
      app,
      `subscription ($id: ID) { interventionUpdated(id: $id) { id currentStep status steps { step status } patient { id } } }`,
      { token: await tokens.medecin(), variables: { id: INTERVENTION } },
    );
    await waitFor(() => app.eventTarget.listeners('intervention:updated') > 0);
  });

  afterEach(async () => stream.close());

  it('emits on each step change and stays silent on replays', async () => {
    expect(stream.status).toBe(200);

    await app.projector.project(stepChanged('0190a000-0000-7000-8009-000000000101', 1, 'TRIGGERED', 'STARTED'));
    const first = await stream.nth(1);
    expect(first.data.interventionUpdated).toMatchObject({
      id: INTERVENTION,
      currentStep: 'TRIGGERED',
      steps: [{ step: 'TRIGGERED', status: 'STARTED' }],
      patient: { id: AHMED },
    });

    // Redelivery of the same CloudEvent, then a re-publication that changes nothing: no notification.
    await app.projector.project(stepChanged('0190a000-0000-7000-8009-000000000101', 1, 'TRIGGERED', 'STARTED'));
    await app.projector.project(stepChanged('0190a000-0000-7000-8009-000000000102', 1, 'TRIGGERED', 'STARTED'));

    await app.projector.project(stepChanged('0190a000-0000-7000-8009-000000000103', 2, 'PATIENT_CONTEXT', 'STARTED'));
    const second = await stream.nth(2);
    expect(second.data.interventionUpdated.currentStep).toBe('PATIENT_CONTEXT');

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.events).toHaveLength(2);
  });

  it('emits when the orchestrator publishes the sheet, and only for the subscribed intervention', async () => {
    await app.projector.project({
      ...stepChanged('0190a000-0000-7000-8009-000000000104', 1, 'TRIGGERED'),
      data: { ...(stepChanged('x', 1, 'TRIGGERED').data as object), interventionId: '0190a000-0000-7000-8005-000000000009', alertId: '0190a000-0000-7000-8005-000000000009' },
    });
    await app.gql(
      `mutation ($input: PublishInterventionSheetInput!) { publishInterventionSheet(input: $input) { intervention { id } } }`,
      {
        token: await tokens.service('svc-orchestrator'),
        variables: {
          input: {
            interventionId: INTERVENTION,
            alertId: INTERVENTION,
            patientId: AHMED,
            routingDecision: 'AMBULANCE',
            coverageStatus: 'COVERED',
            sheet: {
              summary: 'Fiche',
              source: 'LLM',
              model: 'claude-opus-5-5',
              findings: [],
              recommendations: [],
              allergies: [],
              currentTreatments: [],
              generatedAt: '2026-11-17T10:20:44Z',
            },
          },
        },
      },
    );

    const event = await stream.nth(1);
    expect(event.data.interventionUpdated).toMatchObject({ id: INTERVENTION, currentStep: 'SHEET_PUBLISHED' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.events).toHaveLength(1);
  });
});

describe('Subscription.alertRaised', () => {
  it('pushes each new alert once, filtered by patient', async () => {
    const app = await createTestApp();
    const stream = await subscribe(app, `subscription ($p: ID) { alertRaised(patientId: $p) { id type patient { id } } }`, {
      token: await tokens.patient(AHMED),
      variables: { p: AHMED },
    });
    await waitFor(() => app.eventTarget.listeners('alert:raised') > 0);

    await app.projector.project(alertRaised('0190a000-0000-7000-8009-000000000201', '0190a000-0000-7000-8005-000000000002', FATMA));
    await app.projector.project(alertRaised('0190a000-0000-7000-8009-000000000202', '0190a000-0000-7000-8005-000000000001', AHMED));
    await app.projector.project(alertRaised('0190a000-0000-7000-8009-000000000202', '0190a000-0000-7000-8005-000000000001', AHMED));

    const event = await stream.nth(1);
    expect(event.data.alertRaised).toEqual({ id: '0190a000-0000-7000-8005-000000000001', type: 'TACHYCARDIA', patient: { id: AHMED } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.events).toHaveLength(1);
    await stream.close();
  });

  it('reports UPSTREAM_UNAVAILABLE per event, only for the events that degraded', async () => {
    const app = await createTestApp();
    const stream = await subscribe(app, `subscription { alertRaised { id patient { news2 { total } } } }`, {
      token: await tokens.medecin(),
    });
    await waitFor(() => app.eventTarget.listeners('alert:raised') > 0);

    app.telemetry.down = true;
    await app.projector.project(alertRaised('0190a000-0000-7000-8009-000000000301', '0190a000-0000-7000-8005-000000000031', AHMED));
    const degraded = await stream.nth(1);
    expect(degraded.data.alertRaised.patient.news2).toBeNull();
    expect(degraded.errors?.map((e) => [e.extensions?.code, e.extensions?.datasource])).toEqual([['UPSTREAM_UNAVAILABLE', 'telemetry']]);

    app.telemetry.down = false;
    await app.projector.project(alertRaised('0190a000-0000-7000-8009-000000000302', '0190a000-0000-7000-8005-000000000032', AHMED));
    const recovered = await stream.nth(2);
    expect(recovered.data.alertRaised.patient.news2).toEqual({ total: 9 });
    expect(recovered.errors).toBeUndefined();
    await stream.close();
  });

  it('refuses a patient subscribing to another patient’s alerts', async () => {
    const app = await createTestApp();
    const stream = await subscribe(app, `subscription { alertRaised(patientId: "${FATMA}") { id } }`, {
      token: await tokens.patient(AHMED),
    });
    const event = await stream.nth(1);
    expect(event.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    await stream.close();
  });
});

describe('Subscription.vitalsUpdated', () => {
  it('bridges the telemetry WatchVitals stream and releases it when the last subscriber leaves', async () => {
    const app = await createTestApp();
    const query = `subscription ($p: ID!) { vitalsUpdated(patientId: $p) { patientId observations { type value deviceId } news2 { total risk } } }`;
    const first = await subscribe(app, query, { token: await tokens.medecin(), variables: { p: AHMED } });
    const second = await subscribe(app, query, { token: await tokens.infirmier(), variables: { p: AHMED } });
    await waitFor(() => app.telemetry.activeStreams(AHMED) === 1 && app.eventTarget.listeners(`vitals:updated:${AHMED}`) === 2);

    app.telemetry.emit(AHMED, {
      type: 'SPO2',
      loincCode: '59408-5',
      value: 93,
      unit: '%',
      effectiveAt: '2026-11-17T10:30:05Z',
      deviceId: 'NBD-DEV-0001',
      news2Points: null,
    });

    for (const stream of [first, second]) {
      const update = await stream.nth(1);
      expect(update.data.vitalsUpdated).toEqual({
        patientId: AHMED,
        observations: [{ type: 'SPO2', value: 93, deviceId: 'NBD-DEV-0001' }],
        news2: { total: 9, risk: 'HIGH' },
      });
    }
    expect(app.telemetry.watched).toEqual([AHMED]); // one upstream stream shared by both subscribers

    await first.close();
    expect(app.telemetry.activeStreams(AHMED)).toBe(1);
    await second.close();
    await waitFor(() => app.telemetry.activeStreams(AHMED) === 0);
  });
});
