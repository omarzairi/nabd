import type { CalendarDate } from './model.js';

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
