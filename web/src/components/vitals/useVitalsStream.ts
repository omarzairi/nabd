import { useCallback, useEffect, useState } from 'react';

import { VitalsBuffer } from './vitalsBuffer';
import { monitoring, toApiError, vitalPoint, type MonitoringClient, type VitalKey, type VitalPoint } from '@/api/grpc/telemetry';
import type { ApiError } from '@/api/problem';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'failed';

export interface VitalsStream {
  buffer: VitalsBuffer;
  status: StreamStatus;
  error: ApiError | null;
  /** Latest value per vital sign, refreshed at most once per animation frame. */
  latest: Partial<Record<VitalKey, VitalPoint>>;
  /** Subscribes again after a refusal (`failed`), e.g. once access has been granted. */
  restart: () => void;
}

/**
 * gRPC codes for which retrying the same request cannot help: it is refused as such. The stream then stops
 * until `restart()` is called. UNAUTHENTICATED is here too: `toApiError` ends the session, the person signs
 * in again and the screen — with a fresh stream — is mounted again.
 */
const REFUSED = new Set(['UNAUTHENTICATED', 'PERMISSION_DENIED', 'INVALID_ARGUMENT', 'UNIMPLEMENTED']);
const MAX_BACKOFF_MS = 15_000;
/** NOT_FOUND means "no sample for this patient yet": the sensor may connect later, so keep asking, slowly. */
export const NOT_FOUND_RETRY_MS = 15_000;

/**
 * Subscribes to the server-streaming RPC `MonitoringService.WatchVitals` (gRPC-Web through the gateway).
 * Samples go straight into a {@link VitalsBuffer}; the stream reconnects with exponential backoff when the
 * connection drops and stops when the component unmounts. Mount the consumer with `key={patientId}` so each
 * patient starts from an empty buffer.
 */
export function useVitalsStream(patientId: string, client: MonitoringClient = monitoring): VitalsStream {
  const [buffer] = useState(() => new VitalsBuffer());
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [error, setError] = useState<ApiError | null>(null);
  const [latest, setLatest] = useState<Partial<Record<VitalKey, VitalPoint>>>({});
  const [generation, setGeneration] = useState(0);

  const restart = useCallback(() => {
    setError(null);
    setStatus('connecting');
    setGeneration((value) => value + 1);
  }, []);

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
        for await (const sample of client.watchVitals({ patientId }, { signal: abort.signal })) {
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
        if (failure.code && REFUSED.has(failure.code)) {
          setStatus('failed');
          return;
        }
        schedule(failure.code === 'NOT_FOUND' ? NOT_FOUND_RETRY_MS : undefined);
      }
    };

    const schedule = (fixedDelay?: number): void => {
      setStatus('reconnecting');
      const delay = fixedDelay ?? Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
      attempt += 1;
      timer = setTimeout(() => void run(), delay);
    };

    void run();
    return () => {
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [patientId, buffer, client, generation]);

  return { buffer, status, error, latest, restart };
}
