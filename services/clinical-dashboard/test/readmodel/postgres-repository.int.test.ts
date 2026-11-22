/**
 * CONTAINER PHASE ONLY (`npm run test:int`): the repository contract against a real PostgreSQL 18 (Testcontainers),
 * plus the Idempotent Consumer guarantee on replayed ce_id with concurrent deliveries.
 */
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/readmodel/postgres/migrations.js';
import { PostgresReadModelRepository } from '../../src/readmodel/postgres/postgres-repository.js';
import { ReadModelProjector } from '../../src/readmodel/projections.js';
import { repositoryContract } from './repository-contract.js';
import { AHMED } from '../fixtures.js';

let container: StartedPostgreSqlContainer;
let pool: pg.Pool;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:18.7-alpine3.24')
    .withDatabase('dashboard')
    .withUsername('dashboard')
    .withPassword('dashboard')
    .start();
  pool = new pg.Pool({ connectionString: container.getConnectionUri(), max: 5 });
  expect(await migrate(pool)).toEqual([1]);
  expect(await migrate(pool)).toEqual([]); // idempotent
}, 180_000);

afterAll(async () => {
  await pool?.end();
  await container?.stop();
});

async function freshRepository(): Promise<PostgresReadModelRepository> {
  await pool.query(
    'TRUNCATE patients, alerts, interventions, appointments, dispatches, anomalies, processed_events',
  );
  return new PostgresReadModelRepository(pool);
}

repositoryContract('PostgreSQL', freshRepository);

describe('PostgreSQL projections — Idempotent Consumer', () => {
  it('applies a replayed ce_id exactly once, even when deliveries race', async () => {
    const repository = await freshRepository();
    let notifications = 0;
    const projector = new ReadModelProjector(repository, {
      alertRaised: () => undefined,
      interventionUpdated: () => void (notifications += 1),
      anomalyDetected: () => undefined,
    });
    const event = {
      id: '0190a000-0000-7000-8009-000000000008',
      type: 'tn.nabd.care.intervention.step.changed.v1',
      source: '/nabd/care-orchestrator',
      time: '2026-11-17T10:20:43Z',
      data: {
        interventionId: '0190a000-0000-7000-8005-000000000001',
        alertId: '0190a000-0000-7000-8005-000000000001',
        patientId: AHMED,
        step: 'AMBULANCE_DISPATCH',
        stepStatus: 'COMPLETED',
        status: 'IN_PROGRESS',
        sequence: 8,
        occurredAt: '2026-11-17T10:20:43Z',
      },
    };

    const outcomes = await Promise.all([projector.project(event), projector.project(event), projector.project(event)]);

    expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(2);
    expect(notifications).toBe(1);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM processed_events');
    expect(rows[0].n).toBe(1);
  });
});
