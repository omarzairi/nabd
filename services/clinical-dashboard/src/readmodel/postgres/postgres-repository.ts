import type { Pool, PoolClient } from 'pg';
import type {
  AlertRecord,
  AlertStatus,
  AnomalyRecord,
  AppointmentRecord,
  DispatchRecord,
  InterventionRecord,
  InterventionStatus,
  PatientRecord,
} from '../../domain/model.js';
import { normalizeText, patientSortKey } from '../../domain/patients.js';
import type { PatientCriteria, ReadModelRepository, ReadModelTransaction, TimeRange } from '../../application/ports.js';

type Queryable = Pick<PoolClient, 'query'>;

/** Escapes LIKE wildcards of user input (`\` is PostgreSQL's default LIKE escape character). */
const likeEscape = (value: string): string => value.replace(/[\\%_]/g, (c) => `\\${c}`);

function byKey<T>(keys: readonly string[], rows: T[], keyOf: (row: T) => string): Array<T | null> {
  const index = new Map(rows.map((row) => [keyOf(row), row]));
  return keys.map((key) => index.get(key) ?? null);
}

function groupBy<T>(keys: readonly string[], rows: T[], keyOf: (row: T) => string): T[][] {
  const groups = new Map<string, T[]>(keys.map((k) => [k, []]));
  for (const row of rows) groups.get(keyOf(row))?.push(row);
  return keys.map((k) => groups.get(k) ?? []);
}

async function records<T>(db: Queryable, sql: string, params: unknown[]): Promise<T[]> {
  const { rows } = await db.query<{ record: T }>(sql, params);
  return rows.map((r) => r.record);
}

/**
 * PostgreSQL adapter of the CQRS read model (`pg`). Each projection runs in one transaction together with its
 * `processed_events` insert (Idempotent Consumer); interventions are read `FOR UPDATE` inside a transaction so that
 * a projection and a physician's command never overwrite each other.
 */
export class PostgresReadModelRepository implements ReadModelRepository {
  constructor(private readonly pool: Pool) {}

  async transaction<T>(work: (tx: ReadModelTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(this.transactional(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private transactional(db: PoolClient): ReadModelTransaction {
    return {
      markProcessed: async (eventId, eventType, processedAt) => {
        const { rowCount } = await db.query(
          'INSERT INTO processed_events (ce_id, ce_type, processed_at) VALUES ($1, $2, $3) ON CONFLICT (ce_id) DO NOTHING',
          [eventId, eventType, processedAt],
        );
        return rowCount === 1;
      },
      getAlert: async (id) =>
        (await records<AlertRecord>(db, 'SELECT record FROM alerts WHERE id = $1 FOR UPDATE', [id]))[0] ?? null,
      saveAlert: async (alert) => {
        await db.query(
          `INSERT INTO alerts (id, patient_id, status, raised_at, record) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, raised_at = EXCLUDED.raised_at, record = EXCLUDED.record`,
          [alert.id, alert.patientId, alert.status, alert.raisedAt, alert],
        );
      },
      getIntervention: async (id) =>
        (await records<InterventionRecord>(db, 'SELECT record FROM interventions WHERE id = $1 FOR UPDATE', [id]))[0] ??
        null,
      saveIntervention: async (i) => {
        await db.query(
          `INSERT INTO interventions (id, alert_id, patient_id, status, started_at, record) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, started_at = EXCLUDED.started_at,
             record = EXCLUDED.record, updated_at = now()`,
          [i.id, i.alertId, i.patientId, i.status, i.startedAt, i],
        );
      },
      getAppointment: async (id) =>
        (await records<AppointmentRecord>(db, 'SELECT record FROM appointments WHERE id = $1 FOR UPDATE', [id]))[0] ??
        null,
      saveAppointment: async (a) => {
        await db.query(
          `INSERT INTO appointments (id, patient_id, start_at, record) VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET start_at = EXCLUDED.start_at, record = EXCLUDED.record`,
          [a.id, a.patientId, a.start, a],
        );
      },
      getDispatch: async (id) =>
        (await records<DispatchRecord>(db, 'SELECT record FROM dispatches WHERE id = $1 FOR UPDATE', [id]))[0] ?? null,
      saveDispatch: async (d) => {
        await db.query(
          `INSERT INTO dispatches (id, patient_id, intervention_id, record) VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET record = EXCLUDED.record`,
          [d.id, d.patientId, d.interventionId, d],
        );
      },
      getAnomaly: async (id) =>
        (await records<AnomalyRecord>(db, 'SELECT record FROM anomalies WHERE id = $1 FOR UPDATE', [id]))[0] ?? null,
      saveAnomaly: async (a: AnomalyRecord) => {
        await db.query(
          `INSERT INTO anomalies (id, patient_id, detected_at, record) VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET record = EXCLUDED.record`,
          [a.id, a.patientId, a.detectedAt, a],
        );
      },
    };
  }

  /** Runs plain statements in one transaction (seed loading). */
  private async atomically(work: (db: PoolClient) => Promise<void>): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await work(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  upsertPatients(patients: readonly PatientRecord[]): Promise<void> {
    return this.atomically(async (db) => {
      for (const p of patients) await this.upsertPatient(db, p);
    });
  }

  /** Search columns are normalised in JavaScript (same `normalizeText` as the in-memory adapter). */
  private async upsertPatient(db: PoolClient, p: PatientRecord): Promise<void> {
    await db.query(
      `INSERT INTO patients (id, sort_key, service, search_text, pathology_codes, pathology_text, record)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET sort_key = EXCLUDED.sort_key, service = EXCLUDED.service,
         search_text = EXCLUDED.search_text, pathology_codes = EXCLUDED.pathology_codes,
         pathology_text = EXCLUDED.pathology_text, record = EXCLUDED.record, updated_at = now()`,
      [
        p.id,
        patientSortKey(p),
        p.service,
        `${normalizeText(`${p.givenName} ${p.familyName}`)}|${normalizeText(`${p.familyName} ${p.givenName}`)}`,
        p.conditions.map((c) => normalizeText(c.icd10Code)),
        p.conditions.map((c) => normalizeText(c.label)).join('|'),
        p,
      ],
    );
  }

  insertAppointmentsIfAbsent(appointments: readonly AppointmentRecord[]): Promise<void> {
    return this.atomically(async (db) => {
      for (const a of appointments) {
        await db.query(
          'INSERT INTO appointments (id, patient_id, start_at, record) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
          [a.id, a.patientId, a.start, a],
        );
      }
    });
  }

  async getPatients(ids: readonly string[]): Promise<Array<PatientRecord | null>> {
    const rows = await records<PatientRecord>(this.pool, 'SELECT record FROM patients WHERE id = ANY($1)', [[...ids]]);
    return byKey(ids, rows, (p) => p.id);
  }

  async findPatients(criteria: PatientCriteria): Promise<PatientRecord[]> {
    const pathology = criteria.pathology ? likeEscape(normalizeText(criteria.pathology)) : null;
    const search = criteria.search ? likeEscape(normalizeText(criteria.search)) : null;
    return records<PatientRecord>(
      this.pool,
      `SELECT record FROM patients
       WHERE ($1::text IS NULL OR service = $1)
         AND ($2::text IS NULL
              OR EXISTS (SELECT 1 FROM unnest(pathology_codes) AS code WHERE code LIKE $2 || '%')
              OR pathology_text LIKE '%' || $2 || '%')
         AND ($3::text IS NULL OR search_text LIKE '%' || $3 || '%')
       ORDER BY sort_key COLLATE "C"`,
      [criteria.service ?? null, pathology, search],
    );
  }

  async getAlerts(ids: readonly string[]): Promise<Array<AlertRecord | null>> {
    const rows = await records<AlertRecord>(this.pool, 'SELECT record FROM alerts WHERE id = ANY($1)', [[...ids]]);
    return byKey(ids, rows, (a) => a.id);
  }

  async listAlertsForPatients(
    patientIds: readonly string[],
    options: { status: AlertStatus | null; first: number },
  ): Promise<AlertRecord[][]> {
    const rows = await records<AlertRecord>(
      this.pool,
      `SELECT record FROM (
         SELECT record, raised_at, id,
                row_number() OVER (PARTITION BY patient_id ORDER BY raised_at DESC, id) AS rank
         FROM alerts WHERE patient_id = ANY($1) AND ($2::text IS NULL OR status = $2)
       ) ranked
       WHERE rank <= $3 ORDER BY raised_at DESC, id`,
      [[...patientIds], options.status, Math.max(0, options.first)],
    );
    return groupBy(patientIds, rows, (a) => a.patientId);
  }

  async listAnomaliesForPatients(patientIds: readonly string[], options: { first: number }): Promise<AnomalyRecord[][]> {
    const rows = await records<AnomalyRecord>(
      this.pool,
      `SELECT record FROM (
         SELECT record, detected_at, id,
                row_number() OVER (PARTITION BY patient_id ORDER BY detected_at DESC, id) AS rank
         FROM anomalies WHERE patient_id = ANY($1)
       ) ranked
       WHERE rank <= $2 ORDER BY detected_at DESC, id`,
      [[...patientIds], Math.max(0, options.first)],
    );
    return groupBy(patientIds, rows, (a) => a.patientId);
  }

  listAlertsForPatient(patientId: string, range?: TimeRange): Promise<AlertRecord[]> {
    return records<AlertRecord>(
      this.pool,
      `SELECT record FROM alerts
       WHERE patient_id = $1 AND ($2::timestamptz IS NULL OR raised_at >= $2) AND ($3::timestamptz IS NULL OR raised_at <= $3)
       ORDER BY raised_at DESC, id`,
      [patientId, range?.from ?? null, range?.to ?? null],
    );
  }

  async getInterventions(ids: readonly string[]): Promise<Array<InterventionRecord | null>> {
    const rows = await records<InterventionRecord>(this.pool, 'SELECT record FROM interventions WHERE id = ANY($1)', [
      [...ids],
    ]);
    return byKey(ids, rows, (i) => i.id);
  }

  async getInterventionsByAlertIds(alertIds: readonly string[]): Promise<Array<InterventionRecord | null>> {
    const rows = await records<InterventionRecord>(
      this.pool,
      'SELECT record FROM interventions WHERE alert_id = ANY($1)',
      [[...alertIds]],
    );
    return byKey(alertIds, rows, (i) => i.alertId);
  }

  listInterventions(status: InterventionStatus | null): Promise<InterventionRecord[]> {
    return records<InterventionRecord>(
      this.pool,
      'SELECT record FROM interventions WHERE ($1::text IS NULL OR status = $1) ORDER BY started_at DESC, id',
      [status],
    );
  }

  async listInterventionsForPatients(
    patientIds: readonly string[],
    status: InterventionStatus | null,
  ): Promise<InterventionRecord[][]> {
    const rows = await records<InterventionRecord>(
      this.pool,
      `SELECT record FROM interventions WHERE patient_id = ANY($1) AND ($2::text IS NULL OR status = $2)
       ORDER BY started_at DESC, id`,
      [[...patientIds], status],
    );
    return groupBy(patientIds, rows, (i) => i.patientId);
  }

  listAppointmentsForPatient(patientId: string, range?: TimeRange): Promise<AppointmentRecord[]> {
    return records<AppointmentRecord>(
      this.pool,
      `SELECT record FROM appointments
       WHERE patient_id = $1 AND ($2::timestamptz IS NULL OR start_at >= $2) AND ($3::timestamptz IS NULL OR start_at <= $3)
       ORDER BY start_at, id`,
      [patientId, range?.from ?? null, range?.to ?? null],
    );
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }
}
