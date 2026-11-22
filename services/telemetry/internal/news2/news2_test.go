package news2_test

import (
	"testing"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/news2"
)

// Each table reproduces one row of RCP NEWS2 chart 1 (research 03 §B.4, seed clinical.news2.scoring): both edges of
// every band plus values beyond the open-ended bands.

func TestRespiratoryRatePoints(t *testing.T) {
	rows := []struct {
		rate   float64
		points int
	}{
		{0, 3}, {5, 3}, {8, 3}, // ≤ 8
		{9, 1}, {10, 1}, {11, 1}, // 9–11
		{12, 0}, {16, 0}, {20, 0}, // 12–20
		{21, 2}, {23, 2}, {24, 2}, // 21–24
		{25, 3}, {30, 3}, {60, 3}, // ≥ 25
		{8.4, 3}, {8.5, 1}, {20.4, 0}, {20.5, 2}, {24.5, 3}, // rounding half away from zero
	}
	for _, r := range rows {
		if got := news2.RespiratoryRatePoints(r.rate); got != r.points {
			t.Errorf("RR %v: got %d points, want %d", r.rate, got, r.points)
		}
	}
}

func TestSpO2Scale1Points(t *testing.T) {
	rows := []struct {
		spo2   float64
		points int
	}{
		{70, 3}, {85, 3}, {91, 3}, // ≤ 91
		{92, 2}, {93, 2}, // 92–93
		{94, 1}, {95, 1}, // 94–95
		{96, 0}, {98, 0}, {100, 0}, // ≥ 96
	}
	for _, r := range rows {
		for _, oxygen := range []bool{false, true} { // scale 1 ignores the oxygen flag (scored separately)
			if got := news2.SpO2Points(r.spo2, domain.Spo2Scale1, oxygen); got != r.points {
				t.Errorf("SpO2 scale 1 %v (O2=%v): got %d points, want %d", r.spo2, oxygen, got, r.points)
			}
		}
	}
}

func TestSpO2Scale2Points(t *testing.T) {
	rows := []struct {
		spo2   float64
		oxygen bool
		points int
	}{
		{70, false, 3}, {83, false, 3}, {83, true, 3}, // ≤ 83
		{84, false, 2}, {85, true, 2}, // 84–85
		{86, false, 1}, {87, true, 1}, // 86–87
		{88, false, 0}, {90, true, 0}, {92, false, 0}, {92, true, 0}, // 88–92
		{93, false, 0}, {97, false, 0}, {100, false, 0}, // ≥ 93 on air
		{93, true, 1}, {94, true, 1}, // 93–94 on oxygen
		{95, true, 2}, {96, true, 2}, // 95–96 on oxygen
		{97, true, 3}, {100, true, 3}, // ≥ 97 on oxygen
	}
	for _, r := range rows {
		if got := news2.SpO2Points(r.spo2, domain.Spo2Scale2, r.oxygen); got != r.points {
			t.Errorf("SpO2 scale 2 %v (O2=%v): got %d points, want %d", r.spo2, r.oxygen, got, r.points)
		}
	}
}

func TestSupplementalOxygenPoints(t *testing.T) {
	if got := news2.OxygenPoints(true); got != 2 {
		t.Errorf("oxygen: got %d, want 2", got)
	}
	if got := news2.OxygenPoints(false); got != 0 {
		t.Errorf("air: got %d, want 0", got)
	}
}

func TestSystolicBPPoints(t *testing.T) {
	rows := []struct {
		sbp    float64
		points int
	}{
		{60, 3}, {90, 3}, // ≤ 90
		{91, 2}, {95, 2}, {100, 2}, // 91–100
		{101, 1}, {110, 1}, // 101–110
		{111, 0}, {132, 0}, {219, 0}, // 111–219
		{220, 3}, {250, 3}, // ≥ 220
	}
	for _, r := range rows {
		if got := news2.SystolicBPPoints(r.sbp); got != r.points {
			t.Errorf("SBP %v: got %d points, want %d", r.sbp, got, r.points)
		}
	}
}

func TestPulsePoints(t *testing.T) {
	rows := []struct {
		pulse  float64
		points int
	}{
		{30, 3}, {40, 3}, // ≤ 40
		{41, 1}, {50, 1}, // 41–50
		{51, 0}, {74, 0}, {90, 0}, // 51–90
		{91, 1}, {110, 1}, // 91–110
		{111, 2}, {125, 2}, {130, 2}, // 111–130
		{131, 3}, {180, 3}, // ≥ 131
	}
	for _, r := range rows {
		if got := news2.PulsePoints(r.pulse); got != r.points {
			t.Errorf("pulse %v: got %d points, want %d", r.pulse, got, r.points)
		}
	}
}

func TestConsciousnessPoints(t *testing.T) {
	rows := []struct {
		level  domain.Consciousness
		points int
	}{
		{domain.ConsciousnessAlert, 0},
		{domain.ConsciousnessConfusion, 3},
		{domain.ConsciousnessVoice, 3},
		{domain.ConsciousnessPain, 3},
		{domain.ConsciousnessUnresponsive, 3},
	}
	for _, r := range rows {
		if got := news2.ConsciousnessPoints(r.level); got != r.points {
			t.Errorf("consciousness %v: got %d points, want %d", r.level, got, r.points)
		}
	}
}

func TestTemperaturePoints(t *testing.T) {
	rows := []struct {
		celsius float64
		points  int
	}{
		{33.0, 3}, {35.0, 3}, // ≤ 35.0
		{35.1, 1}, {36.0, 1}, // 35.1–36.0
		{36.1, 0}, {37.2, 0}, {38.0, 0}, // 36.1–38.0
		{38.1, 1}, {39.0, 1}, // 38.1–39.0
		{39.1, 2}, {41.0, 2}, // ≥ 39.1
		{35.04, 3}, {35.05, 1}, {38.04, 0}, {38.05, 1}, // rounded to the tenth
	}
	for _, r := range rows {
		if got := news2.TemperaturePoints(r.celsius); got != r.points {
			t.Errorf("temperature %v: got %d points, want %d", r.celsius, got, r.points)
		}
	}
}

func TestRiskBand(t *testing.T) {
	rows := []struct {
		name     string
		total    int
		anyThree bool
		risk     domain.RiskLevel
	}{
		{"score 0", 0, false, domain.RiskLow},
		{"score 4", 4, false, domain.RiskLow},
		{"single red parameter, total 3", 3, true, domain.RiskLowMedium},
		{"single red parameter, total 4", 4, true, domain.RiskLowMedium},
		{"score 5", 5, false, domain.RiskMedium},
		{"score 6 with a red parameter", 6, true, domain.RiskMedium},
		{"score 7", 7, false, domain.RiskHigh},
		{"score 20", 20, true, domain.RiskHigh},
	}
	for _, r := range rows {
		if got := news2.RiskBand(r.total, r.anyThree); got != r.risk {
			t.Errorf("%s: got %v, want %v", r.name, got, r.risk)
		}
	}
}

func ptr(v float64) *float64 { return &v }
func bptr(v bool) *bool      { return &v }

func full(rr, spo2 float64, oxygen bool, sbp, pulse float64, c domain.Consciousness, temp float64) news2.Input {
	return news2.Input{
		RespiratoryRate: ptr(rr), SpO2: ptr(spo2), OnOxygen: bptr(oxygen), SystolicBP: ptr(sbp),
		Pulse: ptr(pulse), Consciousness: c, Temperature: ptr(temp),
	}
}

// The seed scenarios (contracts/seed/seed-data.yaml, section scenarios) state their expected NEWS2.
func TestScoreSeedScenarios(t *testing.T) {
	at := time.Date(2026, 11, 17, 10, 20, 30, 0, time.UTC)
	alert := domain.ConsciousnessAlert
	rows := []struct {
		name  string
		in    news2.Input
		scale domain.Spo2Scale
		total int
		risk  domain.RiskLevel
		red   domain.News2Parameter
	}{
		{"infarctus", full(24, 93, false, 95, 132, alert, 37.2), domain.Spo2Scale1, 9, domain.RiskHigh, domain.ParamPulse},
		{"detresse-respiratoire (scale 2)", full(27, 82, false, 118, 112, alert, 37.0), domain.Spo2Scale2, 8, domain.RiskHigh, domain.ParamRespiratoryRate},
		{"stable", full(15, 98, false, 126, 72, alert, 36.6), domain.Spo2Scale1, 0, domain.RiskLow, domain.ParamUnspecified},
		{"tachycardie", full(22, 95, false, 124, 125, alert, 36.8), domain.Spo2Scale1, 5, domain.RiskMedium, domain.ParamUnspecified},
		{"chute", full(18, 96, false, 134, 88, alert, 36.5), domain.Spo2Scale1, 0, domain.RiskLow, domain.ParamUnspecified},
		{"droits-fermes", full(23, 93, false, 96, 134, alert, 37.4), domain.Spo2Scale1, 9, domain.RiskHigh, domain.ParamPulse},
		{"BPCO baseline on scale 2 (SpO2 90 on air)", full(18, 90, false, 128, 80, alert, 36.7), domain.Spo2Scale2, 0, domain.RiskLow, domain.ParamUnspecified},
		{"red score only (confusion)", full(16, 97, false, 130, 75, domain.ConsciousnessConfusion, 36.8), domain.Spo2Scale1, 3, domain.RiskLowMedium, domain.ParamConsciousness},
		{"oxygen adds 2 points", full(16, 97, true, 130, 75, alert, 36.8), domain.Spo2Scale1, 2, domain.RiskLow, domain.ParamUnspecified},
	}
	for _, r := range rows {
		r.in.At = at
		got := news2.Score(r.in, r.scale)
		if got.Total != r.total || got.Risk != r.risk || got.RedParameter != r.red || !got.Complete {
			t.Errorf("%s: got total=%d risk=%v red=%v complete=%v, want total=%d risk=%v red=%v complete=true",
				r.name, got.Total, got.Risk, got.RedParameter, got.Complete, r.total, r.risk, r.red)
		}
		if len(got.Components) != 7 {
			t.Fatalf("%s: got %d components, want 7", r.name, len(got.Components))
		}
		if !got.ComputedAt.Equal(at) {
			t.Errorf("%s: computedAt = %v", r.name, got.ComputedAt)
		}
	}
}

func TestScoreComponentsFollowChartOrder(t *testing.T) {
	got := news2.Score(full(24, 93, false, 95, 132, domain.ConsciousnessAlert, 37.2), domain.Spo2Scale1)
	want := []domain.News2Component{
		{Parameter: domain.ParamRespiratoryRate, Value: 24, Points: 2},
		{Parameter: domain.ParamSpO2, Value: 93, Points: 2},
		{Parameter: domain.ParamSupplementalOxygen, Value: 0, Points: 0},
		{Parameter: domain.ParamSystolicBP, Value: 95, Points: 2},
		{Parameter: domain.ParamPulse, Value: 132, Points: 3},
		{Parameter: domain.ParamConsciousness, Value: 0, Points: 0},
		{Parameter: domain.ParamTemperature, Value: 37.2, Points: 0},
	}
	if len(got.Components) != len(want) {
		t.Fatalf("got %d components, want %d", len(got.Components), len(want))
	}
	for i := range want {
		if got.Components[i] != want[i] {
			t.Errorf("component %d: got %+v, want %+v", i, got.Components[i], want[i])
		}
	}
	if got.Scale != domain.Spo2Scale1 {
		t.Errorf("scale: got %v", got.Scale)
	}
}

func TestScorePartialWhenAParameterIsMissing(t *testing.T) {
	missing := map[string]func(*news2.Input){
		"respiratory rate": func(in *news2.Input) { in.RespiratoryRate = nil },
		"SpO2":             func(in *news2.Input) { in.SpO2 = nil },
		"oxygen flag":      func(in *news2.Input) { in.OnOxygen = nil },
		"systolic BP":      func(in *news2.Input) { in.SystolicBP = nil },
		"pulse":            func(in *news2.Input) { in.Pulse = nil },
		"consciousness":    func(in *news2.Input) { in.Consciousness = domain.ConsciousnessUnknown },
		"temperature":      func(in *news2.Input) { in.Temperature = nil },
	}
	for name, drop := range missing {
		in := full(30, 85, false, 85, 140, domain.ConsciousnessAlert, 37.0)
		drop(&in)
		got := news2.Score(in, domain.Spo2Scale1)
		if got.Complete {
			t.Errorf("missing %s: score must be partial", name)
		}
		if got.Risk != domain.RiskUnspecified {
			t.Errorf("missing %s: partial score must have no aggregate band, got %v", name, got.Risk)
		}
		if len(got.Components) != 6 {
			t.Errorf("missing %s: got %d components, want the 6 available ones", name, len(got.Components))
		}
	}
}

func TestScorePartialKeepsAvailablePointsAndRedParameter(t *testing.T) {
	in := news2.Input{SpO2: ptr(85), OnOxygen: bptr(false), Pulse: ptr(80)}
	got := news2.Score(in, domain.Spo2Scale1)
	if got.Complete || got.Total != 3 || got.RedParameter != domain.ParamSpO2 || got.Risk != domain.RiskUnspecified {
		t.Errorf("got complete=%v total=%d red=%v risk=%v", got.Complete, got.Total, got.RedParameter, got.Risk)
	}
}

func TestUnspecifiedScaleDefaultsToScale1(t *testing.T) {
	got := news2.Score(full(16, 90, false, 130, 75, domain.ConsciousnessAlert, 36.8), domain.Spo2ScaleUnspecified)
	if got.Scale != domain.Spo2Scale1 || got.Total != 3 {
		t.Errorf("got scale=%v total=%d, want SCALE_1 and 3 points for SpO2 90", got.Scale, got.Total)
	}
}
