import { describe, expect, it, vi } from 'vitest';
import type { InboundEvent } from '../../src/readmodel/projections.js';
import { createTestApp } from '../support/app.js';
import { subscribe, waitFor } from '../support/sse.js';
import { tokens } from '../support/tokens.js';
import { AHMED, FATMA, PATIENT_IDS, anomalyRecord } from '../fixtures.js';

function anomalyDetected(ceId: string, anomalyId: string, patientId: string): InboundEvent {
  return {
    id: ceId,
    type: 'tn.nabd.ai.anomaly.detected.v1',
    source: '/nabd/ai-copilot',
    subject: patientId,
    time: '2026-11-17T10:18:05Z',
    correlationId: anomalyId,
    data: {
      anomalyId,
      patientId,
      detector: 'half-space-trees/1',
      score: 0.87,
      severity: 'WATCH',
      vitalTypes: ['HEART_RATE'],
      windowStart: '2026-11-17T10:13:00Z',
      windowEnd: '2026-11-17T10:18:00Z',
      decisional: false,
      detectedAt: '2026-11-17T10:18:05Z',
    },
  };
}

describe('Patient.aiAnomalies — AI pre-alerts (ruling R21)', () => {
  it('lists the stored pre-alerts newest first, never decisional, batched in one read-model call', async () => {
    const app = await createTestApp();
    await app.repository.transaction(async (tx) => {
      await tx.saveAnomaly(anomalyRecord({ id: 'n1', patientId: AHMED, detectedAt: '2026-11-17T08:00:00Z' }));
      await tx.saveAnomaly(anomalyRecord({ id: 'n2', patientId: AHMED, detectedAt: '2026-11-17T10:00:05Z' }));
      await tx.saveAnomaly(anomalyRecord({ id: 'f1', patientId: FATMA, severity: 'INFO', explanation: null }));
    });
    const list = vi.spyOn(app.repository, 'listAnomaliesForPatients');

    const { body } = await app.gql(
      `query { patients(first: 6) { edges { node { id aiAnomalies(first: 1) {
         id severity score detector vitalTypes explanation decisional detectedAt windowStart windowEnd deviceId } } } } }`,
      { token: await tokens.medecin() },
    );

    expect(body.errors).toBeUndefined();
    const byPatient = new Map(body.data.patients.edges.map((e: any) => [e.node.id, e.node.aiAnomalies]));
    expect(byPatient.get(AHMED)).toEqual([
      {
        id: 'n2',
        severity: 'WATCH',
        score: 0.82,
        detector: 'half-space-trees/1',
        vitalTypes: ['HEART_RATE', 'SPO2'],
        explanation: 'Fréquence cardiaque inhabituellement élevée au repos.',
        decisional: false,
        detectedAt: '2026-11-17T10:00:05Z',
        windowStart: '2026-11-17T09:55:00Z',
        windowEnd: '2026-11-17T10:00:00Z',
        deviceId: 'NBD-DEV-0001',
      },
    ]);
    expect(byPatient.get(FATMA)).toMatchObject([{ id: 'f1', severity: 'INFO', explanation: null, decisional: false }]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0]?.[0]).toHaveLength(PATIENT_IDS.length);
  });

  it('clamps first to 0..50', async () => {
    const app = await createTestApp();
    const list = vi.spyOn(app.repository, 'listAnomaliesForPatients');
    const token = await tokens.medecin();

    await app.gql(`query { patient(id: "${AHMED}") { aiAnomalies(first: 500) { id } } }`, { token });
    await app.gql(`query { patient(id: "${AHMED}") { aiAnomalies(first: -3) { id } } }`, { token });

    expect(list.mock.calls.map((call) => call[1])).toEqual([{ first: 50 }, { first: 0 }]);
  });
});

describe('Subscription.anomalyDetected (ruling R21)', () => {
  it('pushes each new pre-alert once, filtered by patient', async () => {
    const app = await createTestApp();
    const stream = await subscribe(
      app,
      `subscription ($p: ID) { anomalyDetected(patientId: $p) { id patientId severity decisional } }`,
      { token: await tokens.medecin(), variables: { p: AHMED } },
    );
    await waitFor(() => app.eventTarget.listeners('anomaly:detected') > 0);

    await app.projector.project(anomalyDetected('0190a000-0000-7000-8009-000000000b01', '0190a000-0000-7000-8007-000000000011', FATMA));
    await app.projector.project(anomalyDetected('0190a000-0000-7000-8009-000000000b02', '0190a000-0000-7000-8007-000000000012', AHMED));
    await app.projector.project(anomalyDetected('0190a000-0000-7000-8009-000000000b03', '0190a000-0000-7000-8007-000000000012', AHMED));

    const event = await stream.nth(1);
    expect(event.data.anomalyDetected).toEqual({
      id: '0190a000-0000-7000-8007-000000000012',
      patientId: AHMED,
      severity: 'WATCH',
      decisional: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.events).toHaveLength(1);
    await stream.close();
  });

  it('refuses a patient subscribing to another patient’s pre-alerts', async () => {
    const app = await createTestApp();
    const stream = await subscribe(app, `subscription { anomalyDetected(patientId: "${FATMA}") { id } }`, {
      token: await tokens.patient(AHMED),
    });
    const event = await stream.nth(1);
    expect(event.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    await stream.close();
  });
});
