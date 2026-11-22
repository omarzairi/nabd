import { create } from '@bufbuild/protobuf';
import { timestampFromDate } from '@bufbuild/protobuf/wkt';
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NOT_FOUND_RETRY_MS, useVitalsStream } from './useVitalsStream';
import { VitalsMonitor } from './VitalsMonitor';
import { MonitoringService, VitalSampleSchema, VitalType, type VitalSample } from '@/api/grpc/generated/nabd/telemetry/v1/telemetry_pb';
import { createTelemetryClients, type MonitoringClient } from '@/api/grpc/telemetry';

// uPlot draws on a canvas, which jsdom does not implement; the numeric readouts are what is asserted here.
vi.mock('uplot', () => ({
  default: class FakePlot {
    setData(): void {}
    setSize(): void {}
    destroy(): void {}
  },
}));

const PATIENT = '0190a000-0000-7000-8000-000000000002';

const sample = (type: VitalType, value: number, unit: string, second: number): VitalSample =>
  create(VitalSampleSchema, { patientId: PATIENT, type, value, unit, effectiveAt: timestampFromDate(new Date(Date.UTC(2026, 10, 17, 10, 0, second))) });

/** In-process Connect server: the hook talks real Connect RPC to it, without any network. */
function telemetry(watchVitals: (patientId: string, signal: AbortSignal) => AsyncGenerator<VitalSample>): MonitoringClient {
  const transport = createRouterTransport(({ service }) => {
    service(MonitoringService, {
      watchVitals: (request, context) => watchVitals(request.patientId, context.signal),
      getVitalsWindow: () => {
        throw new ConnectError('unused', Code.Unimplemented);
      },
    });
  });
  return createTelemetryClients(transport).monitoring;
}

const untilAborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })));

function Harness({ client }: { client: MonitoringClient }) {
  return <VitalsMonitor stream={useVitalsStream(PATIENT, client)} />;
}

const readout = (name: string): HTMLElement => {
  const label = screen.getByText(`${name} :`);
  if (!label.parentElement) throw new Error('readout without container');
  return label.parentElement;
};

describe('VitalsMonitor on a gRPC stream', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the latest value of each vital sign pushed by WatchVitals', async () => {
    const requested: string[] = [];
    const client = telemetry(async function* (patientId, signal) {
      requested.push(patientId);
      yield sample(VitalType.HEART_RATE, 96, '/min', 1);
      yield sample(VitalType.SPO2, 91, '%', 1);
      yield sample(VitalType.HEART_RATE, 118, '/min', 6);
      yield sample(VitalType.RESPIRATORY_RATE, 27, '/min', 6);
      yield sample(VitalType.SYSTOLIC_BP, 104, 'mm[Hg]', 6);
      yield sample(VitalType.DIASTOLIC_BP, 62, 'mm[Hg]', 6);
      yield sample(VitalType.TEMPERATURE, 38.2, 'Cel', 6);
      await untilAborted(signal);
    });
    render(<Harness client={client} />);

    await waitFor(() => expect(readout('Fréquence cardiaque')).toHaveTextContent('118'));
    expect(readout('Saturation en oxygène')).toHaveTextContent('91');
    expect(readout('Fréquence respiratoire')).toHaveTextContent('27');
    expect(readout('Pression systolique')).toHaveTextContent('104/62');
    expect(screen.getByText(/38,2 °C/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('En direct');
    expect(requested).toEqual([PATIENT]);
  });

  it('stops on a refusal, says why in French, and subscribes again on demand', async () => {
    let calls = 0;
    const client = telemetry(async function* (_patientId, signal) {
      calls += 1;
      if (calls === 1) throw new ConnectError('role medecin required', Code.PermissionDenied);
      yield sample(VitalType.HEART_RATE, 72, '/min', 1);
      await untilAborted(signal);
    });
    render(<Harness client={client} />);

    expect(await screen.findByText('Accès refusé')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Flux indisponible');
    expect(calls).toBe(1);

    await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(readout('Fréquence cardiaque')).toHaveTextContent('72'));
    expect(screen.queryByText('Accès refusé')).not.toBeInTheDocument();
  });

  it('keeps asking, slowly, while the patient has no sample yet (NOT_FOUND)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let calls = 0;
    const client = telemetry(async function* (_patientId, signal) {
      calls += 1;
      if (calls === 1) throw new ConnectError('no sample', Code.NotFound);
      yield sample(VitalType.HEART_RATE, 80, '/min', 1);
      await untilAborted(signal);
    });
    render(<Harness client={client} />);

    await vi.waitFor(() => expect(screen.getByText('Aucune mesure pour ce patient')).toBeInTheDocument());
    expect(calls).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(NOT_FOUND_RETRY_MS));
    await vi.waitFor(() => expect(readout('Fréquence cardiaque')).toHaveTextContent('80'));
    expect(calls).toBe(2);
  });
});
