import { useEffect, useState } from 'react';

import { VitalsBuffer } from './vitalsBuffer';
import { monitoring, toApiError, vitalPoint, type VitalKey, type VitalPoint } from '@/api/grpc/telemetry';
import type { ApiError } from '@/api/problem';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'failed';

export interface VitalsStream {
  buffer: VitalsBuffer;
  status: StreamStatus;
  error: ApiError | null;
  /** Latest value per vital sign, refreshed at most once per animation frame. */
  latest: Partial<Record<VitalKey, VitalPoint>>;
}

/** gRPC codes for which retrying cannot help: the request itself is refused. */
const FATAL = new Set(['UNAUTHENTICATED', 'PERMISSION_DENIED', 'INVALID_ARGUMENT', 'NOT_FOUND', 'UNIMPLEMENTED']);
const MAX_BACKOFF_MS = 15_000;

/**
 * Subscribes to the server-streaming RPC `MonitoringService.WatchVitals` (gRPC-Web through the gateway).
 * Samples go straight into a {@link VitalsBuffer}; the stream reconnects with exponential backoff when the
 * connection drops and stops when the component unmounts. Mount the consumer with `key={patientId}` so each
 * patient starts from an empty buffer.
 */
export function useVitalsStream(patientId: string): VitalsStream {
  const [buffer] = useState(() => new VitalsBuffer());
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [error, setError] = useState<ApiError | null>(null);
  const [latest, setLatest] = useState<Partial<Record<VitalKey, VitalPoint>>>({});

  useEffect(() => {
    const abort = new AbortController();
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;

    const flush = (): void => {
      frame = undefined;
      setLatest(buffer.snapshot());
    };

    const run = async (): Promise<void> => {
      try {
        for await (const sample of monitoring.watchVitals({ patientId }, { signal: abort.signal })) {
          attempt = 0;
          setError(null);
          setStatus('live');
          const point = vitalPoint(sample);
          if (point && buffer.push(point)) frame ??= requestAnimationFrame(flush);
        }
        // The server closed the stream without an error (deployment, idle timeout): subscribe again.
        if (!abort.signal.aborted) schedule();
      } catch (thrown) {
        if (abort.signal.aborted) return;
        const failure = toApiError(thrown);
        setError(failure);
        if (failure.code && FATAL.has(failure.code)) {
          setStatus('failed');
          return;
        }
        schedule();
      }
    };

    const schedule = (): void => {
      setStatus('reconnecting');
      const delay = Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
      attempt += 1;
      timer = setTimeout(() => void run(), delay);
    };

    void run();
    return () => {
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [patientId, buffer]);

  return { buffer, status, error, latest };
}
