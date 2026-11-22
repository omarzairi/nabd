package protomap_test

import (
	"strings"
	"testing"

	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// The domain enumerations reuse the contract numbering; these tests guard the direct conversions.

func TestDomainEnumsMatchTheContract(t *testing.T) {
	for _, v := range domain.AllVitalTypes {
		if got := strings.TrimPrefix(telemetryv1.VitalType(v).String(), "VITAL_TYPE_"); got != v.String() {
			t.Errorf("VitalType %d: proto %s, domain %s", v, got, v)
		}
	}
	for r := domain.RiskLow; r <= domain.RiskHigh; r++ {
		if got := strings.TrimPrefix(telemetryv1.RiskLevel(r).String(), "RISK_LEVEL_"); got != r.String() {
			t.Errorf("RiskLevel %d: proto %s, domain %s", r, got, r)
		}
	}
	for a := domain.AlertTachycardia; a <= domain.AlertNews2Threshold; a++ {
		if got := strings.TrimPrefix(telemetryv1.AlertType(a).String(), "ALERT_TYPE_"); got != a.String() {
			t.Errorf("AlertType %d: proto %s, domain %s", a, got, a)
		}
	}
	for s := domain.AlertActive; s <= domain.AlertResolved; s++ {
		if got := strings.TrimPrefix(telemetryv1.AlertStatus(s).String(), "ALERT_STATUS_"); got != s.String() {
			t.Errorf("AlertStatus %d: proto %s, domain %s", s, got, s)
		}
	}
	for p := domain.ParamRespiratoryRate; p <= domain.ParamTemperature; p++ {
		if got := strings.TrimPrefix(telemetryv1.News2Parameter(p).String(), "NEWS2_PARAMETER_"); got != p.String() {
			t.Errorf("News2Parameter %d: proto %s, domain %s", p, got, p)
		}
	}
	for _, s := range []domain.Spo2Scale{domain.Spo2Scale1, domain.Spo2Scale2} {
		if got := strings.TrimPrefix(telemetryv1.Spo2Scale(s).String(), "SPO2_SCALE_"); got != s.String() {
			t.Errorf("Spo2Scale %d: proto %s, domain %s", s, got, s)
		}
	}
	levels := map[domain.Consciousness]telemetryv1.ConsciousnessLevel{
		domain.ConsciousnessAlert:        telemetryv1.ConsciousnessLevel_CONSCIOUSNESS_LEVEL_ALERT,
		domain.ConsciousnessConfusion:    telemetryv1.ConsciousnessLevel_CONSCIOUSNESS_LEVEL_CONFUSION,
		domain.ConsciousnessVoice:        telemetryv1.ConsciousnessLevel_CONSCIOUSNESS_LEVEL_VOICE,
		domain.ConsciousnessPain:         telemetryv1.ConsciousnessLevel_CONSCIOUSNESS_LEVEL_PAIN,
		domain.ConsciousnessUnresponsive: telemetryv1.ConsciousnessLevel_CONSCIOUSNESS_LEVEL_UNRESPONSIVE,
	}
	for d, p := range levels {
		if telemetryv1.ConsciousnessLevel(d) != p {
			t.Errorf("Consciousness %d != %v", d, p)
		}
	}
	for _, v := range domain.AllVitalTypes {
		if v.LOINC() == "" || v.Unit() == "" {
			t.Errorf("%s has no LOINC/UCUM", v)
		}
	}
}
