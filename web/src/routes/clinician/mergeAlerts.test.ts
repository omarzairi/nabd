import { describe, expect, it } from 'vitest';

import { mergeAlerts } from './mergeAlerts';
import type { AlertView } from '@/api/grpc/telemetry';

const alert = (id: string, raisedAt: string, extra: Partial<AlertView> = {}): AlertView => ({
  id,
  patientId: 'p1',
  type: 'TACHYCARDIA',
  risk: 'MEDIUM',
  status: 'ACTIVE',
  message: 'm',
  raisedAt,
  ...extra,
});

const names = new Map([['p1', 'Fatma Trabelsi']]);
const T0 = '2026-11-17T10:00:00.000Z';
const T1 = '2026-11-17T10:05:00.000Z';
const T2 = '2026-11-17T10:10:00.000Z';

describe('mergeAlerts', () => {
  it('shows an acknowledgement made elsewhere once the history is refreshed', () => {
    const live = [alert('a', T0, { patientName: 'Fatma Trabelsi', interventionId: 'i1' })];
    const history = { alerts: [alert('a', T0, { status: 'ACKNOWLEDGED' })], fetchedAt: Date.parse(T1) };
    expect(mergeAlerts(live, history, names, 10)).toEqual([
      alert('a', T0, { status: 'ACKNOWLEDGED', patientName: 'Fatma Trabelsi', interventionId: 'i1' }),
    ]);
  });

  it('drops a live alert that a later snapshot no longer lists (resolved)', () => {
    const live = [alert('a', T0)];
    expect(mergeAlerts(live, { alerts: [], fetchedAt: Date.parse(T1) }, names, 10)).toEqual([]);
  });

  it('keeps a live alert raised after the last snapshot', () => {
    const live = [alert('b', T2)];
    const merged = mergeAlerts(live, { alerts: [alert('a', T0)], fetchedAt: Date.parse(T1) }, names, 10);
    expect(merged.map((entry) => entry.id)).toEqual(['b', 'a']);
  });

  it('keeps every live alert while the history is unavailable', () => {
    expect(mergeAlerts([alert('a', T0)], undefined, names, 10)).toHaveLength(1);
  });

  it('names patients of gRPC alerts, sorts most recent first and caps the list', () => {
    const history = { alerts: [alert('a', T0), alert('b', T1), alert('c', T2)], fetchedAt: Date.parse(T2) };
    const merged = mergeAlerts([], history, names, 2);
    expect(merged.map((entry) => entry.id)).toEqual(['c', 'b']);
    expect(merged[0]?.patientName).toBe('Fatma Trabelsi');
  });
});
