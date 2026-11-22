import { DomainError } from './errors.js';
import type { AlertRecord, AppointmentRecord, CalendarDate, CareSheetRecord, InterventionRecord } from './model.js';

export type CareHistoryGranularity = 'DAY' | 'WEEK' | 'MONTH';

/** One aggregation period of `Query.careHistory` (amounts in millimes, 64-bit). */
export interface CareHistoryBucketRecord {
  periodStart: CalendarDate;
  periodEnd: CalendarDate;
  alerts: number;
  interventions: number;
  appointments: number;
  careSheets: number;
  totalMillimes: bigint;
  cnamShareMillimes: bigint;
  averageNews2: number | null;
  maxNews2: number | null;
}

export interface CareHistoryInput {
  alerts: readonly AlertRecord[];
  interventions: readonly InterventionRecord[];
  appointments: readonly AppointmentRecord[];
  careSheets: readonly CareSheetRecord[];
}

export interface DateRange {
  from: CalendarDate;
  to: CalendarDate;
}

/** Upper bound on the number of periods of one answer (a DAY history is capped to about a year). */
export const MAX_BUCKETS = 400;
const DAY_MS = 86_400_000;

const toDate = (day: CalendarDate): Date => new Date(`${day}T00:00:00Z`);
const toDay = (date: Date): CalendarDate => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY_MS);

/** Natural period containing `date`: the day, the ISO week (Monday–Sunday) or the calendar month. */
function periodOf(date: Date, granularity: CareHistoryGranularity): { start: Date; end: Date } {
  if (granularity === 'DAY') return { start: date, end: date };
  if (granularity === 'WEEK') {
    const monday = addDays(date, -((date.getUTCDay() + 6) % 7));
    return { start: monday, end: addDays(monday, 6) };
  }
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { start, end };
}

/** Default range: the last 12 calendar months, current month included; `from` must not be after `to`. */
export function resolveHistoryRange(
  from: CalendarDate | null | undefined,
  to: CalendarDate | null | undefined,
  now: Date,
): DateRange {
  const end = to ?? toDay(now);
  const endDate = toDate(end);
  const start = from ?? toDay(new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() - 11, 1)));
  if (start > end) throw new DomainError('BAD_USER_INPUT', '« from » doit précéder « to ».');
  return { from: start, to: end };
}

interface Accumulator {
  bucket: CareHistoryBucketRecord;
  news2Sum: number;
  news2Count: number;
}

/**
 * On-demand aggregation of a patient's care history (pure): alerts (and their NEWS2), interventions, appointments
 * not cancelled, and certified care sheets, grouped by period and clipped to the requested range.
 */
export function aggregateCareHistory(
  input: CareHistoryInput,
  granularity: CareHistoryGranularity,
  range: DateRange,
): CareHistoryBucketRecord[] {
  const accumulators: Accumulator[] = [];
  const byStart = new Map<CalendarDate, Accumulator>();
  const last = toDate(range.to);
  for (let cursor = toDate(range.from); cursor <= last; ) {
    const period = periodOf(cursor, granularity);
    const periodStart = toDay(period.start < toDate(range.from) ? toDate(range.from) : period.start);
    const periodEnd = toDay(period.end > last ? last : period.end);
    const accumulator: Accumulator = {
      bucket: {
        periodStart,
        periodEnd,
        alerts: 0,
        interventions: 0,
        appointments: 0,
        careSheets: 0,
        totalMillimes: 0n,
        cnamShareMillimes: 0n,
        averageNews2: null,
        maxNews2: null,
      },
      news2Sum: 0,
      news2Count: 0,
    };
    accumulators.push(accumulator);
    byStart.set(toDay(period.start), accumulator);
    if (accumulators.length > MAX_BUCKETS) {
      throw new DomainError('BAD_USER_INPUT', `Trop de périodes demandées (maximum ${MAX_BUCKETS}) : élargir « groupBy ».`);
    }
    cursor = addDays(period.end, 1);
  }

  const bucketOf = (day: CalendarDate): Accumulator | undefined => {
    if (day < range.from || day > range.to) return undefined;
    return byStart.get(toDay(periodOf(toDate(day), granularity).start));
  };

  for (const alert of input.alerts) {
    const accumulator = bucketOf(alert.raisedAt.slice(0, 10));
    if (!accumulator) continue;
    accumulator.bucket.alerts += 1;
    if (alert.news2) {
      accumulator.news2Sum += alert.news2.total;
      accumulator.news2Count += 1;
      accumulator.bucket.maxNews2 = Math.max(accumulator.bucket.maxNews2 ?? 0, alert.news2.total);
    }
  }
  for (const intervention of input.interventions) {
    const accumulator = bucketOf(intervention.startedAt.slice(0, 10));
    if (accumulator) accumulator.bucket.interventions += 1;
  }
  for (const appointment of input.appointments) {
    if (appointment.status === 'CANCELLED') continue;
    const accumulator = bucketOf(appointment.start.slice(0, 10));
    if (accumulator) accumulator.bucket.appointments += 1;
  }
  for (const sheet of input.careSheets) {
    const accumulator = bucketOf(sheet.careDate);
    if (!accumulator) continue;
    accumulator.bucket.careSheets += 1;
    accumulator.bucket.totalMillimes += sheet.totalMillimes;
    accumulator.bucket.cnamShareMillimes += sheet.cnamShareMillimes;
  }

  return accumulators.map(({ bucket, news2Sum, news2Count }) => ({
    ...bucket,
    averageNews2: news2Count === 0 ? null : Math.round((news2Sum / news2Count) * 100) / 100,
  }));
}
