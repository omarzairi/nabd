import type { AlertView } from '@/api/grpc/telemetry';

export interface AlertHistory {
  /** Active and acknowledged alerts as last read from the telemetry service. */
  alerts: readonly AlertView[];
  /** When that snapshot was read (epoch milliseconds). */
  fetchedAt: number;
}

/**
 * Merges the live alerts (SSE, state at the time they were raised) with the periodically refreshed history
 * (gRPC, current state):
 *  - for an alert present in both, the history wins — it reflects acknowledgements made elsewhere;
 *  - a live alert missing from a snapshot taken after it was raised has left the active set (resolved): dropped;
 *  - a live alert raised after the snapshot is kept until the next refresh;
 *  - without any snapshot (history unavailable), live alerts are all kept.
 */
export function mergeAlerts(
  live: readonly AlertView[],
  history: AlertHistory | undefined,
  nameOf: ReadonlyMap<string, string>,
  limit: number,
): AlertView[] {
  const byId = new Map<string, AlertView>();
  for (const alert of history?.alerts ?? []) byId.set(alert.id, alert);

  for (const alert of live) {
    const current = byId.get(alert.id);
    if (current) {
      // Keep the fresher state, and the details only the subscription carries (patient name, intervention).
      byId.set(alert.id, { ...alert, status: current.status });
    } else if (!history || new Date(alert.raisedAt).getTime() >= history.fetchedAt) {
      byId.set(alert.id, alert);
    }
  }

  return [...byId.values()]
    .map((alert) => (alert.patientName ? alert : { ...alert, patientName: nameOf.get(alert.patientId) }))
    .sort((a, b) => b.raisedAt.localeCompare(a.raisedAt))
    .slice(0, limit);
}
