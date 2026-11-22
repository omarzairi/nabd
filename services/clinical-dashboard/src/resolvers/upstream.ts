import type { Datasource, GraphQLContext } from './context.js';

/**
 * Graceful degradation of an upstream-backed field: when the datasource fails, the field falls back (null or empty
 * list) and the operation reports `UPSTREAM_UNAVAILABLE` for that datasource (partial data, spec §10).
 */
export async function orDegraded<T, F>(
  context: GraphQLContext,
  datasource: Datasource,
  load: () => Promise<T>,
  fallback: F,
): Promise<T | F> {
  try {
    return await load();
  } catch {
    context.degraded.add(datasource);
    return fallback;
  }
}
