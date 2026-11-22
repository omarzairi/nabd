package app_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/kafka"
	"github.com/nabd/platform/services/telemetry/internal/store"
)

const (
	patient1 = "0190a000-0000-7000-8000-000000000001"
	device1  = "NBD-DEV-0001"
	patient5 = "0190a000-0000-7000-8000-000000000005"
	device5  = "NBD-DEV-0005"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) Now() time.Time      { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) Add(d time.Duration) { c.mu.Lock(); c.t = c.t.Add(d); c.mu.Unlock() }

func newID() string { return uuid.Must(uuid.NewV7()).String() }

type fixture struct {
	t     *testing.T
	ctx   context.Context
	clock *clock
	store *store.Memory
	ing   *app.Ingestor
	seq   uint64
}

var profiles = []domain.PatientProfile{
	{PatientID: patient1, DeviceID: device1, Spo2Scale: domain.Spo2Scale1},
	{PatientID: patient5, DeviceID: device5, Spo2Scale: domain.Spo2Scale1},
}

func newFixture(t *testing.T) *fixture {
	return newFixtureWithStore(t, store.NewMemory())
}

func newFixtureWithStore(t *testing.T, st *store.Memory) *fixture {
	c := &clock{t: time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)}
	log := slog.New(slog.NewJSONHandler(io.Discard, nil))
	ing := app.NewIngestor(app.DefaultIngestConfig(), app.IngestorDeps{
		Store: st, Events: kafka.Events{NewID: newID}, Clock: c.Now, NewID: newID, Log: log, Profiles: profiles,
	})
	return &fixture{t: t, ctx: context.Background(), clock: c, store: st, ing: ing, seq: 1000}
}

var allVitals = []domain.VitalType{domain.HeartRate, domain.RespiratoryRate, domain.SpO2, domain.SystolicBP, domain.DiastolicBP, domain.Temperature}

func (f *fixture) open(interval uint32) (*app.Session, []app.Outbound) {
	f.t.Helper()
	s, out, err := f.ing.OpenSession(f.ctx, app.Hello{DeviceID: device1, PatientID: patient1, FirmwareVersion: "1.4.2",
		Capabilities: allVitals, SamplingIntervalMs: interval})
	if err != nil {
		f.t.Fatalf("open session: %v", err)
	}
	if err := s.HandleConsciousness(device1, patient1, domain.ConsciousnessAlert, f.clock.Now()); err != nil {
		f.t.Fatal(err)
	}
	return s, out
}

type tick struct {
	at      time.Time
	samples []domain.VitalSample
}

// newTick builds a complete tick (HR, RR, SpO2, SBP, DBP, temperature) with fresh sequence numbers.
func (f *fixture) newTick(hr, rr, spo2, sbp float64) tick {
	f.clock.Add(5 * time.Second)
	at := f.clock.Now()
	values := map[domain.VitalType]float64{domain.HeartRate: hr, domain.RespiratoryRate: rr, domain.SpO2: spo2,
		domain.SystolicBP: sbp, domain.DiastolicBP: 80, domain.Temperature: 36.8}
	tk := tick{at: at}
	for _, vt := range allVitals {
		f.seq++
		tk.samples = append(tk.samples, domain.VitalSample{PatientID: patient1, DeviceID: device1, EffectiveAt: at,
			Type: vt, LoincCode: vt.LOINC(), Value: values[vt], Unit: vt.Unit(), Sequence: f.seq})
	}
	return tk
}

func (f *fixture) send(s *app.Session, tk tick) ([]app.Outbound, error) {
	var out []app.Outbound
	for _, v := range tk.samples {
		o, err := s.HandleVital(f.ctx, v)
		if err != nil {
			return out, err
		}
		out = append(out, o...)
	}
	return out, nil
}

func (f *fixture) mustSend(s *app.Session, tk tick) []app.Outbound {
	f.t.Helper()
	out, err := f.send(s, tk)
	if err != nil {
		f.t.Fatalf("send: %v", err)
	}
	return out
}

func commands(out []app.Outbound, kind app.CommandKind) []app.Command {
	var cmds []app.Command
	for _, o := range out {
		if o.Command != nil && o.Command.Kind == kind {
			cmds = append(cmds, *o.Command)
		}
	}
	return cmds
}

func lastAck(out []app.Outbound) (uint64, bool) {
	var seq uint64
	found := false
	for _, o := range out {
		if o.Ack != nil {
			seq, found = o.Ack.Sequence, true
		}
	}
	return seq, found
}

func TestReconnectWithResentSamplesRaisesNoDuplicateAlert(t *testing.T) {
	f := newFixture(t)
	s1, _ := f.open(5000)
	hypox1, hypox2 := f.newTick(74, 16, 85, 132), f.newTick(74, 16, 85, 132)
	f.mustSend(s1, hypox1)
	f.mustSend(s1, hypox2)
	s1.Close(f.ctx) // the stream breaks before the device saw the acknowledgements

	s2, _ := f.open(5000)
	f.mustSend(s2, hypox1) // re-sent: dropped by the Idempotent Receiver
	f.mustSend(s2, hypox2)
	if n := len(f.store.Alerts()); n != 0 {
		t.Fatalf("re-sent samples counted twice: %d alert(s)", n)
	}
	hypox3 := f.newTick(74, 16, 85, 132)
	f.mustSend(s2, hypox3) // third distinct abnormal tick: the state resumed across sessions
	if n := len(f.store.Alerts()); n != 1 {
		t.Fatalf("want 1 alert, got %d", n)
	}
	s2.Close(f.ctx)

	s3, _ := f.open(5000)
	for _, tk := range []tick{hypox1, hypox2, hypox3} {
		f.mustSend(s3, tk)
	}
	f.mustSend(s3, f.newTick(74, 16, 85, 132))
	alerts := f.store.Alerts()
	if len(alerts) != 1 || alerts[0].Type != domain.AlertHypoxemia {
		t.Fatalf("want exactly one HYPOXEMIA alert, got %+v", alerts)
	}
	if n := len(f.store.Events()); n != 1 {
		t.Errorf("want one alert.raised in the outbox, got %d", n)
	}
}

func TestAcknowledgementsAreCumulativeAndCoverPersistedSamplesOnly(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	tk := f.newTick(74, 16, 97, 132)
	out, _ := f.send(s, tick{at: tk.at, samples: tk.samples[:5]})
	if _, ok := lastAck(out); ok {
		t.Fatal("acknowledged an incomplete tick")
	}
	out = f.mustSend(s, tick{at: tk.at, samples: tk.samples[5:]})
	if seq, ok := lastAck(out); !ok || seq != tk.samples[5].Sequence {
		t.Fatalf("ack = %d (%v), want %d", seq, ok, tk.samples[5].Sequence)
	}

	f.store.Fail = func(op string) error {
		if op == "SaveVitals" {
			return errors.New("database unavailable")
		}
		return nil
	}
	if _, err := f.send(s, f.newTick(74, 16, 97, 132)); err == nil {
		t.Fatal("want an error when vitals cannot be persisted")
	}
}

func TestIdleTickIsCompletedByTheTimer(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	tk := f.newTick(74, 16, 97, 132)
	f.mustSend(s, tick{at: tk.at, samples: tk.samples[:2]}) // the device lost the other measurements
	f.clock.Add(3 * time.Second)
	out, err := s.Tick(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if seq, ok := lastAck(out); !ok || seq != tk.samples[1].Sequence {
		t.Fatalf("partial tick not completed by the timer (ack %d %v)", seq, ok)
	}
}

func TestSamplingRateIsIncreasedWhenConfirmedRiskReachesMedium(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	var out []app.Outbound
	for range 2 {
		out = append(out, f.mustSend(s, f.newTick(125, 22, 95, 124))...) // NEWS2 5: MEDIUM, not yet confirmed
	}
	if len(commands(out, app.CommandIncreaseSamplingRate)) != 0 {
		t.Fatal("sampling increased before the risk was confirmed")
	}
	out = f.mustSend(s, f.newTick(125, 22, 95, 124))
	inc := commands(out, app.CommandIncreaseSamplingRate)
	if len(inc) != 1 || inc[0].IntervalMs != 2000 || inc[0].TriggerRisk != domain.RiskMedium || inc[0].Duration <= 0 {
		t.Fatalf("want one IncreaseSamplingRate(2000 ms, MEDIUM), got %+v", inc)
	}
	if len(commands(out, app.CommandRequestConsciousnessCheck)) != 1 {
		t.Error("want a consciousness reassessment with the boost")
	}
	out = f.mustSend(s, f.newTick(125, 22, 95, 124))
	if len(commands(out, app.CommandIncreaseSamplingRate)) != 0 {
		t.Error("command repeated while the risk is unchanged")
	}
	out = nil
	for range 3 {
		out = append(out, f.mustSend(s, f.newTick(135, 26, 92, 124))...) // escalation to HIGH
	}
	if inc := commands(out, app.CommandIncreaseSamplingRate); len(inc) != 1 || inc[0].IntervalMs != 1000 {
		t.Fatalf("want IncreaseSamplingRate(1000 ms) on HIGH, got %+v", inc)
	}

	// Reconnection with the nominal period: the boost is re-sent.
	s.Close(f.ctx)
	_, hello := f.open(5000)
	if inc := commands(hello, app.CommandIncreaseSamplingRate); len(inc) != 1 || inc[0].IntervalMs != 1000 {
		t.Fatalf("boost not restored on reconnection: %+v", hello)
	}

	// Recovery: alerts resolved, nominal period restored.
	s2, _ := f.open(1000)
	out = nil
	for range 3 {
		out = append(out, f.mustSend(s2, f.newTick(74, 16, 98, 124))...)
	}
	if len(commands(out, app.CommandRestoreSamplingRate)) != 1 {
		t.Fatalf("want RestoreSamplingRate after recovery, got %+v", out)
	}
	for _, a := range f.store.Alerts() {
		if a.Status != domain.AlertResolved {
			t.Errorf("alert %s still %v after recovery", a.Type, a.Status)
		}
	}
}

func TestNewSessionSupersedesThePreviousOne(t *testing.T) {
	f := newFixture(t)
	s1, _ := f.open(5000)
	f.open(5000)
	select {
	case <-s1.Superseded():
	default:
		t.Fatal("the first session was not told it was superseded")
	}
}

func TestPairingIsEnforced(t *testing.T) {
	f := newFixture(t)
	_, _, err := f.ing.OpenSession(f.ctx, app.Hello{DeviceID: "NBD-DEV-0999", PatientID: patient1})
	if !errors.Is(err, app.ErrUnknownDevice) {
		t.Errorf("unknown device: got %v", err)
	}
	_, _, err = f.ing.OpenSession(f.ctx, app.Hello{DeviceID: device1, PatientID: patient5})
	if !errors.Is(err, app.ErrDeviceNotPaired) {
		t.Errorf("device of another patient: got %v", err)
	}
	s, _ := f.open(5000)
	v := domain.VitalSample{PatientID: patient5, DeviceID: device1, Type: domain.HeartRate}
	if _, err := s.HandleVital(f.ctx, v); !errors.Is(err, app.ErrSessionMismatch) {
		t.Errorf("sample of another patient: got %v", err)
	}
}

func TestConsciousnessIsRequestedWhenUnknown(t *testing.T) {
	f := newFixture(t)
	_, out, err := f.ing.OpenSession(f.ctx, app.Hello{DeviceID: device1, PatientID: patient1, Capabilities: allVitals, SamplingIntervalMs: 5000})
	if err != nil {
		t.Fatal(err)
	}
	if len(commands(out, app.CommandRequestConsciousnessCheck)) != 1 {
		t.Fatalf("want a RequestConsciousnessCheck at session start, got %+v", out)
	}
}

func TestConfirmedFallRaisesAHighRiskAlert(t *testing.T) {
	f := newFixture(t)
	s, _, err := f.ing.OpenSession(f.ctx, app.Hello{DeviceID: device5, PatientID: patient5, Capabilities: allVitals, SamplingIntervalMs: 5000})
	if err != nil {
		t.Fatal(err)
	}
	at := f.clock.Now()
	var out []app.Outbound
	motion := func(ax, ay, az float64, n int) {
		for range n {
			at = at.Add(100 * time.Millisecond)
			f.seq++
			o, err := s.HandleMotion(f.ctx, domain.MotionSample{PatientID: patient5, DeviceID: device5, EffectiveAt: at,
				Ax: ax, Ay: ay, Az: az, Sequence: f.seq})
			if err != nil {
				t.Fatal(err)
			}
			out = append(out, o...)
		}
	}
	motion(0, 0, 1, 10)        // upright
	motion(0.05, 0.05, 0.1, 4) // free fall 400 ms
	motion(2.4, 1.2, 3.3, 1)   // impact ≈ 4.2 g
	motion(1, 0.02, 0.02, 301) // lying still 30 s
	alerts := f.store.Alerts()
	if len(alerts) != 1 {
		t.Fatalf("want one FALL alert, got %+v", alerts)
	}
	a := alerts[0]
	if a.Type != domain.AlertFall || a.Risk != domain.RiskHigh || a.Fall == nil || a.Fall.ImmobilitySeconds != 30 || a.Fall.ImpactG < 4.1 {
		t.Errorf("alert = %+v (fall %+v)", a, a.Fall)
	}
	if inc := commands(out, app.CommandIncreaseSamplingRate); len(inc) != 1 || inc[0].IntervalMs != 1000 {
		t.Errorf("want IncreaseSamplingRate(1000 ms) after a fall, got %+v", inc)
	}
}

// Review fix 6: the 1 s sampling commanded after a fall is restored once the post-fall observation period is over
// and the vital signs are normal.
func TestSamplingIsRestoredAfterTheFallObservationPeriod(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	at := f.clock.Now()
	var out []app.Outbound
	motion := func(ax, ay, az float64, n int) {
		for range n {
			at = at.Add(100 * time.Millisecond)
			f.seq++
			o, err := s.HandleMotion(f.ctx, domain.MotionSample{PatientID: patient1, DeviceID: device1, EffectiveAt: at, Ax: ax, Ay: ay, Az: az, Sequence: f.seq})
			if err != nil {
				t.Fatal(err)
			}
			out = append(out, o...)
		}
	}
	motion(0, 0, 1, 10)
	motion(0.05, 0.05, 0.1, 4)
	motion(2.4, 1.2, 3.3, 1)
	motion(1, 0.02, 0.02, 301)
	if len(commands(out, app.CommandIncreaseSamplingRate)) != 1 {
		t.Fatalf("setup: want the fall boost, got %+v", out)
	}
	out = nil
	f.clock.Add(time.Minute)
	for range 3 {
		out = append(out, f.mustSend(s, f.newTick(74, 16, 97, 132))...)
	}
	if len(commands(out, app.CommandRestoreSamplingRate)) != 0 {
		t.Fatal("sampling restored during the post-fall observation period")
	}
	f.clock.Add(16 * time.Minute)
	out = f.mustSend(s, f.newTick(74, 16, 97, 132))
	tick, err := s.Tick(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	out = append(out, tick...)
	out = append(out, f.mustSend(s, f.newTick(74, 16, 97, 132))...)
	if n := len(commands(out, app.CommandRestoreSamplingRate)); n != 1 {
		t.Fatalf("want one RestoreSamplingRate after the observation period, got %d", n)
	}
}

func TestAlertPersistenceFailureIsRetried(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	failing := true
	f.store.Fail = func(op string) error {
		if op == "CreateAlert" && failing {
			return errors.New("database unavailable")
		}
		return nil
	}
	for range 3 {
		f.mustSend(s, f.newTick(74, 16, 85, 132))
	}
	if len(f.store.Alerts()) != 0 {
		t.Fatal("alert stored despite the failure")
	}
	failing = false
	if _, err := s.Tick(f.ctx); err != nil {
		t.Fatal(err)
	}
	if n := len(f.store.Alerts()); n != 1 {
		t.Fatalf("want the alert stored on retry, got %d", n)
	}
	f.mustSend(s, f.newTick(74, 16, 85, 132))
	if n := len(f.store.Alerts()); n != 1 {
		t.Fatalf("retry duplicated the alert: %d", n)
	}
}

func TestRestartRehydratesTheOpenEpisode(t *testing.T) {
	st := store.NewMemory()
	f := newFixtureWithStore(t, st)
	s, _ := f.open(5000)
	for range 3 {
		f.mustSend(s, f.newTick(74, 16, 85, 132))
	}
	if len(st.Alerts()) != 1 {
		t.Fatal("setup: want one alert")
	}

	restarted := newFixtureWithStore(t, st) // new process, same database
	restarted.clock.t = f.clock.Now()
	restarted.seq = f.seq
	s2, _ := restarted.open(5000)
	for range 5 {
		restarted.mustSend(s2, restarted.newTick(74, 16, 85, 132))
	}
	if n := len(st.Alerts()); n != 1 {
		t.Fatalf("restart raised the same alert again: %d alerts", n)
	}
}

type fakePublisher struct {
	mu      sync.Mutex
	events  []app.OutboxEvent
	batches []app.VitalsBatch
	err     error
}

func (p *fakePublisher) Publish(_ context.Context, events []app.OutboxEvent) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.err != nil {
		return p.err
	}
	p.events = append(p.events, events...)
	return nil
}
func (p *fakePublisher) PublishVitalsBatch(_ context.Context, b app.VitalsBatch) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.batches = append(p.batches, b)
}
func (p *fakePublisher) Ping(context.Context) error { return nil }

func TestOutboxRelayPublishesOnceAndRetriesOnFailure(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	for range 3 {
		f.mustSend(s, f.newTick(74, 16, 85, 132))
	}
	pub := &fakePublisher{err: errors.New("broker unavailable")}
	relay := app.NewOutboxRelay(f.store, pub, slog.New(slog.NewJSONHandler(io.Discard, nil)), time.Second)
	if err := relay.Drain(f.ctx); err == nil {
		t.Fatal("want the broker error")
	}
	pub.err = nil
	if err := relay.Drain(f.ctx); err != nil {
		t.Fatal(err)
	}
	if err := relay.Drain(f.ctx); err != nil {
		t.Fatal(err)
	}
	if len(pub.events) != 1 || pub.events[0].Type != kafka.TypeAlertRaised || pub.events[0].Key != patient1 {
		t.Fatalf("published %+v", pub.events)
	}
	if pub.events[0].CorrelationID != f.store.Alerts()[0].ID {
		t.Error("correlationid must be the alertId")
	}
}

func TestAcknowledgeIsIdempotent(t *testing.T) {
	f := newFixture(t)
	s, _ := f.open(5000)
	for range 3 {
		f.mustSend(s, f.newTick(74, 16, 85, 132))
	}
	id := f.store.Alerts()[0].ID
	svc := app.NewAlertService(f.store, kafka.Events{NewID: newID}, f.clock.Now, slog.New(slog.NewJSONHandler(io.Discard, nil)), f.ing.Alerts, nil)
	first, err := svc.Acknowledge(f.ctx, id, "dr.belhadj", "Vu")
	if err != nil || first.Status != domain.AlertAcknowledged || first.AcknowledgedBy != "dr.belhadj" {
		t.Fatalf("first ack: %+v %v", first, err)
	}
	f.clock.Add(time.Minute)
	second, err := svc.Acknowledge(f.ctx, id, "inf.ayari", "")
	if err != nil || second.AcknowledgedBy != "dr.belhadj" || !second.AcknowledgedAt.Equal(first.AcknowledgedAt) {
		t.Fatalf("second ack changed the alert: %+v %v", second, err)
	}
	if n := len(f.store.Events()); n != 2 { // alert.raised + one alert.acknowledged
		t.Errorf("want 2 outbox events, got %d", n)
	}
	if _, err := svc.Acknowledge(f.ctx, newID(), "dr.belhadj", ""); !errors.Is(err, app.ErrNotFound) {
		t.Errorf("unknown alert: got %v", err)
	}
}

func TestListAlertsPaginatesNewestFirst(t *testing.T) {
	st := store.NewMemory()
	base := time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)
	for i := range 5 {
		a := domain.Alert{ID: newID(), PatientID: patient1, Type: domain.AlertTachycardia, Status: domain.AlertActive,
			RaisedAt: base.Add(time.Duration(i) * time.Minute)}
		if err := st.CreateAlert(context.Background(), a, app.OutboxEvent{ID: newID()}); err != nil {
			t.Fatal(err)
		}
	}
	svc := app.NewAlertService(st, kafka.Events{NewID: newID}, time.Now, slog.New(slog.NewJSONHandler(io.Discard, nil)), app.NewBroker[domain.Alert](app.CloseOnFull, 1), nil)
	page1, next, err := svc.List(context.Background(), app.AlertQuery{Limit: 2})
	if err != nil || len(page1) != 2 || next.IsZero() || !page1[0].RaisedAt.After(page1[1].RaisedAt) {
		t.Fatalf("page 1: %d alerts, next=%+v, err=%v", len(page1), next, err)
	}
	page2, next, _ := svc.List(context.Background(), app.AlertQuery{Limit: 2, After: next})
	page3, last, _ := svc.List(context.Background(), app.AlertQuery{Limit: 2, After: next})
	if len(page2) != 2 || len(page3) != 1 || !last.IsZero() || !page3[0].RaisedAt.Equal(base) {
		t.Fatalf("pages: %d, %d (last cursor %+v)", len(page2), len(page3), last)
	}
}

func TestSlowAlertSubscriberIsDisconnected(t *testing.T) {
	b := app.NewBroker[domain.Alert](app.CloseOnFull, 1)
	sub := b.Subscribe(nil)
	b.Publish(domain.Alert{ID: "1"})
	b.Publish(domain.Alert{ID: "2"}) // buffer full: the subscriber must catch up with ListAlerts
	<-sub.C()
	if _, open := <-sub.C(); open || !sub.Lagged() {
		t.Fatal("a slow alert subscriber must be closed, never silently skipped")
	}
}

func TestBatcherGroupsVitalsPerPatient(t *testing.T) {
	pub := &fakePublisher{}
	c := &clock{t: time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)}
	b := app.NewBatcher(pub, newID, c.Now, 5*time.Second, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	at := c.Now()
	for i := range 3 {
		b.Add(patient1, device1, []domain.VitalSample{{PatientID: patient1, EffectiveAt: at.Add(time.Duration(i) * time.Second), Type: domain.HeartRate}},
			domain.News2Score{Components: []domain.News2Component{{}}})
	}
	b.Flush(context.Background())
	if len(pub.batches) != 1 || len(pub.batches[0].Samples) != 3 || pub.batches[0].News2 == nil ||
		!pub.batches[0].WindowEnd.Equal(at.Add(2*time.Second)) {
		t.Fatalf("batches = %+v", pub.batches)
	}
}
