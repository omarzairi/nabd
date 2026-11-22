import type { VitalKey, VitalPoint } from '@/api/grpc/telemetry';

/**
 * Fixed-capacity time series per vital sign, fed by the gRPC-Web stream.
 * It lives outside React state: thousands of samples can arrive without a single re-render, the chart reads
 * it on its own clock. `version` changes on every accepted sample so readers know when to repaint.
 */
export class VitalsBuffer {
  private readonly times = new Map<VitalKey, number[]>();
  private readonly values = new Map<VitalKey, number[]>();
  private readonly last = new Map<VitalKey, VitalPoint>();
  private revision = 0;

  constructor(private readonly capacity = 720) {}

  get version(): number {
    return this.revision;
  }

  /** Appends a sample. Samples older than the newest one of the same type are dropped (the x axis must stay sorted). */
  push(point: VitalPoint): boolean {
    const previous = this.last.get(point.type);
    if (previous && point.at < previous.at) return false;

    let times = this.times.get(point.type);
    let values = this.values.get(point.type);
    if (!times || !values) {
      times = [];
      values = [];
      this.times.set(point.type, times);
      this.values.set(point.type, values);
    }
    if (previous && point.at === previous.at) {
      // Same instant: the newer reading replaces the previous one.
      values[values.length - 1] = point.value;
    } else {
      times.push(point.at);
      values.push(point.value);
      if (times.length > this.capacity) {
        times.shift();
        values.shift();
      }
    }
    this.last.set(point.type, point);
    this.revision += 1;
    return true;
  }

  /** Aligned `[times, values]` arrays in uPlot's data format (copies, safe to hand over). */
  series(type: VitalKey): [number[], number[]] {
    return [[...(this.times.get(type) ?? [])], [...(this.values.get(type) ?? [])]];
  }

  latest(type: VitalKey): VitalPoint | undefined {
    return this.last.get(type);
  }

  /** Latest sample of every vital sign received so far. */
  snapshot(): Partial<Record<VitalKey, VitalPoint>> {
    return Object.fromEntries(this.last);
  }

  clear(): void {
    this.times.clear();
    this.values.clear();
    this.last.clear();
    this.revision += 1;
  }
}
