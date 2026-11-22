import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpServer, type ReadinessCheck } from '../../src/http/server.js';
import { createLogger } from '../../src/observability/logger.js';
import { createTestApp } from '../support/app.js';
import { tokens } from '../support/tokens.js';

function capture() {
  const lines: Array<Record<string, unknown>> = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(line));
      callback();
    },
  });
  return { lines, logger: createLogger({ level: 'debug', serviceName: 'clinical-dashboard' }, stream) };
}

describe('HTTP server — health probes, GraphQL endpoint, JSON logs', () => {
  const servers: Array<{ close(): void }> = [];
  afterEach(() => servers.splice(0).forEach((s) => s.close()));

  async function start(readiness: ReadinessCheck[]) {
    const app = await createTestApp();
    const { logger, lines } = capture();
    const server = createHttpServer({ yoga: app.yoga, readiness, logger });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { base, lines };
  }

  it('answers liveness without authentication and readiness from the checks', async () => {
    let databaseUp = true;
    const { base } = await start([{ name: 'database', check: async () => databaseUp }]);

    const live = await fetch(`${base}/health/live`);
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: 'UP' });

    expect(await (await fetch(`${base}/health/ready`)).json()).toEqual({ status: 'UP', checks: { database: 'UP' } });

    databaseUp = false;
    const down = await fetch(`${base}/health/ready`);
    expect(down.status).toBe(503);
    expect(await down.json()).toEqual({ status: 'DOWN', checks: { database: 'DOWN' } });
  });

  it('serves GraphQL on /graphql and logs JSON lines with the correlation id, never the token', async () => {
    const { base, lines } = await start([]);
    const token = await tokens.medecin();

    const response = await fetch(`${base}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-correlation-id': 'corr-42' },
      body: JSON.stringify({ query: '{ interventions { id } }' }),
    });

    expect(await response.json()).toEqual({ data: { interventions: [] } });
    expect(response.headers.get('x-correlation-id')).toBe('corr-42');
    const access = lines.find((l) => l.message === 'request completed');
    expect(access).toMatchObject({ level: 'info', service: 'clinical-dashboard', correlation_id: 'corr-42', status: 200 });
    expect(typeof access?.timestamp).toBe('string');
    expect(JSON.stringify(lines)).not.toContain(token);
  });
});
