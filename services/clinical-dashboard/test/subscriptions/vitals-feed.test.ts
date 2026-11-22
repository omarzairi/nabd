import { describe, expect, it } from 'vitest';
import { sleepUnlessAborted } from '../../src/subscriptions/vitals-feed.js';

describe('VitalsFeed reconnection backoff', () => {
  it('removes its abort listener when the backoff ends normally (no listener leak across reconnections)', async () => {
    const controller = new AbortController();
    let listeners = 0;
    const signal = controller.signal;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      listeners += 1;
      add(...args);
    }) as AbortSignal['addEventListener'];
    signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      listeners -= 1;
      remove(...args);
    }) as AbortSignal['removeEventListener'];

    for (let i = 0; i < 5; i += 1) await sleepUnlessAborted(1, signal);
    expect(listeners).toBe(0);

    const pending = sleepUnlessAborted(60_000, signal);
    controller.abort();
    await pending; // resolves at once on abort
  });
});
