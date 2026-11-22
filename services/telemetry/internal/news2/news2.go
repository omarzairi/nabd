// Package news2 computes the National Early Warning Score 2 exactly as the Royal College of Physicians chart 1
// (2017), with SpO2 scales 1 and 2 and the risk bands of charts 2 and 4 (research 03 §B.4, seed
// clinical.news2). The RCP requires the scoring and trigger thresholds to remain unaltered: this package is pure
// and table-tested row by row.
//
// Measurements arrive as floating-point values: integer parameters (respiration rate, SpO2, systolic pressure,
// pulse) are rounded half away from zero, temperature to the nearest tenth of a degree, before applying the bands.
package news2

import (
	"math"
	"time"

	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// Input holds the latest value of each NEWS2 parameter. A nil pointer (or ConsciousnessUnknown) is a missing
// parameter: the score is then partial (non-decisional).
type Input struct {
	RespiratoryRate *float64
	SpO2            *float64
	OnOxygen        *bool
	SystolicBP      *float64
	Pulse           *float64
	Consciousness   domain.Consciousness
	Temperature     *float64
	// At is the computation instant, copied into News2Score.ComputedAt.
	At time.Time
}

func roundInt(v float64) float64   { return math.Round(v) }
func roundTenth(v float64) float64 { return math.Round(v*10) / 10 }

// RespiratoryRatePoints: ≤ 8 → 3; 9–11 → 1; 12–20 → 0; 21–24 → 2; ≥ 25 → 3.
func RespiratoryRatePoints(rate float64) int {
	r := roundInt(rate)
	switch {
	case r <= 8:
		return 3
	case r <= 11:
		return 1
	case r <= 20:
		return 0
	case r <= 24:
		return 2
	default:
		return 3
	}
}

// SpO2Points applies scale 1 (≤ 91 → 3; 92–93 → 2; 94–95 → 1; ≥ 96 → 0) or scale 2 (≤ 83 → 3; 84–85 → 2;
// 86–87 → 1; 88–92, or ≥ 93 on air → 0; 93–94 on oxygen → 1; 95–96 on oxygen → 2; ≥ 97 on oxygen → 3).
// Scale 1 ignores the oxygen flag, which is scored by OxygenPoints.
func SpO2Points(spo2 float64, scale domain.Spo2Scale, onOxygen bool) int {
	s := roundInt(spo2)
	if scale == domain.Spo2Scale2 {
		switch {
		case s <= 83:
			return 3
		case s <= 85:
			return 2
		case s <= 87:
			return 1
		case s <= 92 || !onOxygen:
			return 0
		case s <= 94:
			return 1
		case s <= 96:
			return 2
		default:
			return 3
		}
	}
	switch {
	case s <= 91:
		return 3
	case s <= 93:
		return 2
	case s <= 95:
		return 1
	default:
		return 0
	}
}

// OxygenPoints: supplemental oxygen → 2; air → 0.
func OxygenPoints(onOxygen bool) int {
	if onOxygen {
		return 2
	}
	return 0
}

// SystolicBPPoints: ≤ 90 → 3; 91–100 → 2; 101–110 → 1; 111–219 → 0; ≥ 220 → 3.
func SystolicBPPoints(sbp float64) int {
	s := roundInt(sbp)
	switch {
	case s <= 90:
		return 3
	case s <= 100:
		return 2
	case s <= 110:
		return 1
	case s <= 219:
		return 0
	default:
		return 3
	}
}

// PulsePoints: ≤ 40 → 3; 41–50 → 1; 51–90 → 0; 91–110 → 1; 111–130 → 2; ≥ 131 → 3.
func PulsePoints(pulse float64) int {
	p := roundInt(pulse)
	switch {
	case p <= 40:
		return 3
	case p <= 50:
		return 1
	case p <= 90:
		return 0
	case p <= 110:
		return 1
	case p <= 130:
		return 2
	default:
		return 3
	}
}

// ConsciousnessPoints: Alert → 0; new Confusion, Voice, Pain, Unresponsive (CVPU) → 3.
func ConsciousnessPoints(level domain.Consciousness) int {
	if level.IsCVPU() {
		return 3
	}
	return 0
}

// TemperaturePoints: ≤ 35.0 → 3; 35.1–36.0 → 1; 36.1–38.0 → 0; 38.1–39.0 → 1; ≥ 39.1 → 2.
func TemperaturePoints(celsius float64) int {
	t := roundTenth(celsius)
	switch {
	case t <= 35.0:
		return 3
	case t <= 36.0:
		return 1
	case t <= 38.0:
		return 0
	case t <= 39.0:
		return 1
	default:
		return 2
	}
}

// RiskBand maps a complete aggregate score to its clinical risk: ≥ 7 HIGH; 5–6 MEDIUM; a single parameter at 3
// LOW_MEDIUM; otherwise (0–4) LOW.
func RiskBand(total int, anyThree bool) domain.RiskLevel {
	switch {
	case total >= 7:
		return domain.RiskHigh
	case total >= 5:
		return domain.RiskMedium
	case anyThree:
		return domain.RiskLowMedium
	default:
		return domain.RiskLow
	}
}

// Score computes the NEWS2 score. Components follow chart order (RR, SpO2, air/oxygen, SBP, pulse, consciousness,
// temperature); only available parameters appear. A score missing any parameter is partial: Complete=false and no
// aggregate band (RiskUnspecified), although available points and the red parameter are still reported.
func Score(in Input, scale domain.Spo2Scale) domain.News2Score {
	if scale != domain.Spo2Scale2 {
		scale = domain.Spo2Scale1
	}
	out := domain.News2Score{Scale: scale, ComputedAt: in.At, Complete: true}
	add := func(p domain.News2Parameter, value float64, points int) {
		out.Components = append(out.Components, domain.News2Component{Parameter: p, Value: value, Points: points})
		out.Total += points
		if points == 3 && out.RedParameter == domain.ParamUnspecified {
			out.RedParameter = p
		}
	}

	if in.RespiratoryRate != nil {
		add(domain.ParamRespiratoryRate, roundInt(*in.RespiratoryRate), RespiratoryRatePoints(*in.RespiratoryRate))
	} else {
		out.Complete = false
	}
	if in.SpO2 != nil {
		// Scale 2 depends on the oxygen flag; when it is unknown, the air column is used (and the score is partial).
		onOxygen := in.OnOxygen != nil && *in.OnOxygen
		add(domain.ParamSpO2, roundInt(*in.SpO2), SpO2Points(*in.SpO2, scale, onOxygen))
	} else {
		out.Complete = false
	}
	if in.OnOxygen != nil {
		value := 0.0
		if *in.OnOxygen {
			value = 1
		}
		add(domain.ParamSupplementalOxygen, value, OxygenPoints(*in.OnOxygen))
	} else {
		out.Complete = false
	}
	if in.SystolicBP != nil {
		add(domain.ParamSystolicBP, roundInt(*in.SystolicBP), SystolicBPPoints(*in.SystolicBP))
	} else {
		out.Complete = false
	}
	if in.Pulse != nil {
		add(domain.ParamPulse, roundInt(*in.Pulse), PulsePoints(*in.Pulse))
	} else {
		out.Complete = false
	}
	if in.Consciousness != domain.ConsciousnessUnknown {
		value := 0.0
		if in.Consciousness.IsCVPU() {
			value = 1
		}
		add(domain.ParamConsciousness, value, ConsciousnessPoints(in.Consciousness))
	} else {
		out.Complete = false
	}
	if in.Temperature != nil {
		add(domain.ParamTemperature, roundTenth(*in.Temperature), TemperaturePoints(*in.Temperature))
	} else {
		out.Complete = false
	}

	if out.Complete {
		out.Risk = RiskBand(out.Total, out.RedParameter != domain.ParamUnspecified)
	}
	return out
}

// PartialRisk is the risk used for alerts when the score is partial: no aggregate band exists, so only the
// single-parameter rule is applied (a parameter at 3 → LOW_MEDIUM, otherwise LOW).
func PartialRisk(s domain.News2Score) domain.RiskLevel {
	if s.Complete {
		return s.Risk
	}
	if s.RedParameter != domain.ParamUnspecified {
		return domain.RiskLowMedium
	}
	return domain.RiskLow
}
