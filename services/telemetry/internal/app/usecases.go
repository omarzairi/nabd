package app

import (
	"context"
	"log/slog"
	"slices"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// DefaultPageSize and MaxPageSize bound ListAlerts (contract: default 20, maximum 100).
const (
	DefaultPageSize = 20
	MaxPageSize     = 100
)

// AlertService implements the AlertService use cases.
type AlertService struct {
	store  Store
	events EventFactory
	clock  Clock
	log    *slog.Logger
	alerts *Broker[domain.Alert]
	notify func()
}

// NewAlertService wires the alert use cases; alerts is the broker fed by the Ingestor.
func NewAlertService(store Store, events EventFactory, clock Clock, log *slog.Logger, alerts *Broker[domain.Alert], notify func()) *AlertService {
	if notify == nil {
		notify = func() {}
	}
	return &AlertService{store: store, events: events, clock: clock, log: log, alerts: alerts, notify: notify}
}

// Get returns one alert (ErrNotFound when unknown).
func (s *AlertService) Get(ctx context.Context, id string) (domain.Alert, error) {
	return s.store.GetAlert(ctx, id)
}

// Acknowledge acknowledges an alert and publishes alert.acknowledged through the outbox. Acknowledging an
// already acknowledged alert returns it unchanged (idempotent).
func (s *AlertService) Acknowledge(ctx context.Context, id, by, note string) (domain.Alert, error) {
	at := s.clock().UTC().Truncate(time.Millisecond)
	alert, changed, err := s.store.AcknowledgeAlert(ctx, id, by, note, at, func(a domain.Alert) (OutboxEvent, error) {
		return s.events.AlertAcknowledged(ctx, a)
	})
	if err != nil {
		return domain.Alert{}, err
	}
	if changed {
		s.notify()
		s.log.InfoContext(ctx, "alert acknowledged", "correlation_id", alert.ID, "acknowledged_by", by)
	}
	return alert, nil
}

// List returns one page of alerts (most recent first) and the cursor of the next page (zero when none).
func (s *AlertService) List(ctx context.Context, q AlertQuery) ([]domain.Alert, AlertCursor, error) {
	if q.Limit <= 0 {
		q.Limit = DefaultPageSize
	}
	q.Limit = min(q.Limit, MaxPageSize)
	want := q.Limit
	q.Limit++ // one more to know whether another page exists
	alerts, err := s.store.ListAlerts(ctx, q)
	if err != nil {
		return nil, AlertCursor{}, err
	}
	if len(alerts) <= want {
		return alerts, AlertCursor{}, nil
	}
	alerts = alerts[:want]
	last := alerts[len(alerts)-1]
	return alerts, AlertCursor{RaisedAt: last.RaisedAt, ID: last.ID}, nil
}

// AlertFilter selects the alerts of a subscription.
type AlertFilter struct {
	PatientIDs []string // empty = every patient
	Types      []domain.AlertType
	MinRisk    domain.RiskLevel
}

// Matches reports whether the alert passes the filter.
func (f AlertFilter) Matches(a domain.Alert) bool {
	if len(f.PatientIDs) > 0 && !slices.Contains(f.PatientIDs, a.PatientID) {
		return false
	}
	if len(f.Types) > 0 && !slices.Contains(f.Types, a.Type) {
		return false
	}
	return a.Risk >= f.MinRisk
}

// Subscribe streams the alerts raised from now on that match the filter.
func (s *AlertService) Subscribe(f AlertFilter) *Subscription[domain.Alert] {
	return s.alerts.Subscribe(f.Matches)
}

// MonitoringService implements the MonitoringService use cases.
type MonitoringService struct {
	store  Store
	ingest *Ingestor
	clock  Clock
}

// NewMonitoringService wires the monitoring use cases.
func NewMonitoringService(store Store, ingest *Ingestor, clock Clock) *MonitoringService {
	return &MonitoringService{store: store, ingest: ingest, clock: clock}
}

// Window is the result of GetVitalsWindow.
type Window struct {
	PatientID     string
	Start, End    time.Time
	Aggregates    []VitalAggregate
	News2         *domain.News2Score
	Consciousness domain.Consciousness
}

// VitalsWindow aggregates a patient's vitals over the sliding window ending now.
func (m *MonitoringService) VitalsWindow(ctx context.Context, patientID string, width time.Duration) (Window, error) {
	end := m.clock().UTC()
	start := end.Add(-width)
	aggs, err := m.store.AggregateVitals(ctx, patientID, start, end)
	if err != nil {
		return Window{}, err
	}
	live := m.ingest.LiveState(patientID)
	return Window{PatientID: patientID, Start: start, End: end, Aggregates: aggs, News2: live.News2,
		Consciousness: live.Consciousness}, nil
}

// Watch streams a patient's vitals (types empty = all).
func (m *MonitoringService) Watch(patientID string, types []domain.VitalType) *Subscription[domain.VitalSample] {
	return m.ingest.Vitals.Subscribe(func(v domain.VitalSample) bool {
		return v.PatientID == patientID && (len(types) == 0 || slices.Contains(types, v.Type))
	})
}
