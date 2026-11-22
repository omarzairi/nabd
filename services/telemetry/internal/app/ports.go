// Package app is the application layer of telemetry (hexagonal architecture): ingestion sessions, alert and
// monitoring use cases. It depends only on the domain, the pure rule packages and the ports declared here;
// adapters (gRPC, PostgreSQL, Kafka) implement or drive them.
package app

import (
	"context"
	"errors"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// Errors returned by the use cases; adapters map them to protocol errors.
var (
	ErrNotFound        = errors.New("not found")
	ErrUnknownDevice   = errors.New("unknown device")
	ErrDeviceNotPaired = errors.New("device not paired with patient")
	ErrSessionMismatch = errors.New("message does not belong to the session")
	ErrSlowSubscriber  = errors.New("subscriber too slow")
)

// OutboxEvent is an integration event waiting in the transactional outbox (Transactional Outbox pattern): it is
// written in the same transaction as the state change and published later by the OutboxRelay. Fields map to the
// CloudEvents 1.0 binary-mode Kafka headers.
type OutboxEvent struct {
	ID            string // ce_id (UUIDv7)
	Topic         string
	Key           string // Kafka key = patientId
	Type          string // ce_type
	Source        string // ce_source
	Subject       string // ce_subject = patientId
	Time          time.Time
	ContentType   string
	CorrelationID string // correlationid header
	TraceParent   string // traceparent header (W3C)
	Payload       []byte
}

// VitalAggregate is the aggregate of one vital type over a window.
type VitalAggregate struct {
	Type     domain.VitalType
	Min      float64
	Max      float64
	Mean     float64
	Last     float64
	LastTime time.Time
	Count    uint32
}

// AlertQuery filters ListAlerts (most recent first, keyset pagination).
type AlertQuery struct {
	PatientID string // empty = all patients
	Statuses  []domain.AlertStatus
	Limit     int
	// After is the cursor of the last alert of the previous page (zero = first page).
	After AlertCursor
}

// AlertCursor is a keyset pagination cursor (raised_at DESC, alert_id DESC).
type AlertCursor struct {
	RaisedAt time.Time
	ID       string
}

// IsZero reports whether the cursor designates the first page.
func (c AlertCursor) IsZero() bool { return c.ID == "" }

// Store is the persistence port (alerts, transactional outbox, recent vitals).
type Store interface {
	// SaveVitals persists samples; idempotent on (device_id, sequence).
	SaveVitals(ctx context.Context, samples []domain.VitalSample) error
	// AggregateVitals returns per-type aggregates of a patient's vitals in [from, to].
	AggregateVitals(ctx context.Context, patientID string, from, to time.Time) ([]VitalAggregate, error)
	// PurgeVitals deletes vitals older than the given instant (retention).
	PurgeVitals(ctx context.Context, before time.Time) (int64, error)

	// CreateAlert stores a new alert and its outbox event atomically.
	CreateAlert(ctx context.Context, alert domain.Alert, event OutboxEvent) error
	// AcknowledgeAlert acknowledges an alert atomically with its outbox event. When the alert is already
	// acknowledged it is returned unchanged with changed=false and no event is stored (idempotent operation).
	AcknowledgeAlert(ctx context.Context, id, by, note string, at time.Time,
		event func(domain.Alert) (OutboxEvent, error)) (alert domain.Alert, changed bool, err error)
	// ResolveAlerts marks the open (ACTIVE or ACKNOWLEDGED) alerts of a patient as RESOLVED, except the given types.
	ResolveAlerts(ctx context.Context, patientID string, except []domain.AlertType) (int64, error)
	GetAlert(ctx context.Context, id string) (domain.Alert, error)
	ListAlerts(ctx context.Context, q AlertQuery) ([]domain.Alert, error)
	// OpenAlerts returns a patient's unresolved alerts raised since the given instant.
	OpenAlerts(ctx context.Context, patientID string, since time.Time) ([]domain.Alert, error)

	// PendingEvents returns unpublished outbox events, oldest first.
	PendingEvents(ctx context.Context, limit int) ([]OutboxEvent, error)
	// MarkEventsPublished flags outbox events as published.
	MarkEventsPublished(ctx context.Context, ids []string) error
	// PurgePublishedEvents deletes outbox events published before the given instant.
	PurgePublishedEvents(ctx context.Context, before time.Time) (int64, error)

	Ping(ctx context.Context) error
}

// Publisher is the messaging port (Kafka).
type Publisher interface {
	// Publish sends outbox events synchronously; it returns once the broker acknowledged every event.
	Publish(ctx context.Context, events []OutboxEvent) error
	// PublishVitalsBatch sends a high-frequency vitals batch, fire-and-forget (non-decisional stream).
	PublishVitalsBatch(ctx context.Context, batch VitalsBatch)
	Ping(ctx context.Context) error
}

// EventFactory builds the CloudEvents of the alerts (payload mapping is a messaging-adapter concern).
type EventFactory interface {
	AlertRaised(ctx context.Context, alert domain.Alert) (OutboxEvent, error)
	AlertAcknowledged(ctx context.Context, alert domain.Alert) (OutboxEvent, error)
}

// VitalsBatch is a batch of one patient's vitals over a short window (→ nabd.events.v1.VitalsBatchEvent).
type VitalsBatch struct {
	BatchID     string
	PatientID   string
	DeviceID    string
	WindowStart time.Time
	WindowEnd   time.Time
	Samples     []domain.VitalSample
	News2       *domain.News2Score
}

// Clock returns the current time (injectable for tests).
type Clock func() time.Time

// IDGenerator returns a new UUIDv7 string.
type IDGenerator func() string
