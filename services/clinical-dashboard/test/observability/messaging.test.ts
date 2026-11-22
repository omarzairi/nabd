import { describe, expect, it } from 'vitest';
import { correlationId } from '../../src/observability/context.js';
import { withMessageContext } from '../../src/observability/messaging.js';
import { currentTraceparent } from '../../src/observability/trace.js';

describe('message processing context', () => {
  it('exposes the correlationid of the record to the logs and propagates failures', async () => {
    const headers = {
      ce_id: '0190a000-0000-7000-8009-000000000001',
      correlationid: '0190a000-0000-7000-8005-000000000001',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    };
    expect(await withMessageContext(headers, 'nabd.telemetry.alerts.v1', 'clinical-dashboard', async () => correlationId())).toBe(
      '0190a000-0000-7000-8005-000000000001',
    );
    await expect(
      withMessageContext(headers, 'nabd.telemetry.alerts.v1', 'clinical-dashboard', async () => {
        throw new Error('projection failed');
      }),
    ).rejects.toThrow('projection failed');
  });

  it('always produces a valid W3C traceparent, even without an active span', () => {
    expect(currentTraceparent()).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });
});
