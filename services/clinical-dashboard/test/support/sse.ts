import type { TestApp } from './app.js';

export interface SseEvent {
  data?: any;
  errors?: Array<{ message: string; extensions?: any }>;
}

/** Event target that counts its listeners: lets a test wait until a subscription is really registered. */
export class CountingEventTarget extends EventTarget {
  private readonly counts = new Map<string, number>();

  override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
    this.counts.set(args[0], (this.counts.get(args[0]) ?? 0) + 1);
    super.addEventListener(...args);
  }

  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>): void {
    this.counts.set(args[0], Math.max(0, (this.counts.get(args[0]) ?? 0) - 1));
    super.removeEventListener(...args);
  }

  listeners(type: string): number {
    return this.counts.get(type) ?? 0;
  }
}

export async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Minimal GraphQL-over-SSE client (distinct connections mode) on top of `yoga.fetch`. */
export async function subscribe(
  app: TestApp,
  query: string,
  { token, variables }: { token: string; variables?: Record<string, unknown> },
) {
  const response = await app.yoga.fetch('http://localhost/graphql', {
    method: 'POST',
    headers: { accept: 'text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  });
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const events: SseEvent[] = [];
  let completed = false;
  let buffer = '';

  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator: number;
      while ((separator = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event === 'next' && data) events.push(JSON.parse(data) as SseEvent);
        if (event === 'complete') completed = true;
      }
    }
  })().catch(() => undefined);

  return {
    status: response.status,
    events,
    isCompleted: () => completed,
    /** Waits for the n-th event (1-based). */
    async nth(n: number, timeoutMs = 2_000): Promise<SseEvent> {
      await waitFor(() => events.length >= n, timeoutMs);
      return events[n - 1] as SseEvent;
    },
    async close(): Promise<void> {
      await reader.cancel().catch(() => undefined);
      await pump;
    },
  };
}
