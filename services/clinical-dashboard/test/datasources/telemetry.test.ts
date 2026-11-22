import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { describe, expect, it } from 'vitest';
import { UpstreamUnavailableError } from '../../src/application/ports.js';
import { TelemetryGrpcAdapter } from '../../src/datasources/telemetry/telemetry-adapter.js';
import { StaticTokenProvider } from '../../src/datasources/service-token.js';
import {
  GetVitalsWindowResponseSchema,
  MonitoringService,
  News2Parameter,
  RiskLevel,
  Spo2Scale,
  VitalSampleSchema,
  VitalType,
} from '../../src/gen/nabd/telemetry/v1/telemetry_pb.js';
import { AHMED, FATMA } from '../fixtures.js';

const at = (iso: string) => timestampFromDate(new Date(iso));

const ahmedWindow = create(GetVitalsWindowResponseSchema, {
  patientId: AHMED,
  windowEnd: at('2026-11-17T10:30:00Z'),
  aggregates: [
    { type: VitalType.HEART_RATE, loincCode: '8867-4', unit: '/min', min: 120, max: 134, mean: 128, last: 132, lastTime: at('2026-11-17T10:29:50Z'), count: 12 },
    { type: VitalType.DIASTOLIC_BP, loincCode: '8462-4', unit: 'mm[Hg]', min: 58, max: 62, mean: 60, last: 60, lastTime: at('2026-11-17T10:29:45Z'), count: 3 },
  ],
  news2: {
    total: 9,
    risk: RiskLevel.HIGH,
    spo2Scale: Spo2Scale.SCALE_1,
    components: [
      { parameter: News2Parameter.PULSE, value: 132, points: 3 },
      { parameter: News2Parameter.RESPIRATORY_RATE, value: 24, points: 2 },
    ],
    redParameter: News2Parameter.PULSE,
    complete: true,
    computedAt: at('2026-11-17T10:29:55Z'),
  },
});

function telemetry(handlers: Parameters<typeof createRouterTransport>[0]) {
  return new TelemetryGrpcAdapter({
    transport: createRouterTransport(handlers),
    tokens: new StaticTokenProvider('svc-dashboard-token'),
    timeoutMs: 1_000,
    windowSeconds: 900,
  });
}

describe('TelemetryGrpcAdapter (nabd.telemetry.v1.MonitoringService, gRPC)', () => {
  it('maps GetVitalsWindow to the latest vitals and the current NEWS2 (prefix-free enum values)', async () => {
    const seen: Array<{ patientId: string; window: bigint | undefined; authorization: string | null }> = [];
    const adapter = telemetry(({ service }) =>
      service(MonitoringService, {
        getVitalsWindow(request, context) {
          seen.push({ patientId: request.patientId, window: request.window?.seconds, authorization: context.requestHeader.get('authorization') });
          if (request.patientId === FATMA) throw new ConnectError('no data', Code.NotFound);
          return ahmedWindow;
        },
      }),
    );

    const [ahmed, fatma] = await adapter.getVitalsSnapshots([AHMED, FATMA]);

    expect(seen).toEqual([
      { patientId: AHMED, window: 900n, authorization: 'Bearer svc-dashboard-token' },
      { patientId: FATMA, window: 900n, authorization: 'Bearer svc-dashboard-token' },
    ]);
    expect(ahmed).toEqual({
      patientId: AHMED,
      observations: [
        { type: 'HEART_RATE', loincCode: '8867-4', value: 132, unit: '/min', effectiveAt: '2026-11-17T10:29:50.000Z', deviceId: null, news2Points: 3 },
        { type: 'DIASTOLIC_BP', loincCode: '8462-4', value: 60, unit: 'mm[Hg]', effectiveAt: '2026-11-17T10:29:45.000Z', deviceId: null, news2Points: null },
      ],
      news2: {
        total: 9,
        risk: 'HIGH',
        spo2Scale: 'SCALE_1',
        components: [
          { parameter: 'PULSE', value: 132, points: 3 },
          { parameter: 'RESPIRATORY_RATE', value: 24, points: 2 },
        ],
        redParameter: 'PULSE',
        complete: true,
        computedAt: '2026-11-17T10:29:55.000Z',
      },
    });
    expect(fatma).toEqual({ patientId: FATMA, observations: [], news2: null });
  });

  it('reports the telemetry service unavailable on UNAVAILABLE / DEADLINE_EXCEEDED', async () => {
    const adapter = telemetry(({ service }) =>
      service(MonitoringService, {
        getVitalsWindow() {
          throw new ConnectError('connection refused', Code.Unavailable);
        },
      }),
    );
    await expect(adapter.getVitalsSnapshots([AHMED])).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it('streams WatchVitals samples with their device id', async () => {
    const adapter = telemetry(({ service }) =>
      service(MonitoringService, {
        async *watchVitals(request) {
          yield create(VitalSampleSchema, {
            patientId: request.patientId,
            deviceId: 'NBD-DEV-0001',
            effectiveAt: at('2026-11-17T10:30:05Z'),
            type: VitalType.SPO2,
            loincCode: '59408-5',
            value: 93,
            unit: '%',
          });
        },
      }),
    );

    const received = [];
    for await (const sample of adapter.watchVitals(AHMED, new AbortController().signal)) received.push(sample);

    expect(received).toEqual([
      { type: 'SPO2', loincCode: '59408-5', value: 93, unit: '%', effectiveAt: '2026-11-17T10:30:05.000Z', deviceId: 'NBD-DEV-0001', news2Points: null },
    ]);
  });
});
