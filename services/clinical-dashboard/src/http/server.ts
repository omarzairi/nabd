import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Logger } from '../observability/logger.js';
import { withCorrelation } from '../observability/context.js';
import type { DashboardYoga } from './yoga.js';

export interface ReadinessCheck {
  name: string;
  check(): Promise<boolean>;
}

const CHECK_TIMEOUT_MS = 2_000;

async function probe(check: ReadinessCheck): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      check.check(),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** `GET /health/live` (process alive) and `GET /health/ready` (dependencies reachable). */
async function health(path: string, res: ServerResponse, readiness: readonly ReadinessCheck[]): Promise<boolean> {
  if (path === '/health/live') {
    json(res, 200, { status: 'UP' });
    return true;
  }
  if (path === '/health/ready') {
    const results = await Promise.all(readiness.map(async (c) => [c.name, (await probe(c)) ? 'UP' : 'DOWN'] as const));
    const up = results.every(([, state]) => state === 'UP');
    json(res, up ? 200 : 503, { status: up ? 'UP' : 'DOWN', checks: Object.fromEntries(results) });
    return true;
  }
  return false;
}

/**
 * Node HTTP server: health probes, then GraphQL Yoga (`/graphql`, GraphQL over HTTP and over SSE). Every request runs
 * with a correlation id (`x-correlation-id`, else a new UUID) echoed in the response and in the logs.
 */
export function createHttpServer(options: {
  yoga: DashboardYoga;
  readiness: readonly ReadinessCheck[];
  logger: Logger;
}): Server {
  const { yoga, readiness, logger } = options;
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const header = req.headers['x-correlation-id'];
    const correlation = (Array.isArray(header) ? header[0] : header)?.slice(0, 128) || randomUUID();
    const started = performance.now();
    res.setHeader('x-correlation-id', correlation);
    withCorrelation(correlation, () => {
      res.on('finish', () => {
        const path = (req.url ?? '/').split('?')[0];
        if (path?.startsWith('/health')) return;
        logger.info(
          { method: req.method, path, status: res.statusCode, durationMs: Math.round(performance.now() - started) },
          'request completed',
        );
      });
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      health(path, res, readiness)
        .then((handled) => (handled ? undefined : yoga(req, res)))
        .catch((error: unknown) => {
          logger.error({ err: error }, 'request failed');
          if (!res.headersSent) json(res, 500, { errors: [{ message: 'Erreur interne.', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] });
          else res.end();
        });
    });
  });
}
