import type {
  AppointmentView,
  CareSheetRecord,
  CoverageCheck,
  MedicationLineView,
  PatientProfile,
  VitalObservationRecord,
  VitalsSnapshot,
} from '../../src/domain/model.js';
import {
  UpstreamUnavailableError,
  type BatchResult,
  type CareCommand,
  type CommandPublisher,
  type HubPort,
  type PortalPort,
  type TelemetryPort,
  type UpcomingAppointmentsRequest,
} from '../../src/application/ports.js';

/** Records every call to a datasource port: the DataLoader batching assertions count them. */
export class CallLog {
  readonly calls: Array<{ method: string; keys: readonly unknown[] }> = [];
  record(method: string, keys: readonly unknown[]): void {
    this.calls.push({ method, keys: [...keys] });
  }
  count(method: string): number {
    return this.calls.filter((c) => c.method === method).length;
  }
  keysOf(method: string): unknown[][] {
    return this.calls.filter((c) => c.method === method).map((c) => [...c.keys]);
  }
}

export class FakePortal implements PortalPort {
  readonly log = new CallLog();
  readonly profiles = new Map<string, PatientProfile>();
  readonly treatments = new Map<string, MedicationLineView[]>();
  readonly appointments = new Map<string, AppointmentView[]>();
  down = false;

  private guard(): void {
    if (this.down) throw new UpstreamUnavailableError('patient-portal', 'patient-portal indisponible');
  }

  async getProfiles(ids: readonly string[]): Promise<BatchResult<PatientProfile | null>> {
    this.log.record('getProfiles', ids);
    this.guard();
    return ids.map((id) => this.profiles.get(id) ?? null);
  }

  async getActiveTreatments(ids: readonly string[]): Promise<BatchResult<MedicationLineView[]>> {
    this.log.record('getActiveTreatments', ids);
    this.guard();
    return ids.map((id) => this.treatments.get(id) ?? []);
  }

  async getUpcomingAppointments(requests: readonly UpcomingAppointmentsRequest[]): Promise<BatchResult<AppointmentView[]>> {
    this.log.record('getUpcomingAppointments', requests);
    this.guard();
    return requests.map((r) => (this.appointments.get(r.patientId) ?? []).slice(0, r.limit));
  }
}

export class FakeTelemetry implements TelemetryPort {
  readonly log = new CallLog();
  readonly snapshots = new Map<string, VitalsSnapshot>();
  down = false;
  private readonly streams = new Map<string, Array<(sample: VitalObservationRecord | null) => void>>();
  readonly watched: string[] = [];

  async getVitalsSnapshots(ids: readonly string[]): Promise<BatchResult<VitalsSnapshot>> {
    this.log.record('getVitalsSnapshots', ids);
    if (this.down) throw new UpstreamUnavailableError('telemetry', 'telemetry indisponible');
    return ids.map((id) => this.snapshots.get(id) ?? { patientId: id, observations: [], news2: null });
  }

  /** Live stream: samples are pushed by the test with `emit`. */
  async *watchVitals(patientId: string, signal: AbortSignal): AsyncIterable<VitalObservationRecord> {
    this.watched.push(patientId);
    const queue: VitalObservationRecord[] = [];
    let wake: (() => void) | null = null;
    const listener = (sample: VitalObservationRecord | null) => {
      if (sample) queue.push(sample);
      wake?.();
    };
    this.streams.set(patientId, [...(this.streams.get(patientId) ?? []), listener]);
    signal.addEventListener('abort', () => listener(null));
    try {
      while (!signal.aborted) {
        if (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        while (queue.length > 0) yield queue.shift() as VitalObservationRecord;
      }
    } finally {
      this.streams.set(patientId, (this.streams.get(patientId) ?? []).filter((l) => l !== listener));
    }
  }

  emit(patientId: string, sample: VitalObservationRecord): void {
    for (const listener of this.streams.get(patientId) ?? []) listener(sample);
  }

  activeStreams(patientId: string): number {
    return this.streams.get(patientId)?.length ?? 0;
  }
}

export class FakeHub implements HubPort {
  readonly log = new CallLog();
  readonly coverages = new Map<string, CoverageCheck>();
  readonly careSheets = new Map<string, CareSheetRecord[]>();
  down = false;

  async checkCoverages(ids: readonly string[]): Promise<BatchResult<CoverageCheck>> {
    this.log.record('checkCoverages', ids);
    if (this.down) throw new UpstreamUnavailableError('integration-hub', 'integration-hub indisponible');
    return ids.map(
      (id) =>
        this.coverages.get(id) ?? {
          status: 'UNKNOWN',
          closureReason: null,
          fiscalYear: null,
          ceiling: null,
          checkedAt: '2026-11-17T10:00:00Z',
        },
    );
  }

  async searchCareSheets(patientId: string, from: string, to: string): Promise<CareSheetRecord[]> {
    this.log.record('searchCareSheets', [patientId, from, to]);
    if (this.down) throw new UpstreamUnavailableError('integration-hub', 'integration-hub indisponible');
    return (this.careSheets.get(patientId) ?? []).filter((s) => s.careDate >= from && s.careDate <= to);
  }
}

export class RecordingPublisher implements CommandPublisher {
  readonly published: CareCommand[] = [];
  failWith: Error | null = null;

  async publish(command: CareCommand): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.published.push(command);
  }
}
