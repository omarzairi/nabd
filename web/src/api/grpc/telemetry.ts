import { timestampDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError, createClient, type Client, type Interceptor, type Transport } from '@connectrpc/connect';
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

export type MonitoringClient = Client<typeof MonitoringService>;
export type AlertClient = Client<typeof AlertService>;

/** Builds the two telemetry clients on a transport (gRPC-Web in the browser, an in-process router in tests). */
export function createTelemetryClients(transport: Transport): { monitoring: MonitoringClient; alerts: AlertClient } {
  return { monitoring: createClient(MonitoringService, transport), alerts: createClient(AlertService, transport) };
}

export const { monitoring, alerts } = createTelemetryClients(
  createGrpcWebTransport({ baseUrl: endpoints.telemetry, interceptors: [bearer] }),
);

/**
 * Converts whatever a gRPC call threw into the client's error model. An UNAUTHENTICATED status also ends the
 * client session, exactly like an HTTP 401 on the REST and GraphQL clients (streams fail while being read, so
 * this cannot live in a request interceptor).
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ConnectError) {
    // A failed `fetch` (gateway down, CORS) surfaces as UNKNOWN with a TypeError cause: that is a network problem.
    if (error.cause instanceof TypeError) return new ApiError({ kind: 'network', message: error.rawMessage });
    if (error.code === Code.Unauthenticated) session.notifyUnauthorized();
    return errorFromGrpc({ code: error.code, rawMessage: error.rawMessage });
  }
  return new ApiError({ kind: 'network', message: error instanceof Error ? error.message : 'gRPC transport error' });
}

// --- Protobuf enums → the string names shared with the GraphQL and REST contracts ----------------------------------
// protobuf-es strips the proto prefix (`VITAL_TYPE_HEART_RATE` → `VitalType.HEART_RATE`). The lookups below are
// exhaustive records keyed by the generated enums: adding a member to the proto is a compile error here.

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

const VITAL_KEY: Record<VitalType, VitalKey | undefined> = {
  [VitalType.UNSPECIFIED]: undefined,
  [VitalType.HEART_RATE]: 'HEART_RATE',
  [VitalType.RESPIRATORY_RATE]: 'RESPIRATORY_RATE',
  [VitalType.SPO2]: 'SPO2',
  [VitalType.SYSTOLIC_BP]: 'SYSTOLIC_BP',
  [VitalType.DIASTOLIC_BP]: 'DIASTOLIC_BP',
  [VitalType.TEMPERATURE]: 'TEMPERATURE',
  [VitalType.BLOOD_GLUCOSE]: 'BLOOD_GLUCOSE',
};

export type RiskKey = 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';

const RISK_KEY: Record<RiskLevel, RiskKey | undefined> = {
  [RiskLevel.UNSPECIFIED]: undefined,
  [RiskLevel.LOW]: 'LOW',
  [RiskLevel.LOW_MEDIUM]: 'LOW_MEDIUM',
  [RiskLevel.MEDIUM]: 'MEDIUM',
  [RiskLevel.HIGH]: 'HIGH',
};

export type News2ParameterKey =
  | 'RESPIRATORY_RATE'
  | 'SPO2'
  | 'SUPPLEMENTAL_OXYGEN'
  | 'SYSTOLIC_BP'
  | 'PULSE'
  | 'CONSCIOUSNESS'
  | 'TEMPERATURE';

const NEWS2_PARAMETER_KEY: Record<News2Parameter, News2ParameterKey | undefined> = {
  [News2Parameter.UNSPECIFIED]: undefined,
  [News2Parameter.RESPIRATORY_RATE]: 'RESPIRATORY_RATE',
  [News2Parameter.SPO2]: 'SPO2',
  [News2Parameter.SUPPLEMENTAL_OXYGEN]: 'SUPPLEMENTAL_OXYGEN',
  [News2Parameter.SYSTOLIC_BP]: 'SYSTOLIC_BP',
  [News2Parameter.PULSE]: 'PULSE',
  [News2Parameter.CONSCIOUSNESS]: 'CONSCIOUSNESS',
  [News2Parameter.TEMPERATURE]: 'TEMPERATURE',
};

const SPO2_SCALE_KEY: Record<Spo2Scale, 'SCALE_1' | 'SCALE_2' | undefined> = {
  [Spo2Scale.UNSPECIFIED]: undefined,
  [Spo2Scale.SCALE_1]: 'SCALE_1',
  [Spo2Scale.SCALE_2]: 'SCALE_2',
};

export type AlertTypeKey =
  | 'UNSPECIFIED'
  | 'TACHYCARDIA'
  | 'BRADYCARDIA'
  | 'HYPOXEMIA'
  | 'RESPIRATORY_DISTRESS'
  | 'FALL'
  | 'SUSPECTED_CARDIAC_EVENT'
  | 'NEWS2_THRESHOLD';

const ALERT_TYPE_KEY: Record<AlertType, AlertTypeKey> = {
  [AlertType.UNSPECIFIED]: 'UNSPECIFIED',
  [AlertType.TACHYCARDIA]: 'TACHYCARDIA',
  [AlertType.BRADYCARDIA]: 'BRADYCARDIA',
  [AlertType.HYPOXEMIA]: 'HYPOXEMIA',
  [AlertType.RESPIRATORY_DISTRESS]: 'RESPIRATORY_DISTRESS',
  [AlertType.FALL]: 'FALL',
  [AlertType.SUSPECTED_CARDIAC_EVENT]: 'SUSPECTED_CARDIAC_EVENT',
  [AlertType.NEWS2_THRESHOLD]: 'NEWS2_THRESHOLD',
};

export type AlertStatusKey = 'UNSPECIFIED' | 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';

const ALERT_STATUS_KEY: Record<AlertStatus, AlertStatusKey> = {
  [AlertStatus.UNSPECIFIED]: 'UNSPECIFIED',
  [AlertStatus.ACTIVE]: 'ACTIVE',
  [AlertStatus.ACKNOWLEDGED]: 'ACKNOWLEDGED',
  [AlertStatus.RESOLVED]: 'RESOLVED',
};

// Enum values come off the wire: a newer server may send a number this client does not know yet, hence the
// `as … | undefined` on lookups that TypeScript believes total.
const lookup = <K extends number, V>(table: Record<K, V>, value: K): V | undefined => (table as Partial<Record<number, V>>)[value];

export const vitalKey = (type: VitalType): VitalKey | undefined => lookup(VITAL_KEY, type);
export const riskKey = (risk: RiskLevel): RiskKey | undefined => lookup(RISK_KEY, risk);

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
  redParameter: News2ParameterKey | null;
  complete: boolean;
  computedAt: string | null;
  monitoringFrequency?: string | null;
  components: { parameter: News2ParameterKey; value: number; points: number }[];
}

export function news2View(score: News2Score): News2View {
  return {
    total: score.total,
    risk: riskKey(score.risk) ?? null,
    spo2Scale: lookup(SPO2_SCALE_KEY, score.spo2Scale) ?? null,
    redParameter: score.redParameter === undefined ? null : (lookup(NEWS2_PARAMETER_KEY, score.redParameter) ?? null),
    complete: score.complete,
    computedAt: score.computedAt ? timestampDate(score.computedAt).toISOString() : null,
    // A component whose parameter this client cannot name is left out rather than shown under a made-up label.
    components: score.components.flatMap((component) => {
      const parameter = lookup(NEWS2_PARAMETER_KEY, component.parameter);
      return parameter ? [{ parameter, value: component.value, points: component.points }] : [];
    }),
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
    type: lookup(ALERT_TYPE_KEY, alert.type) ?? 'UNSPECIFIED',
    risk: riskKey(alert.risk) ?? null,
    status: lookup(ALERT_STATUS_KEY, alert.status) ?? 'UNSPECIFIED',
    message: alert.message,
    raisedAt: alert.raisedAt ? timestampDate(alert.raisedAt).toISOString() : new Date().toISOString(),
  };
}

export { AlertStatus };
