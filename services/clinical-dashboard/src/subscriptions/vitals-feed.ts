import type { News2Record } from '../domain/model.js';
import type { Clock, TelemetryPort } from '../application/ports.js';
import type { DashboardPubSub } from './pubsub.js';

export interface FeedLogger {
  warn(details: Record<string, unknown>, message: string): void;
}

interface Feed {
  subscribers: number;
  controller: AbortController;
}

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

/** Backoff that ends early on abort; the abort listener is removed when the timer fires (no leak per retry). */
export function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Live vitals of `Subscription.vitalsUpdated`: one telemetry `WatchVitals` gRPC stream per watched patient, shared by
 * all its subscribers (reference counted) and bridged into the in-process pub/sub. The stream is reopened with
 * exponential backoff when telemetry restarts, and closed when the last subscriber leaves. The NEWS2 assessment is
 * refreshed from `GetVitalsWindow` at most every `news2RefreshMs`.
 */
export class VitalsFeed {
  private readonly feeds = new Map<string, Feed>();

  constructor(
    private readonly telemetry: TelemetryPort,
    private readonly pubsub: DashboardPubSub,
    private readonly clock: Clock,
    private readonly news2RefreshMs: number,
    private readonly logger?: FeedLogger,
  ) {}

  /** Registers a subscriber; the returned function releases it. */
  acquire(patientId: string): () => void {
    let feed = this.feeds.get(patientId);
    if (!feed) {
      feed = { subscribers: 0, controller: new AbortController() };
      this.feeds.set(patientId, feed);
      void this.pump(patientId, feed.controller.signal);
    }
    feed.subscribers += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.feeds.get(patientId);
      if (!current) return;
      current.subscribers -= 1;
      if (current.subscribers <= 0) {
        current.controller.abort();
        this.feeds.delete(patientId);
      }
    };
  }

  /** Stops every stream (graceful shutdown). */
  close(): void {
    for (const feed of this.feeds.values()) feed.controller.abort();
    this.feeds.clear();
  }

  private async pump(patientId: string, signal: AbortSignal): Promise<void> {
    let backoff = INITIAL_BACKOFF_MS;
    let news2: News2Record | null = null;
    let refreshedAt = Number.NEGATIVE_INFINITY;
    while (!signal.aborted) {
      try {
        for await (const observation of this.telemetry.watchVitals(patientId, signal)) {
          backoff = INITIAL_BACKOFF_MS;
          const now = this.clock.now().getTime();
          if (now - refreshedAt >= this.news2RefreshMs) {
            refreshedAt = now;
            news2 = await this.currentNews2(patientId, news2);
          }
          if (signal.aborted) break;
          this.pubsub.publish('vitals:updated', patientId, { patientId, observations: [observation], news2 });
        }
      } catch (error) {
        if (signal.aborted) break;
        this.logger?.warn({ err: error, backoffMs: backoff }, 'telemetry WatchVitals stream interrupted');
      }
      if (signal.aborted) break;
      await sleepUnlessAborted(backoff, signal);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    }
  }

  private async currentNews2(patientId: string, previous: News2Record | null): Promise<News2Record | null> {
    try {
      const [snapshot] = await this.telemetry.getVitalsSnapshots([patientId]);
      return snapshot instanceof Error || !snapshot ? previous : snapshot.news2;
    } catch {
      return previous;
    }
  }
}
