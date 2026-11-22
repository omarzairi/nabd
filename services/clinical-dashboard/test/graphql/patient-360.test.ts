import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { tokens } from '../support/tokens.js';
import { AHMED, FATMA, PATIENT_IDS, SALMA, alertRecord, interventionRecord } from '../fixtures.js';

const VIEW_360 = /* GraphQL */ `
  fragment View360 on Patient {
    id
    fullName
    age
    latestVitals { type value unit news2Points }
    news2 { total risk monitoringFrequency }
    riskLevel
    alerts(first: 5) { id type risk }
    coverage { status pathway }
  }
`;

describe('Query.patient — 360° view in one query', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
    await app.repository.transaction(async (tx) => {
      await tx.saveAlert(
        alertRecord({ id: '0190a000-0000-7000-8005-000000000001', patientId: AHMED, type: 'SUSPECTED_CARDIAC_EVENT', risk: 'HIGH' }),
      );
      await tx.saveAlert(alertRecord({ id: '0190a000-0000-7000-8005-000000000002', patientId: FATMA, type: 'RESPIRATORY_DISTRESS' }));
      await tx.saveIntervention(
        interventionRecord({ id: '0190a000-0000-7000-8005-000000000001', patientId: AHMED, currentStep: 'AWAITING_ACK', status: 'AWAITING_ACK' }),
      );
    });
  });

  it('resolves profile, vitals, alerts and coverage of 6 patients with exactly one call per datasource (DataLoader)', async () => {
    const listAlerts = vi.spyOn(app.repository, 'listAlertsForPatients');
    const findPatients = vi.spyOn(app.repository, 'findPatients');

    const { body } = await app.gql(
      `${VIEW_360} query { patients(first: 6) { totalCount edges { node { ...View360 } } } }`,
      { token: await tokens.medecin() },
    );

    expect(body.errors).toBeUndefined();
    expect(body.data.patients.totalCount).toBe(6);
    expect(body.data.patients.edges).toHaveLength(6);

    expect(findPatients).toHaveBeenCalledTimes(1); // read model: directory
    expect(listAlerts).toHaveBeenCalledTimes(1); // read model: alerts of the 6 patients
    expect(listAlerts.mock.calls[0]?.[0]).toHaveLength(6);
    expect(app.portal.log.count('getProfiles')).toBe(1); // patient-portal REST
    expect(app.portal.log.keysOf('getProfiles')[0]).toHaveLength(6);
    expect(app.telemetry.log.count('getVitalsSnapshots')).toBe(1); // telemetry gRPC
    expect(app.telemetry.log.keysOf('getVitalsSnapshots')[0]).toHaveLength(6);
    expect(app.hub.log.count('checkCoverages')).toBe(1); // integration-hub REST/FHIR
    expect(app.hub.log.keysOf('checkCoverages')[0]).toHaveLength(6);
  });

  it('batches six aliased patient(id) lookups the same way', async () => {
    const getPatients = vi.spyOn(app.repository, 'getPatients');
    const aliases = PATIENT_IDS.map((id, i) => `p${i + 1}: patient(id: "${id}") { ...View360 }`).join('\n');

    const { body } = await app.gql(`${VIEW_360} query { ${aliases} }`, { token: await tokens.medecin() });

    expect(body.errors).toBeUndefined();
    expect(Object.keys(body.data)).toHaveLength(6);
    expect(getPatients).toHaveBeenCalledTimes(1);
    expect(app.portal.log.count('getProfiles')).toBe(1);
    expect(app.telemetry.log.count('getVitalsSnapshots')).toBe(1);
    expect(app.hub.log.count('checkCoverages')).toBe(1);
  });

  it('assembles the full 360° view of a patient', async () => {
    const { body } = await app.gql(
      `query ($id: ID!) {
        patient(id: $id) {
          id cnamIdentifier givenName familyName fullName birthDate age sex service spo2Scale
          conditions { icd10Code label apci apciCode }
          latestVitals { type loincCode value unit effectiveAt deviceId news2Points }
          news2 { total risk spo2Scale complete redParameter monitoringFrequency computedAt components { parameter value points } }
          riskLevel
          alerts { id type risk status message raisedAt patient { id } intervention { id currentStep } }
          currentTreatment { codePct brandName dci category dosage prescriber }
          coverage { status pathway fiscalYear activeApci { decisionNumber apciCode icd10Code } }
          interventions { id status currentStep alert { id } }
          upcomingAppointments { id start status type mode practitioner }
          devices { id model capabilities online lastSeenAt }
        }
      }`,
      { token: await tokens.medecin(), variables: { id: AHMED } },
    );

    expect(body.errors).toBeUndefined();
    const ahmed = body.data.patient;
    expect(ahmed).toMatchObject({
      id: AHMED,
      cnamIdentifier: '1987654301',
      fullName: 'Ahmed Ben Salah',
      birthDate: '1959-03-14',
      age: 67,
      sex: 'MALE',
      service: 'CARDIOLOGY',
      spo2Scale: 'SCALE_1',
      riskLevel: 'HIGH',
      news2: { total: 9, risk: 'HIGH', redParameter: 'PULSE', monitoringFrequency: 'continue' },
      coverage: { status: 'COVERED', pathway: 'PUBLIC', activeApci: [{ decisionNumber: 'APCI-2025-0001', apciCode: 7 }] },
    });
    expect(ahmed.conditions[0]).toEqual({ icd10Code: 'I50.9', label: 'Insuffisance cardiaque', apci: true, apciCode: 7 });
    expect(ahmed.latestVitals[0]).toMatchObject({ type: 'HEART_RATE', value: 132, news2Points: 3, deviceId: 'NBD-DEV-0001' });
    expect(ahmed.alerts[0]).toMatchObject({
      type: 'SUSPECTED_CARDIAC_EVENT',
      patient: { id: AHMED },
      intervention: { currentStep: 'AWAITING_ACK' },
    });
    expect(ahmed.currentTreatment[0]).toMatchObject({ dci: 'Bisoprolol', category: 'E', prescriber: 'Dr Karim Belhadj' });
    expect(ahmed.interventions).toEqual([
      { id: '0190a000-0000-7000-8005-000000000001', status: 'AWAITING_ACK', currentStep: 'AWAITING_ACK', alert: { id: '0190a000-0000-7000-8005-000000000001' } },
    ]);
    expect(ahmed.upcomingAppointments[0]).toMatchObject({ status: 'BOOKED', practitioner: 'Dr Karim Belhadj' });
    expect(ahmed.devices[0]).toMatchObject({ id: 'NBD-DEV-0001', online: true, lastSeenAt: '2026-11-17T10:29:50Z' });
  });

  it('returns no appointment for upcomingAppointments(first: 0) without calling the portal', async () => {
    const { body } = await app.gql(`query ($id: ID!) { patient(id: $id) { upcomingAppointments(first: 0) { id } } }`, {
      token: await tokens.medecin(),
      variables: { id: AHMED },
    });
    expect(body.data.patient.upcomingAppointments).toEqual([]);
    expect(app.portal.log.count('getUpcomingAppointments')).toBe(0);
  });

  it('returns null for an unknown patient', async () => {
    const { body } = await app.gql(`{ patient(id: "0190a000-0000-7000-8000-0000000000ff") { id } }`, {
      token: await tokens.medecin(),
    });
    expect(body.errors).toBeUndefined();
    expect(body.data.patient).toBeNull();
  });

  it('degrades to partial data with UPSTREAM_UNAVAILABLE when a datasource is down', async () => {
    app.hub.down = true;
    app.portal.down = true;

    const { body } = await app.gql(
      `query ($id: ID!) { patient(id: $id) { fullName coverage { status } currentTreatment { dci } news2 { total } } }`,
      { token: await tokens.medecin(), variables: { id: SALMA } },
    );

    expect(body.data.patient).toEqual({
      fullName: 'Salma Jaziri', // read-model copy of the profile
      coverage: null,
      currentTreatment: [],
      news2: { total: 9 },
    });
    const codes = (body.errors ?? []).map((e) => [e.extensions?.code, e.extensions?.datasource]);
    expect(codes).toEqual(
      expect.arrayContaining([
        ['UPSTREAM_UNAVAILABLE', 'integration-hub'],
        ['UPSTREAM_UNAVAILABLE', 'patient-portal'],
      ]),
    );
  });
});
