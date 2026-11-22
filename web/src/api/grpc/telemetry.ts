import { timestampDate } from '@bufbuild/protobuf/wkt';
import { ConnectError, createClient, type Interceptor } from '@connectrpc/connect';
import { createGrpcWebTransport } from '@connectrpc/connect-web';

import {
  AlertService,
  AlertStatus,
  AlertType,
  MonitoringService,
  News2Parameter,
  RiskLevel,
  Spo2Scale,
  VitalType,
  type Alert,
  type News2Score,
  type VitalSample,
} from './generated/nabd/telemetry/v1/telemetry_pb';
import { ApiError, errorFromGrpc } from '@/api/problem';
import { session } from '@/auth/session';
import { endpoints } from '@/config';

/**
 * gRPC-Web client of the telemetry service. The browser speaks gRPC-Web (binary) to the gateway, which
 * translates to native gRPC: `/api/telemetry/nabd.telemetry.v1.MonitoringService/WatchVitals`.
 */
const bearer: Interceptor = (next) => (request) => {
  const token = session.accessToken();
  if (token) request.header.set('Authorization', `Bearer ${token}`);
  return next(request);
};

const transport = createGrpcWebTransport({ baseUrl: endpoints.telemetry, interceptors: [bearer] });

export const monitoring = createClient(MonitoringService, transport);
export const alerts = createClient(AlertService, transport);

/** Converts whatever a gRPC call threw into the client's error model. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ConnectError) {
    // A failed `fetch` (gateway down, CORS) surfaces as UNKNOWN with a TypeError cause: that is a network problem.
    if (error.cause instanceof TypeError) return new ApiError({ kind: 'network', message: error.rawMessage });
    return errorFromGrpc({ code: error.code, rawMessage: error.rawMessage });
  }
  return new ApiError({ kind: 'network', message: error instanceof Error ? error.message : 'gRPC transport error' });
}

// --- Protobuf enums → the string names shared with the GraphQL and REST contracts ----------------------------------

export const VITAL_KEYS = [
  'HEART_RATE',
  'RESPIRATORY_RATE',
  'SPO2',
  'SYSTOLIC_BP',
  'DIASTOLIC_BP',
  'TEMPERATURE',
  'BLOOD_GLUCOSE',
] as const;
export type VitalKey = (typeof VITAL_KEYS)[number];

const stripPrefix = (name: string | undefined, prefix: string): string | undefined =>
  name?.startsWith(prefix) ? name.slice(prefix.length) : undefined;

export const vitalKey = (type: VitalType): VitalKey | undefined => {
  const key = stripPrefix(VitalType[type], 'VITAL_TYPE_');
  return (VITAL_KEYS as readonly string[]).includes(key ?? '') ? (key as VitalKey) : undefined;
};

export type RiskKey = 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';
export const riskKey = (risk: RiskLevel): RiskKey | undefined => {
  const key = stripPrefix(RiskLevel[risk], 'RISK_LEVEL_');
  return key && key !== 'UNSPECIFIED' ? (key as RiskKey) : undefined;
};

/** Plain view of a vital sample, decoupled from the generated message. */
export interface VitalPoint {
  type: VitalKey;
  value: number;
  unit: string;
  /** Epoch seconds (uPlot's time unit). */
  at: number;
}

export function vitalPoint(sample: VitalSample): VitalPoint | null {
  const type = vitalKey(sample.type);
  if (!type) return null;
  const at = sample.effectiveAt ? timestampDate(sample.effectiveAt).getTime() / 1000 : Date.now() / 1000;
  return { type, value: sample.value, unit: sample.unit, at };
}

export interface News2View {
  total: number;
  risk: RiskKey | null;
  spo2Scale: 'SCALE_1' | 'SCALE_2' | null;
  redParameter: string | null;
  complete: boolean;
  computedAt: string | null;
  monitoringFrequency?: string | null;
  components: { parameter: string; value: number; points: number }[];
}

export function news2View(score: News2Score): News2View {
  return {
    total: score.total,
    risk: riskKey(score.risk) ?? null,
    spo2Scale: score.spo2Scale === Spo2Scale.SCALE_2 ? 'SCALE_2' : score.spo2Scale === Spo2Scale.SCALE_1 ? 'SCALE_1' : null,
    redParameter: score.redParameter === undefined ? null : (stripPrefix(News2Parameter[score.redParameter], 'NEWS2_PARAMETER_') ?? null),
    complete: score.complete,
    computedAt: score.computedAt ? timestampDate(score.computedAt).toISOString() : null,
    components: score.components.map((component) => ({
      parameter: stripPrefix(News2Parameter[component.parameter], 'NEWS2_PARAMETER_') ?? 'UNSPECIFIED',
      value: component.value,
      points: component.points,
    })),
  };
}

/** Alert as shown in the feed, whatever its source (gRPC history or GraphQL SSE). */
export interface AlertView {
  id: string;
  patientId: string;
  patientName?: string;
  type: string;
  risk: RiskKey | null;
  status: string;
  message: string;
  raisedAt: string;
  interventionId?: string;
}

export function alertView(alert: Alert): AlertView {
  return {
    id: alert.alertId,
    patientId: alert.patientId,
    type: stripPrefix(AlertType[alert.type], 'ALERT_TYPE_') ?? 'NEWS2_THRESHOLD',
    risk: riskKey(alert.risk) ?? null,
    status: stripPrefix(AlertStatus[alert.status], 'ALERT_STATUS_') ?? 'ACTIVE',
    message: alert.message,
    raisedAt: alert.raisedAt ? timestampDate(alert.raisedAt).toISOString() : new Date().toISOString(),
  };
}

export { AlertStatus };
