import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { tokens } from '../support/tokens.js';
import { AHMED, FATMA, alertRecord } from '../fixtures.js';

const HISTORY = /* GraphQL */ `
  query ($id: ID!, $by: CareHistoryGranularity!, $from: Date, $to: Date) {
    careHistory(patientId: $id, groupBy: $by, from: $from, to: $to) {
      periodStart periodEnd alerts interventions appointments careSheets totalMillimes cnamShareMillimes averageNews2 maxNews2
    }
  }
`;

describe('Query.careHistory', () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createTestApp();
    app.hub.careSheets.set(AHMED, [
      { number: 'BS-2026-000001', careDate: '2026-02-10', totalMillimes: 45_000n, cnamShareMillimes: 45_000n },
      { number: 'BS-2026-000002', careDate: '2026-06-18', totalMillimes: 30_000n, cnamShareMillimes: 30_000n },
    ]);
    await app.repository.transaction((tx) =>
      tx.saveAlert(
        alertRecord({
          id: '0190a000-0000-7000-8005-000000000001',
          patientId: AHMED,
          raisedAt: '2026-06-18T07:00:00Z',
          news2: { total: 7, risk: 'HIGH', spo2Scale: 'SCALE_1', components: [], redParameter: null, complete: true, computedAt: '2026-06-18T07:00:00Z' },
        }),
      ),
    );
  });

  it('aggregates the read model and the certified CNAM history by month (default: last 12 months)', async () => {
    const { body } = await app.gql(HISTORY, { token: await tokens.medecin(), variables: { id: AHMED, by: 'MONTH' } });

    expect(body.errors).toBeUndefined();
    const buckets = body.data.careHistory;
    expect(buckets).toHaveLength(12);
    expect(buckets[0].periodStart).toBe('2025-12-01');
    // The seeded follow-up of 2026-11-18 is after the range end (today).
    expect(buckets.at(-1)).toMatchObject({ periodStart: '2026-11-01', periodEnd: '2026-11-17', appointments: 0 });
    expect(buckets.find((b: any) => b.periodStart === '2026-02-01')).toMatchObject({
      careSheets: 1,
      totalMillimes: '45000',
      cnamShareMillimes: '45000',
    });
    expect(buckets.find((b: any) => b.periodStart === '2026-06-01')).toMatchObject({
      alerts: 1,
      careSheets: 1,
      averageNews2: 7,
      maxNews2: 7,
    });
    expect(app.hub.log.keysOf('searchCareSheets')).toEqual([[AHMED, '2025-12-01', '2026-11-17']]);
  });

  it('lets a patient read only their own history', async () => {
    const own = await app.gql(HISTORY, {
      token: await tokens.patient(AHMED),
      variables: { id: AHMED, by: 'WEEK', from: '2026-11-09', to: '2026-11-22' },
    });
    expect(own.body.data.careHistory).toHaveLength(2);

    const other = await app.gql(HISTORY, { token: await tokens.patient(AHMED), variables: { id: FATMA, by: 'MONTH' } });
    expect(other.body.data).toBeNull();
    expect(other.body.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(app.hub.log.count('searchCareSheets')).toBe(1);
  });

  it('reports an invalid range and an unavailable CNAM history', async () => {
    const token = await tokens.medecin();
    const reversed = await app.gql(HISTORY, { token, variables: { id: AHMED, by: 'DAY', from: '2026-11-17', to: '2026-11-01' } });
    expect(reversed.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');

    app.hub.down = true;
    const down = await app.gql(HISTORY, { token, variables: { id: AHMED, by: 'MONTH' } });
    expect(down.body.errors?.[0]?.extensions).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', datasource: 'integration-hub' });
  });
});
