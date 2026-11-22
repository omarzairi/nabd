package rules_test

import (
	"testing"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/rules"
)

const tick = 5 * time.Second // seed sampling interval

type vitals struct{ hr, rr, spo2, sbp, dbp, temp float64 }

// Seed baselines (patients[].monitoring.baseline) and scenario targets (scenarios[].target).
var (
	normal          = vitals{74, 16, 97, 132, 82, 36.8}
	infarctus       = vitals{132, 24, 93, 95, 60, 37.2}
	detresseBaseP2  = vitals{80, 18, 90, 128, 78, 36.7}
	detresse        = vitals{112, 27, 82, 118, 74, 37.0}
	stable          = vitals{72, 15, 98, 126, 80, 36.6}
	tachycardieBase = vitals{82, 16, 98, 122, 76, 36.7}
	tachycardie     = vitals{125, 22, 95, 124, 78, 36.8}
	chute           = vitals{88, 18, 96, 134, 82, 36.5}
	droitsFermes    = vitals{134, 23, 93, 96, 58, 37.4}
	droitsBase      = vitals{78, 16, 98, 116, 72, 37.1}
)

type harness struct {
	t      *testing.T
	e      *rules.Engine
	now    time.Time
	seq    uint64
	raised []rules.Raise
	closed int
	last   rules.Decision
}

func newHarness(t *testing.T, scale domain.Spo2Scale) *harness {
	profile := domain.PatientProfile{PatientID: "0190a000-0000-7000-8000-000000000001", DeviceID: "NBD-DEV-0001", Spo2Scale: scale}
	h := &harness{t: t, e: rules.NewEngine(rules.DefaultConfig(), profile), now: time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)}
	h.e.SetConsciousness(domain.ConsciousnessAlert, h.now)
	return h
}

func (h *harness) sample(t domain.VitalType, v float64) domain.VitalSample {
	h.seq++
	return domain.VitalSample{
		PatientID: "0190a000-0000-7000-8000-000000000001", DeviceID: "NBD-DEV-0001", EffectiveAt: h.now,
		Type: t, LoincCode: t.LOINC(), Value: v, Unit: t.Unit(), Sequence: h.seq,
	}
}

func (h *harness) evaluate(samples ...domain.VitalSample) {
	d := h.e.Evaluate(rules.Snapshot{At: h.now, Samples: samples})
	h.last = d
	if d.Raise != nil {
		h.raised = append(h.raised, *d.Raise)
	}
	if d.EpisodeClosed {
		h.closed++
	}
}

// feed sends n complete ticks of v.
func (h *harness) feed(v vitals, n int) {
	for range n {
		h.now = h.now.Add(tick)
		h.evaluate(
			h.sample(domain.HeartRate, v.hr), h.sample(domain.RespiratoryRate, v.rr), h.sample(domain.SpO2, v.spo2),
			h.sample(domain.SystolicBP, v.sbp), h.sample(domain.DiastolicBP, v.dbp), h.sample(domain.Temperature, v.temp),
		)
	}
}

func with(v vitals, spo2 float64) vitals { v.spo2 = spo2; return v }

func TestSingleSpuriousSampleRaisesNoAlert(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(normal, 5)
	h.feed(with(normal, 85), 1) // one SpO2 85 % sample among normal ones
	h.feed(normal, 5)
	h.feed(with(normal, 85), 2) // two in a row: still below N = 3
	h.feed(normal, 5)
	if len(h.raised) != 0 {
		t.Fatalf("spurious samples raised %d alert(s): %+v", len(h.raised), h.raised)
	}
}

// Review fix 1: a single spike on the confirming tick must neither relabel the alert nor raise its risk.
func TestSpikeOnTheConfirmingTickNeitherRelabelsNorRaisesTheRisk(t *testing.T) {
	spikes := map[string]vitals{
		"SpO2 91 % (hypoxaemia finding, NEWS2 7)":   with(tachycardie, 91),
		"temperature 39.5 °C (NEWS2 7, no finding)": {125, 22, 95, 124, 78, 39.5},
	}
	for name, spike := range spikes {
		h := newHarness(t, domain.Spo2Scale1)
		h.feed(tachycardieBase, 3)
		h.feed(tachycardie, 2) // NEWS2 5: MEDIUM
		h.feed(spike, 1)       // third tachycardia tick, one spurious value
		h.feed(tachycardie, 3)
		if len(h.raised) != 1 || h.raised[0].Type != domain.AlertTachycardia || h.raised[0].Risk != domain.RiskMedium {
			got := make([]string, 0, len(h.raised))
			for _, r := range h.raised {
				got = append(got, r.Type.String()+"/"+r.Risk.String())
			}
			t.Errorf("%s: got %v, want [TACHYCARDIA/MEDIUM]", name, got)
		}
		if h.last.ConfirmedRisk != domain.RiskMedium {
			t.Errorf("%s: confirmed risk %v, want MEDIUM (no HIGH boost on a spike)", name, h.last.ConfirmedRisk)
		}
	}
}

func TestPersistentMoreSpecificFindingStillNamesTheAlert(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(tachycardieBase, 3)
	h.feed(tachycardie, 2)
	h.feed(with(tachycardie, 91), 5) // the hypoxaemia persists: it is real
	if len(h.raised) == 0 || h.raised[len(h.raised)-1].Type != domain.AlertHypoxemia || h.raised[len(h.raised)-1].Risk != domain.RiskHigh {
		t.Fatalf("got %+v, want a HYPOXEMIA/HIGH alert once the desaturation persisted", h.raised)
	}
}

func TestThreeConsecutiveSamplesRaiseOneHypoxemiaAlert(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(normal, 5)
	h.feed(with(normal, 85), 2)
	if len(h.raised) != 0 {
		t.Fatal("alert raised before 3 consecutive samples")
	}
	h.feed(with(normal, 85), 1)
	if len(h.raised) != 1 {
		t.Fatalf("want exactly one alert after 3 consecutive samples, got %d", len(h.raised))
	}
	a := h.raised[0]
	if a.Type != domain.AlertHypoxemia {
		t.Errorf("type = %v, want HYPOXEMIA", a.Type)
	}
	if a.Risk != domain.RiskLowMedium { // SpO2 ≤ 91 is a single red parameter, aggregate 3
		t.Errorf("risk = %v, want LOW_MEDIUM", a.Risk)
	}
	if len(a.Evidence) == 0 || a.Evidence[0].Type != domain.SpO2 || a.Evidence[0].Value != 85 {
		t.Errorf("evidence = %+v, want the SpO2 sample", a.Evidence)
	}
	// Persistent hypoxaemia and oscillation inside the hysteresis band (93 % < 91 × 1.05) never repeat the alert.
	h.feed(with(normal, 85), 10)
	for range 5 {
		h.feed(with(normal, 93), 1)
		h.feed(with(normal, 85), 1)
	}
	if len(h.raised) != 1 {
		t.Fatalf("hysteresis failed: %d alerts raised", len(h.raised))
	}
}

func TestRecoveryClosesTheEpisodeAndAllowsANewAlert(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(with(normal, 85), 3)
	h.feed(with(normal, 95), 5) // 95 % is better but still inside the hysteresis band
	if h.closed != 0 {
		t.Fatal("episode closed inside the hysteresis band")
	}
	h.feed(with(normal, 97), 2)
	if h.closed != 0 {
		t.Fatal("episode closed before N recovered samples")
	}
	h.feed(with(normal, 97), 1)
	if h.closed != 1 {
		t.Fatalf("episode not closed after N recovered samples (closed=%d)", h.closed)
	}
	h.feed(with(normal, 85), 3) // a new episode
	if len(h.raised) != 2 {
		t.Fatalf("want a new alert for a new episode, got %d alerts", len(h.raised))
	}
}

func TestSeedScenariosRaiseTheExpectedAlert(t *testing.T) {
	cases := []struct {
		name     string
		scale    domain.Spo2Scale
		baseline vitals
		target   vitals
		want     domain.AlertType
		risk     domain.RiskLevel
	}{
		{"infarctus", domain.Spo2Scale1, normal, infarctus, domain.AlertSuspectedCardiacEvent, domain.RiskHigh},
		{"detresse-respiratoire", domain.Spo2Scale2, detresseBaseP2, detresse, domain.AlertRespiratoryDistress, domain.RiskHigh},
		{"tachycardie", domain.Spo2Scale1, tachycardieBase, tachycardie, domain.AlertTachycardia, domain.RiskMedium},
		{"droits-fermes", domain.Spo2Scale1, droitsBase, droitsFermes, domain.AlertSuspectedCardiacEvent, domain.RiskHigh},
	}
	for _, c := range cases {
		h := newHarness(t, c.scale)
		h.feed(c.baseline, 5)
		h.feed(c.target, 20)
		if len(h.raised) != 1 {
			t.Errorf("%s: want exactly one alert, got %d: %+v", c.name, len(h.raised), h.raised)
			continue
		}
		if a := h.raised[0]; a.Type != c.want || a.Risk != c.risk {
			t.Errorf("%s: got %v/%v, want %v/%v", c.name, a.Type, a.Risk, c.want, c.risk)
		}
	}
}

func TestCardiacAlertMessageAndEvidenceMatchTheContractExample(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(infarctus, 3)
	if len(h.raised) != 1 {
		t.Fatalf("got %d alerts", len(h.raised))
	}
	a := h.raised[0]
	if a.Message != "Suspicion d’événement cardiaque — NEWS2 = 9 (risque élevé)" {
		t.Errorf("message = %q", a.Message)
	}
	if !a.News2.Complete || a.News2.Total != 9 || a.News2.RedParameter != domain.ParamPulse {
		t.Errorf("news2 = %+v", a.News2)
	}
	var types []domain.VitalType
	for _, s := range a.Evidence {
		types = append(types, s.Type)
	}
	want := []domain.VitalType{domain.HeartRate, domain.SpO2, domain.RespiratoryRate, domain.SystolicBP}
	if len(types) != len(want) {
		t.Fatalf("evidence types = %v, want %v", types, want)
	}
	for i := range want {
		if types[i] != want[i] {
			t.Errorf("evidence types = %v, want %v", types, want)
		}
	}
}

func TestStableAndFallPatientsRaiseNoVitalAlert(t *testing.T) {
	for name, v := range map[string]vitals{"stable": stable, "chute": chute} {
		h := newHarness(t, domain.Spo2Scale1)
		h.feed(v, 30)
		if len(h.raised) != 0 {
			t.Errorf("%s: unexpected alerts %+v", name, h.raised)
		}
		if h.last.News2.Total != 0 || h.last.News2.Risk != domain.RiskLow {
			t.Errorf("%s: news2 = %d/%v, want 0/LOW", name, h.last.News2.Total, h.last.News2.Risk)
		}
	}
}

func TestPersistentRiskEscalationRaisesANewAlert(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	mild := vitals{105, 16, 97, 132, 82, 36.8}   // tachycardia, NEWS2 1 → LOW
	medium := vitals{118, 22, 95, 132, 82, 36.8} // NEWS2 2+2+1 = 5 → MEDIUM
	high := vitals{135, 26, 92, 132, 82, 36.8}   // NEWS2 3+3+2 = 8 → HIGH
	h.feed(mild, 3)
	if len(h.raised) != 1 || h.raised[0].Risk != domain.RiskLow || h.raised[0].Type != domain.AlertTachycardia {
		t.Fatalf("first alert = %+v", h.raised)
	}
	h.feed(medium, 1) // a single MEDIUM snapshot does not escalate
	h.feed(mild, 1)
	if len(h.raised) != 1 {
		t.Fatalf("escalation without persistence: %+v", h.raised)
	}
	h.feed(medium, 3)
	if len(h.raised) != 2 || h.raised[1].Risk != domain.RiskMedium {
		t.Fatalf("want a MEDIUM escalation, got %+v", h.raised)
	}
	h.feed(medium, 5)
	h.feed(high, 3)
	if len(h.raised) != 3 || h.raised[2].Risk != domain.RiskHigh || h.raised[2].Type != domain.AlertRespiratoryDistress {
		t.Fatalf("want a HIGH escalation, got %+v", h.raised)
	}
	h.feed(medium, 3) // de-escalation is not a new alert
	h.feed(high, 3)   // nor is returning to the episode's highest risk
	if len(h.raised) != 3 {
		t.Fatalf("got %d alerts, want 3", len(h.raised))
	}
}

func TestConfirmedRiskIsDebounced(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(tachycardie, 1)
	if h.last.News2.Risk != domain.RiskMedium {
		t.Fatalf("instantaneous NEWS2 risk = %v, want MEDIUM", h.last.News2.Risk)
	}
	if h.last.ConfirmedRisk >= domain.RiskMedium {
		t.Errorf("a single snapshot confirmed risk %v", h.last.ConfirmedRisk)
	}
	h.feed(tachycardie, 2)
	if h.last.ConfirmedRisk != domain.RiskMedium {
		t.Errorf("confirmed risk = %v after 3 snapshots, want MEDIUM", h.last.ConfirmedRisk)
	}
	h.feed(stable, 3)
	if h.last.ConfirmedRisk != domain.RiskUnspecified || h.closed != 1 {
		t.Errorf("confirmed risk = %v after recovery (closed=%d)", h.last.ConfirmedRisk, h.closed)
	}
}

// The device simulator moves every vital linearly from the baseline to the scenario target in 20 s while the
// device samples every 5 s (seed samplingIntervalMs). Whatever the phase of the ticks, the seed scenarios must
// raise exactly the expected alert — this is the timing contract between the simulator and the rule engine.
func TestLinearOnsetAtNominalSamplingRaisesTheExpectedAlert(t *testing.T) {
	cases := []struct {
		name     string
		scale    domain.Spo2Scale
		baseline vitals
		target   vitals
		want     domain.AlertType
		risk     domain.RiskLevel
	}{
		{"infarctus", domain.Spo2Scale1, normal, infarctus, domain.AlertSuspectedCardiacEvent, domain.RiskHigh},
		{"detresse-respiratoire", domain.Spo2Scale2, detresseBaseP2, detresse, domain.AlertRespiratoryDistress, domain.RiskHigh},
		{"tachycardie", domain.Spo2Scale1, tachycardieBase, tachycardie, domain.AlertTachycardia, domain.RiskMedium},
		{"droits-fermes", domain.Spo2Scale1, droitsBase, droitsFermes, domain.AlertSuspectedCardiacEvent, domain.RiskHigh},
	}
	const onset = 20 * time.Second
	lerp := func(a, b, f float64) float64 { return a + (b-a)*f }
	for _, c := range cases {
		for phase := time.Duration(0); phase < tick; phase += 500 * time.Millisecond {
			h := newHarness(t, c.scale)
			h.feed(c.baseline, 3)
			start := h.now.Add(tick - phase) // the scenario starts between two ticks
			for range 12 {
				h.now = h.now.Add(tick)
				f := min(1, max(0, float64(h.now.Sub(start))/float64(onset)))
				v := vitals{
					lerp(c.baseline.hr, c.target.hr, f), lerp(c.baseline.rr, c.target.rr, f),
					lerp(c.baseline.spo2, c.target.spo2, f), lerp(c.baseline.sbp, c.target.sbp, f),
					lerp(c.baseline.dbp, c.target.dbp, f), lerp(c.baseline.temp, c.target.temp, f),
				}
				h.evaluate(
					h.sample(domain.HeartRate, v.hr), h.sample(domain.RespiratoryRate, v.rr), h.sample(domain.SpO2, v.spo2),
					h.sample(domain.SystolicBP, v.sbp), h.sample(domain.DiastolicBP, v.dbp), h.sample(domain.Temperature, v.temp),
				)
			}
			if len(h.raised) != 1 || h.raised[0].Type != c.want || h.raised[0].Risk != c.risk {
				got := make([]string, 0, len(h.raised))
				for _, r := range h.raised {
					got = append(got, r.Type.String()+"/"+r.Risk.String())
				}
				t.Errorf("%s (phase %v): got %v, want [%v/%v]", c.name, phase, got, c.want, c.risk)
			}
		}
	}
}

func TestRedParameterAloneRaisesNews2Threshold(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(vitals{80, 16, 97, 88, 60, 36.8}, 3) // SBP 88 → 3 points, aggregate 3
	if len(h.raised) != 1 || h.raised[0].Type != domain.AlertNews2Threshold || h.raised[0].Risk != domain.RiskLowMedium {
		t.Fatalf("got %+v", h.raised)
	}
}

func TestPartialScoreWithoutConsciousness(t *testing.T) {
	profile := domain.PatientProfile{PatientID: "0190a000-0000-7000-8000-000000000004", DeviceID: "NBD-DEV-0004", Spo2Scale: domain.Spo2Scale1}
	h := &harness{t: t, e: rules.NewEngine(rules.DefaultConfig(), profile), now: time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)}
	h.feed(tachycardie, 3)
	if len(h.raised) != 1 {
		t.Fatalf("got %d alerts", len(h.raised))
	}
	a := h.raised[0]
	if a.News2.Complete || a.Type != domain.AlertTachycardia || a.Risk != domain.RiskLow {
		t.Errorf("got %v/%v complete=%v, want TACHYCARDIA/LOW on a partial score", a.Type, a.Risk, a.News2.Complete)
	}
	if a.Message != "Tachycardie persistante — NEWS2 partiel (paramètres manquants)" {
		t.Errorf("message = %q", a.Message)
	}
}

func TestStaleValuesAreIgnored(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(normal, 1)
	h.now = h.now.Add(11 * time.Minute)
	h.evaluate(h.sample(domain.HeartRate, 75))
	if h.last.News2.Complete {
		t.Error("score must be partial: every parameter but the pulse is older than 10 min")
	}
}

func TestRestoredEpisodeDoesNotRepeatTheAlert(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.e.RestoreEpisode(domain.RiskHigh)
	h.feed(infarctus, 10)
	if len(h.raised) != 0 {
		t.Fatalf("restored episode raised %+v", h.raised)
	}
	if !h.e.EpisodeOpen() {
		t.Error("episode should be open")
	}
}

func TestOutOfOrderSnapshotsDoNotCountTowardsPersistence(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(normal, 3)
	h.feed(with(normal, 85), 2)
	latest := h.now
	h.now = latest.Add(-7 * time.Second) // a late tick, older than the last evaluated one
	h.evaluate(h.sample(domain.SpO2, 85))
	h.now = latest
	if len(h.raised) != 0 {
		t.Fatalf("an out-of-order snapshot counted as the third sample: %+v", h.raised)
	}
	h.feed(with(normal, 85), 1)
	if len(h.raised) != 1 {
		t.Fatalf("want the alert on the third in-order sample, got %d", len(h.raised))
	}
}

// Review fix 4: a tick delivered in two parts (mid-tick reconnection, late flush of a superseded session) has one
// effective time and must count once, otherwise N = 3 would behave as N = 2.
func TestTickSplitInTwoSnapshotsCountsOnce(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(normal, 3)
	h.feed(with(normal, 85), 1)
	h.now = h.now.Add(tick)
	h.evaluate(h.sample(domain.HeartRate, 74), h.sample(domain.SpO2, 85)) // first part of the tick
	h.evaluate(h.sample(domain.SpO2, 85), h.sample(domain.RespiratoryRate, 16),
		h.sample(domain.SystolicBP, 132), h.sample(domain.Temperature, 36.8)) // second part, same effective time
	if len(h.raised) != 0 {
		t.Fatalf("one tick counted twice: alert after two distinct ticks %+v", h.raised)
	}
	h.feed(with(normal, 85), 1)
	if len(h.raised) != 1 || h.raised[0].Type != domain.AlertHypoxemia {
		t.Fatalf("want the alert on the third distinct tick, got %+v", h.raised)
	}
}

func TestSnapshotsWithoutTheTriggerVitalDoNotCountTowardsPersistence(t *testing.T) {
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(normal, 3)
	h.now = h.now.Add(tick)
	h.evaluate(h.sample(domain.SpO2, 85))
	for range 4 { // heart-rate-only snapshots: SpO2 85 % is still the latest value but was measured once
		h.now = h.now.Add(time.Second)
		h.evaluate(h.sample(domain.HeartRate, 75))
	}
	if len(h.raised) != 0 {
		t.Fatalf("one SpO2 sample counted several times: %+v", h.raised)
	}
}

func TestHighDebouncedRiskIsNotDeferredForAMoreSpecificLabel(t *testing.T) {
	febrileTachycardia := vitals{125, 22, 95, 124, 78, 39.5} // NEWS2 7: HIGH, tachycardia finding
	h := newHarness(t, domain.Spo2Scale1)
	h.feed(tachycardieBase, 3)
	h.feed(febrileTachycardia, 2)
	h.feed(with(febrileTachycardia, 91), 1) // third tachycardia tick; hypoxaemia only starts confirming
	if len(h.raised) != 1 || h.raised[0].Type != domain.AlertTachycardia || h.raised[0].Risk != domain.RiskHigh {
		t.Fatalf("got %+v, want TACHYCARDIA/HIGH raised at once: a HIGH alert never waits for a better label", h.raised)
	}
}
