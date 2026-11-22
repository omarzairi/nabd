package store

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

//go:embed migrations/*.sql
var migrations embed.FS

// migrationLock is the pg_advisory_xact_lock key serialising concurrent migrations ("nabd-telemetry").
const migrationLock = 0x6e61626474656c65

// Postgres is the PostgreSQL adapter (pgx connection pool).
type Postgres struct {
	pool *pgxpool.Pool
}

// OpenPostgres connects (lazily) to the database.
func OpenPostgres(ctx context.Context, url string) (*Postgres, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("database url: %w", err)
	}
	cfg.MaxConns = 8
	cfg.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("database pool: %w", err)
	}
	return &Postgres{pool: pool}, nil
}

// Close releases the pool.
func (p *Postgres) Close() { p.pool.Close() }

// Migrate applies the embedded migrations not applied yet, in one transaction under an advisory lock.
func (p *Postgres) Migrate(ctx context.Context) error {
	files, err := fs.Glob(migrations, "migrations/*.sql")
	if err != nil {
		return err
	}
	slices.Sort(files)
	return pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(migrationLock)); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
			version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
			return err
		}
		for _, f := range files {
			var applied bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)", f).Scan(&applied); err != nil {
				return err
			}
			if applied {
				continue
			}
			sql, err := migrations.ReadFile(f)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, string(sql)); err != nil {
				return fmt.Errorf("migration %s: %w", f, err)
			}
			if _, err := tx.Exec(ctx, "INSERT INTO schema_migrations (version) VALUES ($1)", f); err != nil {
				return err
			}
		}
		return nil
	})
}

func seq(s uint64) int64 {
	if s > math.MaxInt64 {
		return 0 // not deduplicated (no realistic device reaches this value)
	}
	return int64(s)
}

// SaveVitals implements app.Store.
func (p *Postgres) SaveVitals(ctx context.Context, samples []domain.VitalSample) error {
	if len(samples) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for _, s := range samples {
		batch.Queue(`INSERT INTO vitals (device_id, sequence, patient_id, effective_at, vital_type, loinc_code, value, unit, on_supplemental_oxygen)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			ON CONFLICT (device_id, sequence) WHERE sequence > 0 DO NOTHING`,
			s.DeviceID, seq(s.Sequence), s.PatientID, s.EffectiveAt, s.Type.String(), s.LoincCode, s.Value, s.Unit, s.OnSupplementalOxygen)
	}
	return p.pool.SendBatch(ctx, batch).Close()
}

func parseVitalType(s string) domain.VitalType {
	for _, t := range domain.AllVitalTypes {
		if t.String() == s {
			return t
		}
	}
	return domain.VitalUnspecified
}

// AggregateVitals implements app.Store.
func (p *Postgres) AggregateVitals(ctx context.Context, patientID string, from, to time.Time) ([]app.VitalAggregate, error) {
	rows, err := p.pool.Query(ctx, `SELECT vital_type, min(value), max(value), avg(value), count(*),
			(array_agg(value ORDER BY effective_at DESC, id DESC))[1], max(effective_at)
		FROM vitals WHERE patient_id = $1 AND effective_at BETWEEN $2 AND $3
		GROUP BY vital_type`, patientID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []app.VitalAggregate
	for rows.Next() {
		var a app.VitalAggregate
		var t string
		var count int64
		if err := rows.Scan(&t, &a.Min, &a.Max, &a.Mean, &count, &a.Last, &a.LastTime); err != nil {
			return nil, err
		}
		a.Type, a.Count = parseVitalType(t), uint32(count)
		out = append(out, a)
	}
	slices.SortFunc(out, func(a, b app.VitalAggregate) int { return int(a.Type) - int(b.Type) })
	return out, rows.Err()
}

// PurgeVitals implements app.Store.
func (p *Postgres) PurgeVitals(ctx context.Context, before time.Time) (int64, error) {
	tag, err := p.pool.Exec(ctx, "DELETE FROM vitals WHERE effective_at < $1", before)
	return tag.RowsAffected(), err
}

// --- alerts -----------------------------------------------------------------------------------------------------

type componentRow struct {
	Parameter string  `json:"parameter"`
	Value     float64 `json:"value"`
	Points    int     `json:"points"`
}

type news2Row struct {
	Total        int            `json:"total"`
	Risk         string         `json:"risk"`
	Scale        string         `json:"spo2Scale"`
	Components   []componentRow `json:"components"`
	RedParameter string         `json:"redParameter,omitempty"`
	Complete     bool           `json:"complete"`
	ComputedAt   time.Time      `json:"computedAt"`
}

type evidenceRow struct {
	PatientID            string    `json:"patientId"`
	DeviceID             string    `json:"deviceId"`
	EffectiveAt          time.Time `json:"effectiveAt"`
	Type                 string    `json:"type"`
	LoincCode            string    `json:"loincCode"`
	Value                float64   `json:"value"`
	Unit                 string    `json:"unit"`
	OnSupplementalOxygen bool      `json:"onSupplementalOxygen"`
	Sequence             uint64    `json:"sequence"`
}

func parseParam(s string) domain.News2Parameter {
	for p := domain.ParamRespiratoryRate; p <= domain.ParamTemperature; p++ {
		if p.String() == s {
			return p
		}
	}
	return domain.ParamUnspecified
}

func encodeNews2(s *domain.News2Score) ([]byte, error) {
	if s == nil {
		return nil, nil
	}
	r := news2Row{Total: s.Total, Risk: s.Risk.String(), Scale: s.Scale.String(), Complete: s.Complete, ComputedAt: s.ComputedAt}
	if s.RedParameter != domain.ParamUnspecified {
		r.RedParameter = s.RedParameter.String()
	}
	for _, c := range s.Components {
		r.Components = append(r.Components, componentRow{Parameter: c.Parameter.String(), Value: c.Value, Points: c.Points})
	}
	return json.Marshal(r)
}

func decodeNews2(raw []byte) (*domain.News2Score, error) {
	if raw == nil {
		return nil, nil
	}
	var r news2Row
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, err
	}
	s := &domain.News2Score{Total: r.Total, Risk: domain.ParseRiskLevel(r.Risk), Scale: domain.Spo2Scale1, Complete: r.Complete,
		RedParameter: parseParam(r.RedParameter), ComputedAt: r.ComputedAt}
	if r.Scale == "SCALE_2" {
		s.Scale = domain.Spo2Scale2
	}
	for _, c := range r.Components {
		s.Components = append(s.Components, domain.News2Component{Parameter: parseParam(c.Parameter), Value: c.Value, Points: c.Points})
	}
	return s, nil
}

func encodeEvidence(ev []domain.VitalSample) ([]byte, error) {
	rows := make([]evidenceRow, 0, len(ev))
	for _, v := range ev {
		rows = append(rows, evidenceRow{PatientID: v.PatientID, DeviceID: v.DeviceID, EffectiveAt: v.EffectiveAt, Type: v.Type.String(),
			LoincCode: v.LoincCode, Value: v.Value, Unit: v.Unit, OnSupplementalOxygen: v.OnSupplementalOxygen, Sequence: v.Sequence})
	}
	return json.Marshal(rows)
}

func decodeEvidence(raw []byte) ([]domain.VitalSample, error) {
	var rows []evidenceRow
	if err := json.Unmarshal(raw, &rows); err != nil {
		return nil, err
	}
	out := make([]domain.VitalSample, 0, len(rows))
	for _, r := range rows {
		out = append(out, domain.VitalSample{PatientID: r.PatientID, DeviceID: r.DeviceID, EffectiveAt: r.EffectiveAt,
			Type: parseVitalType(r.Type), LoincCode: r.LoincCode, Value: r.Value, Unit: r.Unit,
			OnSupplementalOxygen: r.OnSupplementalOxygen, Sequence: r.Sequence})
	}
	return out, nil
}

const alertColumns = `alert_id::text, patient_id::text, device_id, alert_type, risk, status, message, news2, evidence, fall,
	raised_at, acknowledged_at, coalesce(acknowledged_by, ''), coalesce(ack_note, '')`

func scanAlert(row pgx.Row) (domain.Alert, error) {
	var a domain.Alert
	var typ, risk, st string
	var news2Raw, evidenceRaw, fallRaw []byte
	var ackAt *time.Time
	if err := row.Scan(&a.ID, &a.PatientID, &a.DeviceID, &typ, &risk, &st, &a.Message, &news2Raw, &evidenceRaw, &fallRaw,
		&a.RaisedAt, &ackAt, &a.AcknowledgedBy, &a.AckNote); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.Alert{}, app.ErrNotFound
		}
		return domain.Alert{}, err
	}
	a.Type, a.Risk, a.Status = domain.ParseAlertType(typ), domain.ParseRiskLevel(risk), domain.ParseAlertStatus(st)
	a.RaisedAt = a.RaisedAt.UTC()
	if ackAt != nil {
		a.AcknowledgedAt = ackAt.UTC()
	}
	var err error
	if a.News2, err = decodeNews2(news2Raw); err != nil {
		return domain.Alert{}, err
	}
	if a.Evidence, err = decodeEvidence(evidenceRaw); err != nil {
		return domain.Alert{}, err
	}
	if fallRaw != nil {
		a.Fall = &domain.FallEvidence{}
		if err := json.Unmarshal(fallRaw, a.Fall); err != nil {
			return domain.Alert{}, err
		}
	}
	return a, nil
}

func insertEvent(ctx context.Context, tx pgx.Tx, e app.OutboxEvent) error {
	_, err := tx.Exec(ctx, `INSERT INTO outbox (event_id, topic, message_key, ce_type, ce_source, ce_subject, ce_time, content_type,
			correlation_id, traceparent, payload) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
		e.ID, e.Topic, e.Key, e.Type, e.Source, e.Subject, e.Time, e.ContentType, e.CorrelationID, e.TraceParent, e.Payload)
	return err
}

// CreateAlert implements app.Store (alert and outbox event in one transaction).
func (p *Postgres) CreateAlert(ctx context.Context, a domain.Alert, e app.OutboxEvent) error {
	news2Raw, err := encodeNews2(a.News2)
	if err != nil {
		return err
	}
	evidenceRaw, err := encodeEvidence(a.Evidence)
	if err != nil {
		return err
	}
	var fallRaw []byte
	if a.Fall != nil {
		if fallRaw, err = json.Marshal(a.Fall); err != nil {
			return err
		}
	}
	return pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO alerts (alert_id, patient_id, device_id, alert_type, risk, status, message, news2,
				evidence, fall, raised_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
			a.ID, a.PatientID, a.DeviceID, a.Type.String(), a.Risk.String(), a.Status.String(), a.Message, news2Raw,
			evidenceRaw, fallRaw, a.RaisedAt); err != nil {
			return err
		}
		return insertEvent(ctx, tx, e)
	})
}

// AcknowledgeAlert implements app.Store (row lock, idempotent).
func (p *Postgres) AcknowledgeAlert(ctx context.Context, id, by, note string, at time.Time,
	event func(domain.Alert) (app.OutboxEvent, error)) (domain.Alert, bool, error) {
	var out domain.Alert
	changed := false
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		a, err := scanAlert(tx.QueryRow(ctx, "SELECT "+alertColumns+" FROM alerts WHERE alert_id = $1 FOR UPDATE", id))
		if err != nil {
			return err
		}
		if !a.AcknowledgedAt.IsZero() {
			out = a
			return nil
		}
		a.AcknowledgedAt, a.AcknowledgedBy, a.AckNote = at, by, note
		if a.Status == domain.AlertActive {
			a.Status = domain.AlertAcknowledged
		}
		ev, err := event(a)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE alerts SET status = $2, acknowledged_at = $3, acknowledged_by = $4, ack_note = $5
				WHERE alert_id = $1`, id, a.Status.String(), at, by, note); err != nil {
			return err
		}
		if err := insertEvent(ctx, tx, ev); err != nil {
			return err
		}
		out, changed = a, true
		return nil
	})
	return out, changed, err
}

// ResolveAlerts implements app.Store.
func (p *Postgres) ResolveAlerts(ctx context.Context, patientID string, except []domain.AlertType) (int64, error) {
	names := make([]string, 0, len(except))
	for _, t := range except {
		names = append(names, t.String())
	}
	tag, err := p.pool.Exec(ctx, `UPDATE alerts SET status = 'RESOLVED'
		WHERE patient_id = $1 AND status <> 'RESOLVED' AND NOT (alert_type = ANY($2))`, patientID, names)
	return tag.RowsAffected(), err
}

// GetAlert implements app.Store.
func (p *Postgres) GetAlert(ctx context.Context, id string) (domain.Alert, error) {
	return scanAlert(p.pool.QueryRow(ctx, "SELECT "+alertColumns+" FROM alerts WHERE alert_id = $1", id))
}

func collectAlerts(rows pgx.Rows) ([]domain.Alert, error) {
	defer rows.Close()
	var out []domain.Alert
	for rows.Next() {
		a, err := scanAlert(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ListAlerts implements app.Store (keyset pagination on raised_at DESC, alert_id DESC).
func (p *Postgres) ListAlerts(ctx context.Context, q app.AlertQuery) ([]domain.Alert, error) {
	statuses := make([]string, 0, len(q.Statuses))
	for _, s := range q.Statuses {
		statuses = append(statuses, s.String())
	}
	limit := q.Limit
	if limit <= 0 {
		limit = app.MaxPageSize + 1
	}
	var afterAt *time.Time
	var afterID *string
	if !q.After.IsZero() {
		afterAt, afterID = &q.After.RaisedAt, &q.After.ID
	}
	rows, err := p.pool.Query(ctx, "SELECT "+alertColumns+` FROM alerts
		WHERE ($1 = '' OR patient_id::text = $1)
		  AND (cardinality($2::text[]) = 0 OR status = ANY($2))
		  AND ($3::timestamptz IS NULL OR (raised_at, alert_id) < ($3, $4::uuid))
		ORDER BY raised_at DESC, alert_id DESC LIMIT $5`, q.PatientID, statuses, afterAt, afterID, limit)
	if err != nil {
		return nil, err
	}
	return collectAlerts(rows)
}

// OpenAlerts implements app.Store.
func (p *Postgres) OpenAlerts(ctx context.Context, patientID string, since time.Time) ([]domain.Alert, error) {
	rows, err := p.pool.Query(ctx, "SELECT "+alertColumns+` FROM alerts
		WHERE patient_id = $1 AND status <> 'RESOLVED' AND raised_at >= $2 ORDER BY raised_at DESC`, patientID, since)
	if err != nil {
		return nil, err
	}
	return collectAlerts(rows)
}

// --- outbox -----------------------------------------------------------------------------------------------------

// PendingEvents implements app.Store.
func (p *Postgres) PendingEvents(ctx context.Context, limit int) ([]app.OutboxEvent, error) {
	rows, err := p.pool.Query(ctx, `SELECT event_id::text, topic, message_key, ce_type, ce_source, ce_subject, ce_time, content_type,
			correlation_id, traceparent, payload
		FROM outbox WHERE published_at IS NULL ORDER BY created_at LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []app.OutboxEvent
	for rows.Next() {
		var e app.OutboxEvent
		if err := rows.Scan(&e.ID, &e.Topic, &e.Key, &e.Type, &e.Source, &e.Subject, &e.Time, &e.ContentType,
			&e.CorrelationID, &e.TraceParent, &e.Payload); err != nil {
			return nil, err
		}
		e.Time = e.Time.UTC()
		out = append(out, e)
	}
	return out, rows.Err()
}

// MarkEventsPublished implements app.Store.
func (p *Postgres) MarkEventsPublished(ctx context.Context, ids []string) error {
	_, err := p.pool.Exec(ctx, "UPDATE outbox SET published_at = now() WHERE event_id = ANY($1::uuid[])", ids)
	return err
}

// PurgePublishedEvents implements app.Store.
func (p *Postgres) PurgePublishedEvents(ctx context.Context, before time.Time) (int64, error) {
	tag, err := p.pool.Exec(ctx, "DELETE FROM outbox WHERE published_at IS NOT NULL AND published_at < $1", before)
	return tag.RowsAffected(), err
}

// Ping implements app.Store.
func (p *Postgres) Ping(ctx context.Context) error { return p.pool.Ping(ctx) }
