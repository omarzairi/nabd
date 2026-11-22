// Package store holds the persistence adapters of the app.Store port: an in-memory adapter (unit tests, local
// runs without PostgreSQL) and a PostgreSQL adapter (pgx, embedded migrations).
package store

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// maxVitalsPerPatient bounds the memory adapter (retention also purges by age).
const maxVitalsPerPatient = 50_000

type vitalKey struct {
	device string
	seq    uint64
}

type memEvent struct {
	event       app.OutboxEvent
	published   bool
	publishedAt time.Time
}

// Memory is the in-memory adapter. It is safe for concurrent use.
type Memory struct {
	mu        sync.Mutex
	vitals    map[string][]domain.VitalSample
	vitalKeys map[vitalKey]struct{}
	alerts    map[string]domain.Alert
	outbox    []memEvent
	// Fail, when set, is called before each operation; a non-nil error makes the operation fail (fault injection
	// for tests).
	Fail func(op string) error
}

// NewMemory returns an empty in-memory store.
func NewMemory() *Memory {
	return &Memory{vitals: make(map[string][]domain.VitalSample), vitalKeys: make(map[vitalKey]struct{}), alerts: make(map[string]domain.Alert)}
}

func (m *Memory) fail(op string) error {
	if m.Fail != nil {
		return m.Fail(op)
	}
	return nil
}

// SaveVitals implements app.Store.
func (m *Memory) SaveVitals(_ context.Context, samples []domain.VitalSample) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("SaveVitals"); err != nil {
		return err
	}
	for _, s := range samples {
		if s.Sequence != 0 {
			k := vitalKey{s.DeviceID, s.Sequence}
			if _, dup := m.vitalKeys[k]; dup {
				continue
			}
			m.vitalKeys[k] = struct{}{}
		}
		list := append(m.vitals[s.PatientID], s)
		if len(list) > maxVitalsPerPatient {
			list = list[len(list)-maxVitalsPerPatient:]
		}
		m.vitals[s.PatientID] = list
	}
	return nil
}

// AggregateVitals implements app.Store.
func (m *Memory) AggregateVitals(_ context.Context, patientID string, from, to time.Time) ([]app.VitalAggregate, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("AggregateVitals"); err != nil {
		return nil, err
	}
	byType := make(map[domain.VitalType]*app.VitalAggregate)
	sums := make(map[domain.VitalType]float64)
	for _, s := range m.vitals[patientID] {
		if s.EffectiveAt.Before(from) || s.EffectiveAt.After(to) {
			continue
		}
		a, ok := byType[s.Type]
		if !ok {
			a = &app.VitalAggregate{Type: s.Type, Min: s.Value, Max: s.Value}
			byType[s.Type] = a
		}
		a.Min = min(a.Min, s.Value)
		a.Max = max(a.Max, s.Value)
		a.Count++
		sums[s.Type] += s.Value
		if !s.EffectiveAt.Before(a.LastTime) {
			a.Last, a.LastTime = s.Value, s.EffectiveAt
		}
	}
	out := make([]app.VitalAggregate, 0, len(byType))
	for t, a := range byType {
		a.Mean = sums[t] / float64(a.Count)
		out = append(out, *a)
	}
	slices.SortFunc(out, func(a, b app.VitalAggregate) int { return cmp.Compare(a.Type, b.Type) })
	return out, nil
}

// PurgeVitals implements app.Store.
func (m *Memory) PurgeVitals(_ context.Context, before time.Time) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var n int64
	for p, list := range m.vitals {
		kept := list[:0]
		for _, s := range list {
			if s.EffectiveAt.Before(before) {
				delete(m.vitalKeys, vitalKey{s.DeviceID, s.Sequence})
				n++
				continue
			}
			kept = append(kept, s)
		}
		m.vitals[p] = kept
	}
	return n, nil
}

// CreateAlert implements app.Store.
func (m *Memory) CreateAlert(_ context.Context, a domain.Alert, ev app.OutboxEvent) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("CreateAlert"); err != nil {
		return err
	}
	m.alerts[a.ID] = a.Clone()
	m.outbox = append(m.outbox, memEvent{event: ev})
	return nil
}

// AcknowledgeAlert implements app.Store.
func (m *Memory) AcknowledgeAlert(_ context.Context, id, by, note string, at time.Time,
	event func(domain.Alert) (app.OutboxEvent, error)) (domain.Alert, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("AcknowledgeAlert"); err != nil {
		return domain.Alert{}, false, err
	}
	a, ok := m.alerts[id]
	if !ok {
		return domain.Alert{}, false, app.ErrNotFound
	}
	if !a.AcknowledgedAt.IsZero() {
		return a.Clone(), false, nil
	}
	a.AcknowledgedAt, a.AcknowledgedBy, a.AckNote = at, by, note
	if a.Status == domain.AlertActive {
		a.Status = domain.AlertAcknowledged
	}
	ev, err := event(a)
	if err != nil {
		return domain.Alert{}, false, err
	}
	m.alerts[id] = a
	m.outbox = append(m.outbox, memEvent{event: ev})
	return a.Clone(), true, nil
}

// ResolveAlerts implements app.Store.
func (m *Memory) ResolveAlerts(_ context.Context, patientID string, except []domain.AlertType) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var n int64
	for id, a := range m.alerts {
		if a.PatientID == patientID && a.Status != domain.AlertResolved && !slices.Contains(except, a.Type) {
			a.Status = domain.AlertResolved
			m.alerts[id] = a
			n++
		}
	}
	return n, nil
}

// GetAlert implements app.Store.
func (m *Memory) GetAlert(_ context.Context, id string) (domain.Alert, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.alerts[id]
	if !ok {
		return domain.Alert{}, app.ErrNotFound
	}
	return a.Clone(), nil
}

func newestFirst(a, b domain.Alert) int {
	if c := b.RaisedAt.Compare(a.RaisedAt); c != 0 {
		return c
	}
	return cmp.Compare(b.ID, a.ID)
}

// ListAlerts implements app.Store.
func (m *Memory) ListAlerts(_ context.Context, q app.AlertQuery) ([]domain.Alert, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("ListAlerts"); err != nil {
		return nil, err
	}
	var out []domain.Alert
	for _, a := range m.alerts {
		if q.PatientID != "" && a.PatientID != q.PatientID {
			continue
		}
		if len(q.Statuses) > 0 && !slices.Contains(q.Statuses, a.Status) {
			continue
		}
		if !q.After.IsZero() && newestFirst(a, domain.Alert{RaisedAt: q.After.RaisedAt, ID: q.After.ID}) <= 0 {
			continue
		}
		out = append(out, a.Clone())
	}
	slices.SortFunc(out, newestFirst)
	if q.Limit > 0 && len(out) > q.Limit {
		out = out[:q.Limit]
	}
	return out, nil
}

// OpenAlerts implements app.Store.
func (m *Memory) OpenAlerts(_ context.Context, patientID string, since time.Time) ([]domain.Alert, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("OpenAlerts"); err != nil {
		return nil, err
	}
	var out []domain.Alert
	for _, a := range m.alerts {
		if a.PatientID == patientID && a.Status != domain.AlertResolved && !a.RaisedAt.Before(since) {
			out = append(out, a.Clone())
		}
	}
	slices.SortFunc(out, newestFirst)
	return out, nil
}

// PendingEvents implements app.Store.
func (m *Memory) PendingEvents(_ context.Context, limit int) ([]app.OutboxEvent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.fail("PendingEvents"); err != nil {
		return nil, err
	}
	var out []app.OutboxEvent
	for _, e := range m.outbox {
		if !e.published {
			out = append(out, e.event)
			if len(out) == limit {
				break
			}
		}
	}
	return out, nil
}

// MarkEventsPublished implements app.Store.
func (m *Memory) MarkEventsPublished(_ context.Context, ids []string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	for i := range m.outbox {
		if slices.Contains(ids, m.outbox[i].event.ID) {
			m.outbox[i].published = true
			m.outbox[i].publishedAt = now
		}
	}
	return nil
}

// PurgePublishedEvents implements app.Store.
func (m *Memory) PurgePublishedEvents(_ context.Context, before time.Time) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := m.outbox[:0]
	var n int64
	for _, e := range m.outbox {
		if e.published && e.publishedAt.Before(before) {
			n++
			continue
		}
		kept = append(kept, e)
	}
	m.outbox = kept
	return n, nil
}

// Ping implements app.Store.
func (m *Memory) Ping(context.Context) error { return m.fail("Ping") }

// Alerts returns every stored alert, newest first (test helper).
func (m *Memory) Alerts() []domain.Alert {
	out, _ := m.ListAlerts(context.Background(), app.AlertQuery{})
	return out
}

// Events returns every outbox event, in insertion order (test helper).
func (m *Memory) Events() []app.OutboxEvent {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]app.OutboxEvent, len(m.outbox))
	for i, e := range m.outbox {
		out[i] = e.event
	}
	return out
}
