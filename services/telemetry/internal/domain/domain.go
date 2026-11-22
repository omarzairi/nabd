// Package domain holds the telemetry ubiquitous language: vital signs (LOINC/UCUM), NEWS2 vocabulary, alerts.
// It is pure (no I/O, no protocol types); adapters map it to Protobuf, JSON events and SQL rows.
package domain

import (
	"time"
)

// VitalType is the nature of a vital sign measured at home. Numbering matches nabd.telemetry.v1.VitalType.
type VitalType int

const (
	VitalUnspecified VitalType = iota
	HeartRate
	RespiratoryRate
	SpO2
	SystolicBP
	DiastolicBP
	Temperature
	BloodGlucose
)

// AllVitalTypes lists every defined vital type in contract order.
var AllVitalTypes = []VitalType{HeartRate, RespiratoryRate, SpO2, SystolicBP, DiastolicBP, Temperature, BloodGlucose}

type vitalInfo struct {
	name  string
	loinc string
	unit  string
}

var vitalInfos = map[VitalType]vitalInfo{
	HeartRate:       {"HEART_RATE", "8867-4", "/min"},
	RespiratoryRate: {"RESPIRATORY_RATE", "9279-1", "/min"},
	SpO2:            {"SPO2", "59408-5", "%"},
	SystolicBP:      {"SYSTOLIC_BP", "8480-6", "mm[Hg]"},
	DiastolicBP:     {"DIASTOLIC_BP", "8462-4", "mm[Hg]"},
	Temperature:     {"TEMPERATURE", "8310-5", "Cel"},
	BloodGlucose:    {"BLOOD_GLUCOSE", "41653-7", "mg/dL"},
}

// String returns the bare contract name (JSON / GraphQL), e.g. "HEART_RATE".
func (v VitalType) String() string {
	if info, ok := vitalInfos[v]; ok {
		return info.name
	}
	return "UNSPECIFIED"
}

// LOINC returns the primary LOINC code of the vital type (contracts/fhir/mapping-telemetry.md §2).
func (v VitalType) LOINC() string { return vitalInfos[v].loinc }

// Unit returns the UCUM unit of the vital type.
func (v VitalType) Unit() string { return vitalInfos[v].unit }

// Valid reports whether v is a defined vital type.
func (v VitalType) Valid() bool {
	_, ok := vitalInfos[v]
	return ok
}

// RiskLevel is the NEWS2 clinical risk (RCP charts 2 and 4). Values are ordered: a greater value is a higher risk.
type RiskLevel int

const (
	RiskUnspecified RiskLevel = iota
	RiskLow
	RiskLowMedium
	RiskMedium
	RiskHigh
)

func (r RiskLevel) String() string {
	switch r {
	case RiskLow:
		return "LOW"
	case RiskLowMedium:
		return "LOW_MEDIUM"
	case RiskMedium:
		return "MEDIUM"
	case RiskHigh:
		return "HIGH"
	default:
		return "UNSPECIFIED"
	}
}

// French returns the user-facing French label of the risk band.
func (r RiskLevel) French() string {
	switch r {
	case RiskLow:
		return "risque faible"
	case RiskLowMedium:
		return "risque faible à moyen"
	case RiskMedium:
		return "risque moyen"
	case RiskHigh:
		return "risque élevé"
	default:
		return "risque non évalué"
	}
}

// MaxRisk returns the higher of two risk levels.
func MaxRisk(a, b RiskLevel) RiskLevel {
	if a > b {
		return a
	}
	return b
}

// Consciousness is the NEWS2 level of consciousness (Alert or CVPU). Unknown means "not reported yet".
type Consciousness int

const (
	ConsciousnessUnknown Consciousness = iota
	ConsciousnessAlert
	ConsciousnessConfusion
	ConsciousnessVoice
	ConsciousnessPain
	ConsciousnessUnresponsive
)

// IsCVPU reports whether the level is new Confusion, Voice, Pain or Unresponsive (3 NEWS2 points).
func (c Consciousness) IsCVPU() bool {
	return c >= ConsciousnessConfusion && c <= ConsciousnessUnresponsive
}

// Spo2Scale is the NEWS2 SpO2 scale chosen for a patient.
type Spo2Scale int

const (
	Spo2ScaleUnspecified Spo2Scale = iota
	Spo2Scale1
	Spo2Scale2
)

func (s Spo2Scale) String() string {
	if s == Spo2Scale2 {
		return "SCALE_2"
	}
	return "SCALE_1"
}

// News2Parameter is a physiological parameter of the NEWS2 score, in RCP chart order.
type News2Parameter int

const (
	ParamUnspecified News2Parameter = iota
	ParamRespiratoryRate
	ParamSpO2
	ParamSupplementalOxygen
	ParamSystolicBP
	ParamPulse
	ParamConsciousness
	ParamTemperature
)

func (p News2Parameter) String() string {
	switch p {
	case ParamRespiratoryRate:
		return "RESPIRATORY_RATE"
	case ParamSpO2:
		return "SPO2"
	case ParamSupplementalOxygen:
		return "SUPPLEMENTAL_OXYGEN"
	case ParamSystolicBP:
		return "SYSTOLIC_BP"
	case ParamPulse:
		return "PULSE"
	case ParamConsciousness:
		return "CONSCIOUSNESS"
	case ParamTemperature:
		return "TEMPERATURE"
	default:
		return "UNSPECIFIED"
	}
}

// News2Component is the contribution of one parameter to the score.
type News2Component struct {
	Parameter News2Parameter
	// Value is the observed value used for scoring (consciousness and oxygen: 0 = normal/air, 1 = abnormal/oxygen).
	Value  float64
	Points int
}

// News2Score is an aggregate NEWS2 score and its breakdown.
type News2Score struct {
	Total      int
	Risk       RiskLevel // RiskUnspecified when Complete is false (no aggregate band for a partial score)
	Scale      Spo2Scale
	Components []News2Component
	// RedParameter is the first parameter scoring 3 points, ParamUnspecified if none.
	RedParameter News2Parameter
	// Complete is true when every required parameter was available; a partial score is non-decisional.
	Complete   bool
	ComputedAt time.Time
}

// AlertType is the kind of clinical alert. Rules are deterministic (no LLM in the alert path).
type AlertType int

const (
	AlertUnspecified AlertType = iota
	AlertTachycardia
	AlertBradycardia
	AlertHypoxemia
	AlertRespiratoryDistress
	AlertFall
	AlertSuspectedCardiacEvent
	AlertNews2Threshold
)

func (t AlertType) String() string {
	switch t {
	case AlertTachycardia:
		return "TACHYCARDIA"
	case AlertBradycardia:
		return "BRADYCARDIA"
	case AlertHypoxemia:
		return "HYPOXEMIA"
	case AlertRespiratoryDistress:
		return "RESPIRATORY_DISTRESS"
	case AlertFall:
		return "FALL"
	case AlertSuspectedCardiacEvent:
		return "SUSPECTED_CARDIAC_EVENT"
	case AlertNews2Threshold:
		return "NEWS2_THRESHOLD"
	default:
		return "UNSPECIFIED"
	}
}

// French returns the user-facing French label of the alert type.
func (t AlertType) French() string {
	switch t {
	case AlertTachycardia:
		return "Tachycardie persistante"
	case AlertBradycardia:
		return "Bradycardie persistante"
	case AlertHypoxemia:
		return "Hypoxémie"
	case AlertRespiratoryDistress:
		return "Détresse respiratoire"
	case AlertFall:
		return "Chute détectée avec immobilité"
	case AlertSuspectedCardiacEvent:
		return "Suspicion d’événement cardiaque"
	case AlertNews2Threshold:
		return "Seuil NEWS2 atteint"
	default:
		return "Alerte clinique"
	}
}

// ParseAlertType converts a bare contract name ("FALL") to an AlertType.
func ParseAlertType(s string) AlertType {
	for t := AlertTachycardia; t <= AlertNews2Threshold; t++ {
		if t.String() == s {
			return t
		}
	}
	return AlertUnspecified
}

// ParseRiskLevel converts a bare contract name ("HIGH") to a RiskLevel.
func ParseRiskLevel(s string) RiskLevel {
	for r := RiskLow; r <= RiskHigh; r++ {
		if r.String() == s {
			return r
		}
	}
	return RiskUnspecified
}

// AlertStatus is the life cycle of an alert.
type AlertStatus int

const (
	AlertStatusUnspecified AlertStatus = iota
	AlertActive
	AlertAcknowledged
	AlertResolved
)

func (s AlertStatus) String() string {
	switch s {
	case AlertActive:
		return "ACTIVE"
	case AlertAcknowledged:
		return "ACKNOWLEDGED"
	case AlertResolved:
		return "RESOLVED"
	default:
		return "UNSPECIFIED"
	}
}

// ParseAlertStatus converts a bare name ("ACTIVE") to an AlertStatus.
func ParseAlertStatus(s string) AlertStatus {
	for st := AlertActive; st <= AlertResolved; st++ {
		if st.String() == s {
			return st
		}
	}
	return AlertStatusUnspecified
}

// VitalSample is one vital-sign measurement (→ FHIR Observation, vital-signs profile).
type VitalSample struct {
	PatientID            string
	DeviceID             string
	EffectiveAt          time.Time
	Type                 VitalType
	LoincCode            string
	Value                float64
	Unit                 string
	OnSupplementalOxygen bool
	Sequence             uint64
}

// MotionSample is one triaxial accelerometer sample, in g.
type MotionSample struct {
	PatientID   string
	DeviceID    string
	EffectiveAt time.Time
	Ax, Ay, Az  float64
	Sequence    uint64
}

// FallEvidence details a FALL alert.
type FallEvidence struct {
	ImpactG           float64
	ImmobilitySeconds uint32
}

// Alert is a clinical alert (→ FHIR Flag + DetectedIssue).
type Alert struct {
	ID             string // UUIDv7, also the workflow id of the intervention
	PatientID      string
	DeviceID       string
	Type           AlertType
	Risk           RiskLevel
	Status         AlertStatus
	Message        string // French
	News2          *News2Score
	Evidence       []VitalSample
	Fall           *FallEvidence
	RaisedAt       time.Time
	AcknowledgedAt time.Time // zero when not acknowledged
	AcknowledgedBy string
	AckNote        string
}

// Clone returns a deep copy of the alert, so that in-memory adapters never share mutable state with callers.
func (a Alert) Clone() Alert {
	c := a
	if a.News2 != nil {
		n := *a.News2
		n.Components = append([]News2Component(nil), a.News2.Components...)
		c.News2 = &n
	}
	c.Evidence = append([]VitalSample(nil), a.Evidence...)
	if a.Fall != nil {
		f := *a.Fall
		c.Fall = &f
	}
	return c
}

// PatientProfile is the monitoring configuration of a patient (seed `patients[].monitoring`).
type PatientProfile struct {
	PatientID            string
	DeviceID             string
	Spo2Scale            Spo2Scale
	OnSupplementalOxygen bool
}
