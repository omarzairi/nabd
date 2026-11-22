import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AlertSchema,
  AlertStatus,
  AlertType,
  MonitoringService,
  News2Parameter,
  News2ScoreSchema,
  RiskLevel,
  Spo2Scale,
  VitalSampleSchema,
  VitalType,
} from './generated/nabd/telemetry/v1/telemetry_pb';
import { VITAL_KEYS, alertView, createTelemetryClients, news2View, riskKey, toApiError, vitalKey, vitalPoint } from './telemetry';
import { session } from '@/auth/session';

const PATIENT = '0190a000-0000-7000-8000-000000000002';
const at = new Date('2026-11-17T10:20:42Z');

describe('vitalPoint', () => {
  it('converts a generated VitalSample to the shared vital name, value, unit and epoch seconds', () => {
    const sample = create(VitalSampleSchema, {
      patientId: PATIENT,
      deviceId: 'NBD-DEV-0002',
      type: VitalType.HEART_RATE,
      loincCode: '8867-4',
      value: 118,
      unit: '/min',
      effectiveAt: timestampFromDate(at),
    });
    expect(vitalPoint(sample)).toEqual({ type: 'HEART_RATE', value: 118, unit: '/min', at: at.getTime() / 1000 });
  });

  it('maps every defined vital type to the name used by the GraphQL and REST contracts', () => {
    const mapped = [
      VitalType.HEART_RATE,
      VitalType.RESPIRATORY_RATE,
      VitalType.SPO2,
      VitalType.SYSTOLIC_BP,
      VitalType.DIASTOLIC_BP,
      VitalType.TEMPERATURE,
      VitalType.BLOOD_GLUCOSE,
    ].map(vitalKey);
    expect(mapped).toEqual([...VITAL_KEYS]);
  });

  it('ignores a sample of unspecified type', () => {
    expect(vitalPoint(create(VitalSampleSchema, { type: VitalType.UNSPECIFIED, value: 1 }))).toBeNull();
  });
});

describe('riskKey', () => {
  it('maps the four risk bands and nothing else', () => {
    expect([RiskLevel.LOW, RiskLevel.LOW_MEDIUM, RiskLevel.MEDIUM, RiskLevel.HIGH].map(riskKey)).toEqual(['LOW', 'LOW_MEDIUM', 'MEDIUM', 'HIGH']);
    expect(riskKey(RiskLevel.UNSPECIFIED)).toBeUndefined();
  });
});

describe('news2View', () => {
  it('names every component parameter, the red parameter, the risk and the SpO2 scale', () => {
    const score = create(News2ScoreSchema, {
      total: 9,
      risk: RiskLevel.HIGH,
      spo2Scale: Spo2Scale.SCALE_2,
      redParameter: News2Parameter.RESPIRATORY_RATE,
      complete: true,
      computedAt: timestampFromDate(at),
      components: [
        { parameter: News2Parameter.RESPIRATORY_RATE, value: 27, points: 3 },
        { parameter: News2Parameter.SPO2, value: 84, points: 2 },
        { parameter: News2Parameter.SUPPLEMENTAL_OXYGEN, value: 0, points: 0 },
        { parameter: News2Parameter.SYSTOLIC_BP, value: 104, points: 1 },
        { parameter: News2Parameter.PULSE, value: 118, points: 2 },
        { parameter: News2Parameter.CONSCIOUSNESS, value: 0, points: 0 },
        { parameter: News2Parameter.TEMPERATURE, value: 38.2, points: 1 },
      ],
    });
    const view = news2View(score);
    expect(view).toMatchObject({ total: 9, risk: 'HIGH', spo2Scale: 'SCALE_2', redParameter: 'RESPIRATORY_RATE', complete: true, computedAt: at.toISOString() });
    expect(view.components.map((component) => component.parameter)).toEqual([
      'RESPIRATORY_RATE',
      'SPO2',
      'SUPPLEMENTAL_OXYGEN',
      'SYSTOLIC_BP',
      'PULSE',
      'CONSCIOUSNESS',
      'TEMPERATURE',
    ]);
    expect(view.components[0]).toEqual({ parameter: 'RESPIRATORY_RATE', value: 27, points: 3 });
  });

  it('has no red parameter and no scale when the service sends none', () => {
    const view = news2View(create(News2ScoreSchema, { total: 1, risk: RiskLevel.LOW }));
    expect(view.redParameter).toBeNull();
    expect(view.spo2Scale).toBeNull();
    expect(view.risk).toBe('LOW');
  });

  it('drops components whose parameter is unspecified instead of inventing a row', () => {
    const view = news2View(create(News2ScoreSchema, { components: [{ parameter: News2Parameter.UNSPECIFIED, value: 1, points: 1 }] }));
    expect(view.components).toEqual([]);
  });
});

describe('alertView', () => {
  it('keeps the real type, risk and status of a gRPC alert', () => {
    const alert = create(AlertSchema, {
      alertId: 'a1',
      patientId: PATIENT,
      type: AlertType.RESPIRATORY_DISTRESS,
      risk: RiskLevel.HIGH,
      status: AlertStatus.ACKNOWLEDGED,
      message: 'NEWS2 = 9 (risque élevé)',
      raisedAt: timestampFromDate(at),
    });
    expect(alertView(alert)).toEqual({
      id: 'a1',
      patientId: PATIENT,
      type: 'RESPIRATORY_DISTRESS',
      risk: 'HIGH',
      status: 'ACKNOWLEDGED',
      message: 'NEWS2 = 9 (risque élevé)',
      raisedAt: at.toISOString(),
    });
  });

  it.each([
    [AlertType.TACHYCARDIA, 'TACHYCARDIA'],
    [AlertType.BRADYCARDIA, 'BRADYCARDIA'],
    [AlertType.HYPOXEMIA, 'HYPOXEMIA'],
    [AlertType.FALL, 'FALL'],
    [AlertType.SUSPECTED_CARDIAC_EVENT, 'SUSPECTED_CARDIAC_EVENT'],
    [AlertType.NEWS2_THRESHOLD, 'NEWS2_THRESHOLD'],
  ])('maps alert type %s to %s', (type, expected) => {
    expect(alertView(create(AlertSchema, { type, status: AlertStatus.RESOLVED })).type).toBe(expected);
    expect(alertView(create(AlertSchema, { type, status: AlertStatus.RESOLVED })).status).toBe('RESOLVED');
  });
});

describe('toApiError', () => {
  it('keeps the gRPC status of a refused call', () => {
    expect(toApiError(new ConnectError('role required', Code.PermissionDenied))).toMatchObject({ kind: 'grpc', code: 'PERMISSION_DENIED' });
  });

  it('reports a failed fetch as a network error', () => {
    const failure = new ConnectError('Failed to fetch', Code.Unknown, undefined, undefined, new TypeError('Failed to fetch'));
    expect(toApiError(failure).kind).toBe('network');
  });
});

describe('gRPC UNAUTHENTICATED ends the session', () => {
  afterEach(() => session.bind(() => null, () => {}));

  /** WatchVitals sends one sample, then the gateway refuses the stream with `code` while it is being read. */
  async function readRefusedStream(code: Code) {
    const transport = createRouterTransport(({ service }) => {
      service(MonitoringService, {
        async *watchVitals(request) {
          yield await Promise.resolve(create(VitalSampleSchema, { patientId: request.patientId, type: VitalType.HEART_RATE, value: 118, unit: '/min', effectiveAt: timestampFromDate(at) }));
          throw new ConnectError('refused', code);
        },
      });
    });
    const { monitoring } = createTelemetryClients(transport);
    const values: number[] = [];
    try {
      for await (const sample of monitoring.watchVitals({ patientId: PATIENT })) values.push(sample.value);
    } catch (thrown) {
      return { values, failure: toApiError(thrown) };
    }
    throw new Error('the stream should have failed');
  }

  it('ends the client session when a stream is refused with UNAUTHENTICATED while being read', async () => {
    const unauthorized = vi.fn();
    session.bind(() => 'expired-token', unauthorized);

    const { values, failure } = await readRefusedStream(Code.Unauthenticated);

    expect(values).toEqual([118]);
    expect(failure).toMatchObject({ kind: 'grpc', code: 'UNAUTHENTICATED' });
    expect(unauthorized).toHaveBeenCalledOnce();
  });

  it('keeps the session on other refusals (PERMISSION_DENIED is a role problem, not an expired token)', async () => {
    const unauthorized = vi.fn();
    session.bind(() => 'valid-token', unauthorized);

    const { failure } = await readRefusedStream(Code.PermissionDenied);

    expect(failure).toMatchObject({ kind: 'grpc', code: 'PERMISSION_DENIED' });
    expect(unauthorized).not.toHaveBeenCalled();
  });
});
