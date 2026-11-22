import { monitoring, toApiError } from '@/api/grpc/telemetry';
import { ApiError } from '@/api/problem';
import { ai } from '@/api/rest/ai';
import { hub } from '@/api/rest/hub';
import { rawExchange } from '@/api/rest/http';
import { portal } from '@/api/rest/portal';
import { simulator } from '@/api/rest/simulator';
import { session } from '@/auth/session';
import { config, endpoints } from '@/config';
import { DEMO_PATIENTS } from '@/lib/demoData';

/**
 * Reachability probes of the platform, run from the browser through the gateway — one per service, each in
 * the protocol that service speaks. A service that answers, even with a refusal (403, NOT_FOUND), is up;
 * a gateway error (502/503/504), a gRPC UNAVAILABLE or a network failure means it is down.
 */
export type ProbeState = 'up' | 'degraded' | 'down';

export interface ProbeResult {
  state: ProbeState;
  latencyMs: number;
  /** Short technical detail, e.g. `HTTP 200`, `gRPC NOT_FOUND`, `checks: kafka DOWN`. */
  detail: string;
}

export interface Probe {
  id: 'keycloak' | 'portal' | 'dashboard' | 'telemetry' | 'hub' | 'ai' | 'simulator' | 'cnam';
  protocol: string;
  /** Path called behind the gateway, shown as-is. */
  target: string;
  run: () => Promise<Omit<ProbeResult, 'latencyMs'>>;
}

const DOWN_STATUSES = new Set([502, 503, 504]);
const DOWN_GRPC = new Set(['UNAVAILABLE', 'UNKNOWN', 'DEADLINE_EXCEEDED', 'UNIMPLEMENTED']);

/** Classifies the failure of a typed call: an application-level refusal still proves the service is alive. */
export function classifyFailure(error: unknown): Omit<ProbeResult, 'latencyMs'> {
  if (error instanceof ApiError) {
    if (error.kind === 'http' && error.status !== undefined) {
      return { state: DOWN_STATUSES.has(error.status) ? 'down' : 'up', detail: `HTTP ${error.status}` };
    }
    if (error.kind === 'grpc' && error.code) {
      return { state: DOWN_GRPC.has(error.code) ? 'down' : 'up', detail: `gRPC ${error.code}` };
    }
  }
  return { state: 'down', detail: error instanceof Error ? error.message : 'unreachable' };
}

const fromStatus = (status: number): Omit<ProbeResult, 'latencyMs'> => ({
  state: DOWN_STATUSES.has(status) || status === 0 ? 'down' : 'up',
  detail: `HTTP ${status}`,
});

type Health = { status: 'UP' | 'DOWN'; checks?: Record<string, 'UP' | 'DOWN'> };

const fromHealth = (health: Health): Omit<ProbeResult, 'latencyMs'> => {
  const failing = Object.entries(health.checks ?? {})
    .filter(([, state]) => state === 'DOWN')
    .map(([name]) => name);
  if (health.status === 'UP' && failing.length === 0) return { state: 'up', detail: 'UP' };
  return { state: 'degraded', detail: failing.length > 0 ? `DOWN: ${failing.join(', ')}` : health.status };
};

const typed = async (call: () => Promise<Omit<ProbeResult, 'latencyMs'>>): Promise<Omit<ProbeResult, 'latencyMs'>> => {
  try {
    return await call();
  } catch (error) {
    return classifyFailure(error);
  }
};

export const PROBES: readonly Probe[] = [
  {
    id: 'keycloak',
    protocol: 'OIDC',
    target: '/auth/realms/nabd/.well-known/openid-configuration',
    run: async () => fromStatus((await fetch(`${config.oidcAuthority}/.well-known/openid-configuration`)).status),
  },
  {
    id: 'portal',
    protocol: 'REST',
    target: '/api/portal/v1/practitioners',
    run: () => typed(async () => ({ state: 'up', detail: `HTTP 200 (${(await portal.listPractitioners()).length})` })),
  },
  {
    id: 'dashboard',
    protocol: 'GraphQL',
    target: '/api/graphql',
    run: async () => {
      const response = await fetch(endpoints.graphql, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...session.authorization() },
        body: JSON.stringify({ query: '{ __typename }' }),
      });
      return fromStatus(response.status);
    },
  },
  {
    id: 'telemetry',
    protocol: 'gRPC-Web',
    target: '/api/telemetry/nabd.telemetry.v1.MonitoringService/GetVitalsWindow',
    run: () =>
      typed(async () => {
        try {
          await monitoring.getVitalsWindow({ patientId: DEMO_PATIENTS[0]?.id ?? '', window: { seconds: 60n, nanos: 0 } });
          return { state: 'up', detail: 'gRPC OK' };
        } catch (error) {
          throw toApiError(error);
        }
      }),
  },
  { id: 'hub', protocol: 'REST / FHIR', target: '/api/hub/health/ready', run: () => typed(async () => fromHealth(await hub.readiness())) },
  { id: 'ai', protocol: 'REST', target: '/api/ai/health/ready', run: () => typed(async () => fromHealth(await ai.readiness())) },
  {
    id: 'simulator',
    protocol: 'REST',
    target: '/api/simulator/health/ready',
    run: () => typed(async () => fromHealth(await simulator.readiness())),
  },
  {
    id: 'cnam',
    protocol: 'SOAP',
    target: '/soap/cnam.wsdl',
    run: async () => fromStatus((await rawExchange(endpoints.wsdl, { method: 'GET' })).status),
  },
];

/** Runs a probe and measures it; never rejects. */
export async function runProbe(probe: Probe): Promise<ProbeResult> {
  const startedAt = performance.now();
  let outcome: Omit<ProbeResult, 'latencyMs'>;
  try {
    outcome = await probe.run();
  } catch (error) {
    outcome = classifyFailure(error);
  }
  return { ...outcome, latencyMs: Math.round(performance.now() - startedAt) };
}
