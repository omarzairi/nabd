import { describe, expect, it } from 'vitest';
import { aggregateCareHistory, resolveHistoryRange, type CareHistoryInput } from '../../src/domain/care-history.js';
import { DomainError } from '../../src/domain/errors.js';
import { AHMED, alertRecord, interventionRecord } from '../fixtures.js';

const news2 = (total: number) => ({
  total,
  risk: 'HIGH' as const,
  spo2Scale: 'SCALE_1' as const,
  components: [],
  redParameter: null,
  complete: true,
  computedAt: '2026-11-17T10:20:30Z',
});

const input: CareHistoryInput = {
  alerts: [
    alertRecord({ id: 'a1', patientId: AHMED, raisedAt: '2026-09-03T08:00:00Z', news2: news2(5) }),
    alertRecord({ id: 'a2', patientId: AHMED, raisedAt: '2026-11-16T09:00:00Z', news2: news2(9) }),
    alertRecord({ id: 'a3', patientId: AHMED, raisedAt: '2026-11-17T09:00:00Z', news2: null }),
    alertRecord({ id: 'a0', patientId: AHMED, raisedAt: '2026-08-31T23:59:59Z', news2: news2(20) }), // out of range
  ],
  interventions: [interventionRecord({ id: 'i1', patientId: AHMED, startedAt: '2026-11-16T09:00:05Z' })],
  appointments: [
    {
      id: 'ap1',
      patientId: AHMED,
      practitionerId: null,
      start: '2026-10-05T08:00:00Z',
      end: '2026-10-05T08:30:00Z',
      status: 'COMPLETED',
      type: 'ROUTINE',
      mode: 'IN_PERSON',
      reason: null,
      interventionId: null,
    },
    {
      id: 'ap2',
      patientId: AHMED,
      practitionerId: null,
      start: '2026-10-06T08:00:00Z',
      end: '2026-10-06T08:30:00Z',
      status: 'CANCELLED',
      type: 'ROUTINE',
      mode: 'IN_PERSON',
      reason: null,
      interventionId: null,
    },
  ],
  careSheets: [
    { number: 'BS-2026-000101', careDate: '2026-11-16', totalMillimes: 2_500_000_000n, cnamShareMillimes: 2_000_000_000n },
    { number: 'BS-2026-000102', careDate: '2026-11-17', totalMillimes: 1_000_000_000n, cnamShareMillimes: 800_000_000n },
    { number: 'BS-2026-000002', careDate: '2026-06-18', totalMillimes: 30_000n, cnamShareMillimes: 30_000n }, // out of range
  ],
};

describe('care history aggregation', () => {
  it('groups by calendar month, clipped to the requested range', () => {
    const buckets = aggregateCareHistory(input, 'MONTH', { from: '2026-09-01', to: '2026-11-17' });

    expect(buckets.map((b) => [b.periodStart, b.periodEnd])).toEqual([
      ['2026-09-01', '2026-09-30'],
      ['2026-10-01', '2026-10-31'],
      ['2026-11-01', '2026-11-17'],
    ]);
    expect(buckets[0]).toMatchObject({ alerts: 1, interventions: 0, appointments: 0, averageNews2: 5, maxNews2: 5 });
    expect(buckets[1]).toMatchObject({ alerts: 0, appointments: 1, careSheets: 0, averageNews2: null, maxNews2: null });
    expect(buckets[2]).toMatchObject({
      alerts: 2,
      interventions: 1,
      careSheets: 2,
      totalMillimes: 3_500_000_000n, // beyond the 32-bit Int range: Millimes scalar
      cnamShareMillimes: 2_800_000_000n,
      averageNews2: 9,
      maxNews2: 9,
    });
  });

  it('groups by ISO week (Monday to Sunday)', () => {
    const buckets = aggregateCareHistory(input, 'WEEK', { from: '2026-11-09', to: '2026-11-22' });
    expect(buckets.map((b) => [b.periodStart, b.periodEnd, b.alerts])).toEqual([
      ['2026-11-09', '2026-11-15', 0],
      ['2026-11-16', '2026-11-22', 2],
    ]);
  });

  it('groups by day and averages the NEWS2 scores of the period', () => {
    const buckets = aggregateCareHistory(
      { ...input, alerts: [...input.alerts, alertRecord({ id: 'a4', patientId: AHMED, raisedAt: '2026-11-16T22:00:00Z', news2: news2(6) })] },
      'DAY',
      { from: '2026-11-15', to: '2026-11-17' },
    );
    expect(buckets.map((b) => [b.periodStart, b.alerts, b.averageNews2, b.maxNews2])).toEqual([
      ['2026-11-15', 0, null, null],
      ['2026-11-16', 2, 7.5, 9],
      ['2026-11-17', 1, null, null],
    ]);
  });

  it('defaults to the last 12 calendar months and validates the range', () => {
    expect(resolveHistoryRange(null, null, new Date('2026-11-17T10:00:00Z'))).toEqual({ from: '2025-12-01', to: '2026-11-17' });
    expect(resolveHistoryRange('2026-01-01', null, new Date('2026-11-17T10:00:00Z'))).toEqual({ from: '2026-01-01', to: '2026-11-17' });
    expect(() => resolveHistoryRange('2026-11-18', '2026-11-17', new Date())).toThrow(DomainError);
    expect(() => aggregateCareHistory(input, 'DAY', { from: '2020-01-01', to: '2026-11-17' })).toThrow(/périodes/);
  });
});
