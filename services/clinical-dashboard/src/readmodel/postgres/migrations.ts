import type { Pool } from 'pg';

/**
 * Schema of the read model (database `dashboard`, role `dashboard`). Denormalised views: each row keeps the full
 * view model in `record` (jsonb) plus the columns needed to filter, order and join. Ids are text: the read model
 * mirrors identifiers of other services and never generates them.
 */
export const MIGRATIONS: ReadonlyArray<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'read model',
    sql: `
      CREATE TABLE patients (
        id              text PRIMARY KEY,
        sort_key        text NOT NULL,
        service         text NOT NULL,
        search_text     text NOT NULL,
        pathology_codes text[] NOT NULL,
        pathology_text  text NOT NULL,
        record          jsonb NOT NULL,
        updated_at      timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX patients_sort_key ON patients (sort_key COLLATE "C");
      CREATE INDEX patients_service ON patients (service);

      CREATE TABLE alerts (
        id         text PRIMARY KEY,
        patient_id text NOT NULL,
        status     text NOT NULL,
        raised_at  timestamptz NOT NULL,
        record     jsonb NOT NULL
      );
      CREATE INDEX alerts_patient_raised ON alerts (patient_id, raised_at DESC);

      CREATE TABLE interventions (
        id         text PRIMARY KEY,
        alert_id   text NOT NULL,
        patient_id text NOT NULL,
        status     text NOT NULL,
        started_at timestamptz NOT NULL,
        record     jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX interventions_alert ON interventions (alert_id);
      CREATE INDEX interventions_patient_started ON interventions (patient_id, started_at DESC);
      CREATE INDEX interventions_status_started ON interventions (status, started_at DESC);

      CREATE TABLE appointments (
        id         text PRIMARY KEY,
        patient_id text NOT NULL,
        start_at   timestamptz NOT NULL,
        record     jsonb NOT NULL
      );
      CREATE INDEX appointments_patient_start ON appointments (patient_id, start_at);

      CREATE TABLE dispatches (
        id              text PRIMARY KEY,
        patient_id      text NOT NULL,
        intervention_id text NOT NULL,
        record          jsonb NOT NULL
      );

      CREATE TABLE anomalies (
        id          text PRIMARY KEY,
        patient_id  text NOT NULL,
        detected_at timestamptz NOT NULL,
        record      jsonb NOT NULL
      );
      CREATE INDEX anomalies_patient_detected ON anomalies (patient_id, detected_at DESC);

      -- Idempotent Consumer: one row per processed CloudEvent (ce_id).
      CREATE TABLE processed_events (
        ce_id        text PRIMARY KEY,
        ce_type      text NOT NULL,
        processed_at timestamptz NOT NULL
      );
    `,
  },
];

/** Applies the pending migrations in one transaction, serialised between replicas by an advisory lock. */
export async function migrate(pool: Pool): Promise<number[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('clinical-dashboard:migrations'))");
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));
    const done: number[] = [];
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [migration.version, migration.name]);
      done.push(migration.version);
    }
    await client.query('COMMIT');
    return done;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
