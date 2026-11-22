import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { issueToken, tokens } from '../support/tokens.js';
import { AHMED, FATMA, alertRecord, interventionRecord } from '../fixtures.js';
import { withCorrelation } from '../../src/observability/context.js';

const INTERVENTION = '0190a000-0000-7000-8005-000000000001';

const PUBLISH = /* GraphQL */ `
  mutation ($input: PublishInterventionSheetInput!) {
    publishInterventionSheet(input: $input) {
      intervention { id status currentStep routingDecision coverageStatus ambulanceDispatchId sheet { summary source findings { statement sourceRef } publishedAt } }
    }
  }
`;

const sheetInput = (summary = 'Suspicion d’événement cardiaque — NEWS2 = 9.') => ({
  interventionId: INTERVENTION,
  alertId: INTERVENTION,
  patientId: AHMED,
  routingDecision: 'AMBULANCE',
  coverageStatus: 'COVERED',
  ambulanceDispatchId: '0190a000-0000-7000-8006-000000000001',
  sheet: {
    summary,
    source: 'RULES',
    findings: [{ statement: 'FC 132/min', sourceRef: 'vitals.HEART_RATE' }],
    recommendations: ['ECG 12 dérivations'],
    allergies: ['Pénicilline'],
    currentTreatments: ['Bisoprolol 5 mg'],
    generatedAt: '2026-11-17T10:20:44Z',
  },
});

const codes = (body: { errors?: Array<{ extensions?: { code?: string } }> }) =>
  (body.errors ?? []).map((e) => e.extensions?.code);

describe('authentication', () => {
  it('answers 401 UNAUTHENTICATED without a valid token', async () => {
    const app = await createTestApp();
    const anonymous = await app.gql(`{ interventions { id } }`);
    expect(anonymous.status).toBe(401);
    expect(codes(anonymous.body)).toEqual(['UNAUTHENTICATED']);

    const expired = await app.gql(`{ interventions { id } }`, {
      token: await issueToken({ roles: ['medecin'], expiresIn: Math.floor(Date.now() / 1000) - 300 }),
    });
    expect(expired.status).toBe(401);
  });
});

describe('patient tokens — object-level authorisation (OWASP API1 BOLA)', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
  });

  it('refuses another patient’s record with FORBIDDEN and leaks nothing', async () => {
    const { body } = await app.gql(`query ($id: ID!) { patient(id: $id) { id fullName coverage { status } } }`, {
      token: await tokens.patient(AHMED),
      variables: { id: FATMA },
    });

    expect(body.data).toEqual({ patient: null });
    expect(codes(body)).toEqual(['FORBIDDEN']);
    expect(app.portal.log.count('getProfiles')).toBe(0);
    expect(app.hub.log.count('checkCoverages')).toBe(0);
  });

  it('serves the patient’s own record with sensitive fields masked', async () => {
    const { body } = await app.gql(
      `query ($id: ID!) { patient(id: $id) { id fullName cnamIdentifier coverage { status } news2 { total } } }`,
      { token: await tokens.patient(AHMED), variables: { id: AHMED } },
    );

    expect(body.errors).toBeUndefined();
    expect(body.data.patient).toEqual({
      id: AHMED,
      fullName: 'Ahmed Ben Salah',
      cnamIdentifier: null, // @auth(roles: [MEDECIN, ADMIN])
      coverage: null, // @auth(roles: [MEDECIN, ADMIN])
      news2: { total: 9 },
    });
    expect(app.hub.log.count('checkCoverages')).toBe(0);
  });

  it('refuses the staff-wide queries to a patient', async () => {
    const token = await tokens.patient(AHMED);
    expect(codes((await app.gql(`{ patients(first: 5) { totalCount } }`, { token })).body)).toEqual(['FORBIDDEN']);
    expect(codes((await app.gql(`{ interventions { id } }`, { token })).body)).toEqual(['FORBIDDEN']);
    expect(codes((await app.gql(`{ intervention(id: "${INTERVENTION}") { id } }`, { token })).body)).toEqual(['FORBIDDEN']);
  });
});

describe('field-level authorisation of clinicians', () => {
  it('masks the CNAM identifier and the coverage for nurses but not for physicians', async () => {
    const app = await createTestApp();
    const query = `query ($id: ID!) { patient(id: $id) { cnamIdentifier coverage { status } } }`;

    const nurse = await app.gql(query, { token: await tokens.infirmier(), variables: { id: AHMED } });
    expect(nurse.body.data.patient).toEqual({ cnamIdentifier: null, coverage: null });

    const physician = await app.gql(query, { token: await tokens.medecin(), variables: { id: AHMED } });
    expect(physician.body.data.patient).toEqual({ cnamIdentifier: '1987654301', coverage: { status: 'COVERED' } });
  });
});

describe('Mutation.publishInterventionSheet — orchestrator only', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
  });

  it.each([
    ['a physician', () => tokens.medecin()],
    ['an administrator', () => tokens.admin()],
    ['another service account (svc-hub)', () => tokens.service('svc-hub')],
    ['a user token whose azp spoofs svc-orchestrator', () => issueToken({ roles: ['medecin'], azp: 'svc-orchestrator' })],
  ])('is refused to %s with FORBIDDEN', async (_who, token) => {
    const { body } = await app.gql(PUBLISH, { token: await token(), variables: { input: sheetInput() } });
    expect(codes(body)).toEqual(['FORBIDDEN']);
    expect(await app.repository.getInterventions([INTERVENTION])).toEqual([null]);
  });

  it('is accepted from svc-orchestrator and is idempotent on interventionId (republication replaces the sheet)', async () => {
    const token = await tokens.service('svc-orchestrator');
    const first = await app.gql(PUBLISH, { token, variables: { input: sheetInput() } });
    expect(first.body.errors).toBeUndefined();
    expect(first.body.data.publishInterventionSheet.intervention).toMatchObject({
      id: INTERVENTION,
      currentStep: 'SHEET_PUBLISHED',
      routingDecision: 'AMBULANCE',
      sheet: { source: 'RULES', findings: [{ sourceRef: 'vitals.HEART_RATE' }], publishedAt: '2026-11-17T10:30:00Z' },
    });

    const again = await app.gql(PUBLISH, { token, variables: { input: sheetInput('Fiche révisée.') } });
    expect(again.body.data.publishInterventionSheet.intervention.sheet.summary).toBe('Fiche révisée.');
    expect(await app.repository.listInterventions(null)).toHaveLength(1);
  });

  it('does not let the service account read the patient through the mutation payload', async () => {
    const { body } = await app.gql(
      `mutation ($input: PublishInterventionSheetInput!) { publishInterventionSheet(input: $input) { intervention { id patient { fullName cnamIdentifier } } } }`,
      { token: await tokens.service('svc-orchestrator'), variables: { input: sheetInput() } },
    );
    expect(codes(body)).toContain('FORBIDDEN');
    expect(JSON.stringify(body.data ?? null)).not.toContain('Ben Salah');
    expect(app.portal.log.count('getProfiles')).toBe(0);
  });

  it('refuses an alert of another patient or an alert that does not match the intervention (CONFLICT)', async () => {
    const token = await tokens.service('svc-orchestrator');
    await app.repository.transaction((tx) =>
      tx.saveAlert(alertRecord({ id: '0190a000-0000-7000-8005-000000000002', patientId: FATMA })),
    );
    const foreignAlert = await app.gql(PUBLISH, {
      token,
      variables: { input: { ...sheetInput(), alertId: '0190a000-0000-7000-8005-000000000002' } },
    });
    expect(codes(foreignAlert.body)).toEqual(['CONFLICT']);

    expect((await app.gql(PUBLISH, { token, variables: { input: sheetInput() } })).body.errors).toBeUndefined();
    const otherAlert = await app.gql(PUBLISH, {
      token,
      variables: { input: { ...sheetInput(), alertId: '0190a000-0000-7000-8005-000000000077' } },
    });
    expect(codes(otherAlert.body)).toEqual(['CONFLICT']);
  });

  it('validates the input', async () => {
    const token = await tokens.service('svc-orchestrator');
    const badId = await app.gql(PUBLISH, { token, variables: { input: { ...sheetInput(), alertId: 'not-a-uuid' } } });
    expect(codes(badId.body)).toEqual(['BAD_USER_INPUT']);

    const unknownPatient = await app.gql(PUBLISH, {
      token,
      variables: { input: { ...sheetInput(), patientId: '0190a000-0000-7000-8000-0000000000ff' } },
    });
    expect(codes(unknownPatient.body)).toEqual(['NOT_FOUND']);
  });
});

describe('physicians’ commands — acknowledge and false alarm', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
    await app.repository.transaction((tx) =>
      tx.saveIntervention(interventionRecord({ id: INTERVENTION, patientId: AHMED, status: 'AWAITING_ACK', currentStep: 'AWAITING_ACK' })),
    );
  });

  const ACK = `mutation ($id: ID!, $note: String) { acknowledgeIntervention(id: $id, note: $note) { intervention { id acknowledgedBy acknowledgedAt acknowledgementNote } } }`;
  const FALSE_ALARM = `mutation ($id: ID!, $reason: String!) { markFalseAlarm(id: $id, reason: $reason) { intervention { id falseAlarmReason } } }`;

  it('refuses acknowledgement to nurses and service accounts', async () => {
    for (const token of [await tokens.infirmier(), await tokens.service('svc-orchestrator'), await tokens.patient(AHMED)]) {
      const { body } = await app.gql(ACK, { token, variables: { id: INTERVENTION } });
      expect(codes(body)).toEqual(['FORBIDDEN']);
    }
    expect(app.publisher.published).toHaveLength(0);
  });

  it('publishes the acknowledge command on nabd.care.commands.v1 and records it', async () => {
    const { body } = await app.gql(ACK, {
      token: await tokens.medecin(),
      variables: { id: INTERVENTION, note: 'Fiche lue, patient orienté.' },
    });

    expect(body.errors).toBeUndefined();
    expect(body.data.acknowledgeIntervention.intervention).toEqual({
      id: INTERVENTION,
      acknowledgedBy: 'dr.belhadj',
      acknowledgedAt: '2026-11-17T10:30:00Z',
      acknowledgementNote: 'Fiche lue, patient orienté.',
    });
    expect(app.publisher.published).toEqual([
      {
        type: 'tn.nabd.care.intervention.acknowledge.v1',
        patientId: AHMED,
        correlationId: INTERVENTION,
        idempotencyKey: expect.stringContaining(INTERVENTION),
        data: {
          interventionId: INTERVENTION,
          patientId: AHMED,
          acknowledgedBy: 'dr.belhadj',
          note: 'Fiche lue, patient orienté.',
          acknowledgedAt: '2026-11-17T10:30:00.000Z',
        },
      },
    ]);
  });

  it('keys the command on the request correlation id', async () => {
    const token = await tokens.medecin();

    await withCorrelation('req-42', () => app.gql(ACK, { token, variables: { id: INTERVENTION, note: 'Vu.' } }));

    expect(app.publisher.published[0]?.idempotencyKey).toMatch(new RegExp(`^${INTERVENTION}\\|acknowledge\\|[^|]+\\|req-42$`));
  });

  it('never falls back to a constant request id when the command runs outside a request context', async () => {
    const token = await tokens.medecin();

    const { body } = await app.gql(ACK, { token, variables: { id: INTERVENTION, note: 'Vu.' } });

    expect(body.errors).toBeUndefined();
    const key = app.publisher.published[0]?.idempotencyKey ?? '';
    expect(key).not.toContain('no-request-id');
    expect(key).toMatch(/\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('publishes the false-alarm command and requires a reason', async () => {
    const token = await tokens.medecin();
    const empty = await app.gql(FALSE_ALARM, { token, variables: { id: INTERVENTION, reason: '   ' } });
    expect(codes(empty.body)).toEqual(['BAD_USER_INPUT']);

    const { body } = await app.gql(FALSE_ALARM, { token, variables: { id: INTERVENTION, reason: 'Capteur tombé.' } });
    expect(body.data.markFalseAlarm.intervention.falseAlarmReason).toBe('Capteur tombé.');
    expect(app.publisher.published.map((c) => [c.type, c.data.declaredBy, c.data.reason])).toEqual([
      ['tn.nabd.care.intervention.false-alarm.v1', 'dr.belhadj', 'Capteur tombé.'],
    ]);
  });

  it('answers CONFLICT on a closed intervention and NOT_FOUND on an unknown one', async () => {
    await app.repository.transaction((tx) =>
      tx.saveIntervention(interventionRecord({ id: INTERVENTION, patientId: AHMED, status: 'COMPLETED', closed: true })),
    );
    const token = await tokens.medecin();
    expect(codes((await app.gql(ACK, { token, variables: { id: INTERVENTION } })).body)).toEqual(['CONFLICT']);
    expect(
      codes((await app.gql(ACK, { token, variables: { id: '0190a000-0000-7000-8005-0000000000ff' } })).body),
    ).toEqual(['NOT_FOUND']);
    expect(app.publisher.published).toHaveLength(0);
  });

  it('keeps the acknowledgement once the command is published, even if the local trace cannot be written', async () => {
    app.repository.failNextWrite(new Error('read model unavailable'));
    const { body } = await app.gql(ACK, { token: await tokens.medecin(), variables: { id: INTERVENTION } });
    expect(body.errors).toBeUndefined();
    expect(body.data.acknowledgeIntervention.intervention.acknowledgedBy).toBe('dr.belhadj');
    expect(app.publisher.published).toHaveLength(1);
  });

  it('does not record the acknowledgement when the command cannot be published', async () => {
    app.publisher.failWith = new Error('broker unreachable');
    const { body } = await app.gql(ACK, { token: await tokens.medecin(), variables: { id: INTERVENTION } });
    expect(codes(body)).toEqual(['INTERNAL_SERVER_ERROR']);
    const [stored] = await app.repository.getInterventions([INTERVENTION]);
    expect(stored?.acknowledgedBy).toBeNull();
  });
});
