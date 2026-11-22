// Package storetest is the contract test suite of the app.Store port: every adapter (memory, PostgreSQL) must
// pass it.
package storetest

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

const (
	patient1 = "0190a000-0000-7000-8000-000000000001"
	patient2 = "0190a000-0000-7000-8000-000000000002"
)

func newID() string { return uuid.Must(uuid.NewV7()).String() }

var base = time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)

func vital(patient, device string, t domain.VitalType, v float64, at time.Time, sequence uint64) domain.VitalSample {
	return domain.VitalSample{PatientID: patient, DeviceID: device, EffectiveAt: at, Type: t, LoincCode: t.LOINC(), Value: v,
		Unit: t.Unit(), Sequence: sequence}
}

func event(alert domain.Alert) app.OutboxEvent {
	return app.OutboxEvent{ID: newID(), Topic: "nabd.telemetry.alerts.v1", Key: alert.PatientID, Type: "tn.nabd.telemetry.alert.raised.v1",
		Source: "/nabd/telemetry", Subject: alert.PatientID, Time: alert.RaisedAt, ContentType: "application/json",
		CorrelationID: alert.ID, TraceParent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01", Payload: []byte(`{"alertId":"x"}`)}
}

func alert(patient string, typ domain.AlertType, raisedAt time.Time) domain.Alert {
	score := &domain.News2Score{Total: 9, Risk: domain.RiskHigh, Scale: domain.Spo2Scale1, Complete: true, RedParameter: domain.ParamPulse,
		ComputedAt: raisedAt, Components: []domain.News2Component{{Parameter: domain.ParamPulse, Value: 132, Points: 3}}}
	return domain.Alert{ID: newID(), PatientID: patient, DeviceID: "NBD-DEV-0001", Type: typ, Risk: domain.RiskHigh,
		Status: domain.AlertActive, Message: "Suspicion d’événement cardiaque — NEWS2 = 9 (risque élevé)", News2: score,
		Evidence: []domain.VitalSample{vital(patient, "NBD-DEV-0001", domain.HeartRate, 132, raisedAt.Add(-2*time.Second), 7)},
		RaisedAt: raisedAt}
}

// Run executes the suite; open returns an empty store.
func Run(t *testing.T, open func(t *testing.T) app.Store) {
	ctx := context.Background()

	t.Run("vitals are deduplicated and aggregated", func(t *testing.T) {
		s := open(t)
		samples := []domain.VitalSample{
			vital(patient1, "NBD-DEV-0001", domain.HeartRate, 70, base, 1),
			vital(patient1, "NBD-DEV-0001", domain.HeartRate, 90, base.Add(5*time.Second), 2),
			vital(patient1, "NBD-DEV-0001", domain.HeartRate, 80, base.Add(10*time.Second), 3),
			vital(patient1, "NBD-DEV-0001", domain.SpO2, 97, base.Add(10*time.Second), 4),
			vital(patient2, "NBD-DEV-0002", domain.HeartRate, 120, base, 1),
		}
		if err := s.SaveVitals(ctx, samples); err != nil {
			t.Fatal(err)
		}
		if err := s.SaveVitals(ctx, samples[:3]); err != nil { // re-sent: ignored
			t.Fatal(err)
		}
		aggs, err := s.AggregateVitals(ctx, patient1, base.Add(-time.Minute), base.Add(time.Minute))
		if err != nil {
			t.Fatal(err)
		}
		want := []app.VitalAggregate{
			{Type: domain.HeartRate, Min: 70, Max: 90, Mean: 80, Last: 80, LastTime: base.Add(10 * time.Second), Count: 3},
			{Type: domain.SpO2, Min: 97, Max: 97, Mean: 97, Last: 97, LastTime: base.Add(10 * time.Second), Count: 1},
		}
		if len(aggs) != len(want) {
			t.Fatalf("aggregates = %+v", aggs)
		}
		for i := range want {
			aggs[i].LastTime = aggs[i].LastTime.UTC()
			if aggs[i] != want[i] {
				t.Errorf("aggregate %d = %+v, want %+v", i, aggs[i], want[i])
			}
		}
		n, err := s.PurgeVitals(ctx, base.Add(time.Second))
		if err != nil || n != 2 {
			t.Errorf("purge = %d, %v (want 2)", n, err)
		}
	})

	t.Run("alerts round-trip with their outbox event", func(t *testing.T) {
		s := open(t)
		a := alert(patient1, domain.AlertSuspectedCardiacEvent, base)
		a.Fall = &domain.FallEvidence{ImpactG: 4.2, ImmobilitySeconds: 30}
		if err := s.CreateAlert(ctx, a, event(a)); err != nil {
			t.Fatal(err)
		}
		got, err := s.GetAlert(ctx, a.ID)
		if err != nil {
			t.Fatal(err)
		}
		got.News2.ComputedAt = got.News2.ComputedAt.UTC()
		for i := range got.Evidence {
			got.Evidence[i].EffectiveAt = got.Evidence[i].EffectiveAt.UTC()
		}
		if !reflect.DeepEqual(got, a) {
			t.Errorf("round trip:\n got %+v\nwant %+v", got, a)
		}
		if _, err := s.GetAlert(ctx, newID()); !errors.Is(err, app.ErrNotFound) {
			t.Errorf("unknown alert: %v", err)
		}
		pending, err := s.PendingEvents(ctx, 10)
		if err != nil || len(pending) != 1 || pending[0].CorrelationID != a.ID || string(pending[0].Payload) != `{"alertId":"x"}` {
			t.Fatalf("pending = %+v, %v", pending, err)
		}
		if err := s.MarkEventsPublished(ctx, []string{pending[0].ID}); err != nil {
			t.Fatal(err)
		}
		if pending, _ := s.PendingEvents(ctx, 10); len(pending) != 0 {
			t.Errorf("published event still pending")
		}
		if n, err := s.PurgePublishedEvents(ctx, time.Now().Add(time.Minute)); err != nil || n != 1 {
			t.Errorf("purge published = %d, %v", n, err)
		}
	})

	t.Run("acknowledgement is idempotent and transactional", func(t *testing.T) {
		s := open(t)
		a := alert(patient1, domain.AlertTachycardia, base)
		if err := s.CreateAlert(ctx, a, event(a)); err != nil {
			t.Fatal(err)
		}
		ackAt := base.Add(2 * time.Minute)
		mk := func(x domain.Alert) (app.OutboxEvent, error) { return event(x), nil }
		first, changed, err := s.AcknowledgeAlert(ctx, a.ID, "dr.belhadj", "Vu", ackAt, mk)
		if err != nil || !changed || first.Status != domain.AlertAcknowledged || first.AcknowledgedBy != "dr.belhadj" {
			t.Fatalf("first = %+v changed=%v err=%v", first, changed, err)
		}
		second, changed, err := s.AcknowledgeAlert(ctx, a.ID, "inf.ayari", "", ackAt.Add(time.Minute), mk)
		if err != nil || changed || second.AcknowledgedBy != "dr.belhadj" || !second.AcknowledgedAt.Equal(ackAt) {
			t.Fatalf("second = %+v changed=%v err=%v", second, changed, err)
		}
		if pending, _ := s.PendingEvents(ctx, 10); len(pending) != 2 {
			t.Errorf("want 2 outbox events (raised + acknowledged), got %d", len(pending))
		}
		failing := errors.New("encoder failure")
		b := alert(patient1, domain.AlertHypoxemia, base.Add(time.Minute))
		_ = s.CreateAlert(ctx, b, event(b))
		if _, _, err := s.AcknowledgeAlert(ctx, b.ID, "dr.belhadj", "", ackAt, func(domain.Alert) (app.OutboxEvent, error) {
			return app.OutboxEvent{}, failing
		}); !errors.Is(err, failing) {
			t.Fatalf("want the event error, got %v", err)
		}
		if got, _ := s.GetAlert(ctx, b.ID); !got.AcknowledgedAt.IsZero() {
			t.Error("acknowledgement committed without its event")
		}
		if _, _, err := s.AcknowledgeAlert(ctx, newID(), "dr.belhadj", "", ackAt, mk); !errors.Is(err, app.ErrNotFound) {
			t.Errorf("unknown alert: %v", err)
		}
	})

	t.Run("alerts are listed newest first with keyset pagination", func(t *testing.T) {
		s := open(t)
		var ids []string
		for i := range 5 {
			a := alert(patient1, domain.AlertTachycardia, base.Add(time.Duration(i)*time.Minute))
			ids = append(ids, a.ID)
			if err := s.CreateAlert(ctx, a, event(a)); err != nil {
				t.Fatal(err)
			}
		}
		other := alert(patient2, domain.AlertHypoxemia, base.Add(10*time.Minute))
		_ = s.CreateAlert(ctx, other, event(other))

		page, err := s.ListAlerts(ctx, app.AlertQuery{PatientID: patient1, Limit: 2})
		if err != nil || len(page) != 2 || page[0].ID != ids[4] || page[1].ID != ids[3] {
			t.Fatalf("page 1 = %v, %v", page, err)
		}
		next, _ := s.ListAlerts(ctx, app.AlertQuery{PatientID: patient1, Limit: 10,
			After: app.AlertCursor{RaisedAt: page[1].RaisedAt, ID: page[1].ID}})
		if len(next) != 3 || next[0].ID != ids[2] || next[2].ID != ids[0] {
			t.Fatalf("page 2 = %v", next)
		}
		all, _ := s.ListAlerts(ctx, app.AlertQuery{Limit: 10})
		if len(all) != 6 || all[0].ID != other.ID {
			t.Errorf("all patients = %d alerts", len(all))
		}
		_, _, _ = s.AcknowledgeAlert(ctx, ids[0], "dr.belhadj", "", base, func(x domain.Alert) (app.OutboxEvent, error) { return event(x), nil })
		acked, _ := s.ListAlerts(ctx, app.AlertQuery{Statuses: []domain.AlertStatus{domain.AlertAcknowledged}, Limit: 10})
		if len(acked) != 1 || acked[0].ID != ids[0] {
			t.Errorf("acknowledged = %v", acked)
		}
	})

	t.Run("open alerts and resolution", func(t *testing.T) {
		s := open(t)
		old := alert(patient1, domain.AlertTachycardia, base.Add(-7*time.Hour))
		recent := alert(patient1, domain.AlertHypoxemia, base)
		fallen := alert(patient1, domain.AlertFall, base.Add(time.Minute))
		for _, a := range []domain.Alert{old, recent, fallen} {
			if err := s.CreateAlert(ctx, a, event(a)); err != nil {
				t.Fatal(err)
			}
		}
		open, err := s.OpenAlerts(ctx, patient1, base.Add(-6*time.Hour))
		if err != nil || len(open) != 2 {
			t.Fatalf("open = %v, %v", open, err)
		}
		n, err := s.ResolveAlerts(ctx, patient1, []domain.AlertType{domain.AlertFall})
		if err != nil || n != 2 {
			t.Fatalf("resolved = %d, %v", n, err)
		}
		if got, _ := s.GetAlert(ctx, fallen.ID); got.Status != domain.AlertActive {
			t.Errorf("a FALL alert is not closed by vital-sign recovery")
		}
		if open, _ := s.OpenAlerts(ctx, patient1, base.Add(-6*time.Hour)); len(open) != 1 || open[0].ID != fallen.ID {
			t.Errorf("open after resolution = %v", open)
		}
	})
}
