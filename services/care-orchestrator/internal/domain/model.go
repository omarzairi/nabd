// Package domain holds the pure business vocabulary and rules of the emergency-care process
// (design spec §7). It has no dependency on Temporal, Kafka or any transport: everything here is
// deterministic and unit-tested in isolation.
package domain

import (
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// Step is one step of the emergency-care process. The values are the CANONICAL InterventionStep
// list of the contracts (contracts/jsonschema/common.schema.json, GraphQL enum InterventionStep)
// and the element ids of docs/architecture/diagrams/emergency-care.bpmn.
type Step string

// Canonical process steps (BPMN element ids).
const (
	StepTriggered            Step = "TRIGGERED"
	StepPatientContext       Step = "PATIENT_CONTEXT"
	StepCoverageCheck        Step = "COVERAGE_CHECK"
	StepRoutingDecision      Step = "ROUTING_DECISION"
	StepAmbulanceDispatch    Step = "AMBULANCE_DISPATCH"
	StepEmergencyAppointment Step = "EMERGENCY_APPOINTMENT"
	StepAIBriefing           Step = "AI_BRIEFING"
	StepSheetPublished       Step = "SHEET_PUBLISHED"
	StepAwaitingAck          Step = "AWAITING_ACK"
	StepEscalated            Step = "ESCALATED"
	StepCareSheetIssued      Step = "CARE_SHEET_ISSUED"
	StepCompensating         Step = "COMPENSATING"
	StepCompleted            Step = "COMPLETED"
	StepFalseAlarm           Step = "FALSE_ALARM"
)

// AllSteps lists every canonical step, in process order.
func AllSteps() []Step {
	return []Step{
		StepTriggered, StepPatientContext, StepCoverageCheck, StepRoutingDecision, StepAmbulanceDispatch,
		StepEmergencyAppointment, StepAIBriefing, StepSheetPublished, StepAwaitingAck, StepEscalated,
		StepCareSheetIssued, StepCompensating, StepCompleted, StepFalseAlarm,
	}
}

// StepStatus is the progress of one step (contract enum StepStatus).
type StepStatus string

// Step statuses.
const (
	StepStatusStarted     StepStatus = "STARTED"
	StepStatusCompleted   StepStatus = "COMPLETED"
	StepStatusFailed      StepStatus = "FAILED"
	StepStatusSkipped     StepStatus = "SKIPPED"
	StepStatusCompensated StepStatus = "COMPENSATED"
)

// InterventionStatus is the overall state of an intervention (contract enum InterventionStatus).
type InterventionStatus string

// Intervention statuses.
const (
	StatusInProgress  InterventionStatus = "IN_PROGRESS"
	StatusAwaitingAck InterventionStatus = "AWAITING_ACK"
	StatusEscalated   InterventionStatus = "ESCALATED"
	StatusCompleted   InterventionStatus = "COMPLETED"
	StatusFalseAlarm  InterventionStatus = "FALSE_ALARM"
	StatusFailed      InterventionStatus = "FAILED"
)

// Outcome is the final result carried by `intervention.completed`.
type Outcome string

// Outcomes.
const (
	OutcomeCompleted  Outcome = "COMPLETED"
	OutcomeFalseAlarm Outcome = "FALSE_ALARM"
	OutcomeFailed     Outcome = "FAILED"
)

// RiskLevel is the NEWS2 clinical risk band.
type RiskLevel string

// Risk levels.
const (
	RiskLow       RiskLevel = "LOW"
	RiskLowMedium RiskLevel = "LOW_MEDIUM"
	RiskMedium    RiskLevel = "MEDIUM"
	RiskHigh      RiskLevel = "HIGH"
)

// AlertType is the clinical alert category.
type AlertType string

// Alert types.
const (
	AlertTachycardia           AlertType = "TACHYCARDIA"
	AlertBradycardia           AlertType = "BRADYCARDIA"
	AlertHypoxemia             AlertType = "HYPOXEMIA"
	AlertRespiratoryDistress   AlertType = "RESPIRATORY_DISTRESS"
	AlertFall                  AlertType = "FALL"
	AlertSuspectedCardiacEvent AlertType = "SUSPECTED_CARDIAC_EVENT"
	AlertNews2Threshold        AlertType = "NEWS2_THRESHOLD"
)

// RoutingDecision is the orientation chosen by the explicit rules.
type RoutingDecision string

// Routing decisions.
const (
	RoutingAmbulance            RoutingDecision = "AMBULANCE"
	RoutingEmergencyAppointment RoutingDecision = "EMERGENCY_APPOINTMENT"
)

// CoverageStatus is the result of the CNAM coverage check.
type CoverageStatus string

// Coverage statuses.
const (
	CoverageCovered CoverageStatus = "COVERED"
	CoverageClosed  CoverageStatus = "CLOSED"
	CoverageUnknown CoverageStatus = "UNKNOWN"
)

// BillingStatus is the billing status of a care sheet.
type BillingStatus string

// Billing statuses.
const (
	BillingAccepted     BillingStatus = "ACCEPTED"
	BillingRejected     BillingStatus = "REJECTED"
	BillingToRegularize BillingStatus = "TO_REGULARIZE"
)

// BriefingSource tells where an intervention sheet comes from.
type BriefingSource string

// Briefing sources.
const (
	BriefingLLM   BriefingSource = "LLM"
	BriefingRules BriefingSource = "RULES"
)

// Compensation names a saga compensation that was executed.
type Compensation string

// Compensations.
const (
	CompensationAmbulanceCancelled  Compensation = "AMBULANCE_CANCELLED"
	CompensationAppointmentReleased Compensation = "APPOINTMENT_RELEASED"
)

// Sex is the administrative sex.
type Sex string

// Sexes.
const (
	SexMale   Sex = "MALE"
	SexFemale Sex = "FEMALE"
)

// News2Component is the contribution of one parameter to the NEWS2 score.
type News2Component struct {
	Parameter string  `json:"parameter"`
	Value     float64 `json:"value"`
	Points    int     `json:"points"`
}

// News2Score is the NEWS2 score and its breakdown, as carried by `alert.raised`.
type News2Score struct {
	Total        int              `json:"total"`
	Risk         RiskLevel        `json:"risk"`
	Spo2Scale    string           `json:"spo2Scale"`
	Components   []News2Component `json:"components"`
	RedParameter string           `json:"redParameter,omitempty"`
	Complete     bool             `json:"complete"`
}

// FallDetail describes a confirmed fall.
type FallDetail struct {
	ImpactG           float64 `json:"impactG"`
	ImmobilitySeconds int     `json:"immobilitySeconds"`
}

// Alert is the payload of `tn.nabd.telemetry.alert.raised.v1` restricted to what the process needs
// (tolerant reader: unknown properties are ignored).
type Alert struct {
	AlertID   string      `json:"alertId"`
	PatientID string      `json:"patientId"`
	DeviceID  string      `json:"deviceId"`
	Type      AlertType   `json:"type"`
	Risk      RiskLevel   `json:"risk"`
	Message   string      `json:"message"`
	News2     *News2Score `json:"news2,omitempty"`
	Fall      *FallDetail `json:"fall,omitempty"`
	RaisedAt  time.Time   `json:"raisedAt"`
}

var (
	knownRisks = map[RiskLevel]bool{RiskLow: true, RiskLowMedium: true, RiskMedium: true, RiskHigh: true}
	knownTypes = map[AlertType]bool{
		AlertTachycardia: true, AlertBradycardia: true, AlertHypoxemia: true, AlertRespiratoryDistress: true,
		AlertFall: true, AlertSuspectedCardiacEvent: true, AlertNews2Threshold: true,
	}
)

// Validate checks the properties the process depends on. An invalid alert can never be processed:
// the consumer sends it to the dead letter channel instead of retrying.
func (a Alert) Validate() error {
	var errs []error
	if _, err := uuid.Parse(a.AlertID); err != nil {
		errs = append(errs, errors.New("alertId: UUID attendu"))
	}
	if _, err := uuid.Parse(a.PatientID); err != nil {
		errs = append(errs, errors.New("patientId: UUID attendu"))
	}
	if !knownTypes[a.Type] {
		errs = append(errs, fmt.Errorf("type: valeur inconnue %q", a.Type))
	}
	if !knownRisks[a.Risk] {
		errs = append(errs, fmt.Errorf("risk: valeur inconnue %q", a.Risk))
	}
	if a.RaisedAt.IsZero() {
		errs = append(errs, errors.New("raisedAt: horodatage obligatoire"))
	}
	return errors.Join(errs...)
}

// Condition is a medical history entry of the certified patient record.
type Condition struct {
	ICD10Code string `json:"icd10Code"`
	Label     string `json:"label"`
	APCI      bool   `json:"apci"`
}

// Allergy is a known allergy.
type Allergy struct {
	Substance string `json:"substance"`
	Severity  string `json:"severity"` // MILD | MODERATE | SEVERE
	Reaction  string `json:"reaction,omitempty"`
}

// Treatment is a current treatment.
type Treatment struct {
	DCI     string `json:"dci"`
	ATCCode string `json:"atcCode,omitempty"`
	Dosage  string `json:"dosage,omitempty"`
}

// PatientContext is the clinical context read from the certified patient record. It deliberately
// carries NO direct identifier (no name, no CNAM number): it is stored in the workflow history and
// sent, pseudonymised, to the AI copilot (data minimisation, design spec §8.1).
type PatientContext struct {
	BirthDate  string      `json:"birthDate"`
	Sex        Sex         `json:"sex"`
	Conditions []Condition `json:"conditions"`
	Allergies  []Allergy   `json:"allergies"`
	Treatments []Treatment `json:"treatments"`
}

// Finding is one statement of an intervention sheet, traced to its source data.
type Finding struct {
	Statement string `json:"statement"`
	SourceRef string `json:"sourceRef"`
}

// Sheet is the intervention sheet shown to the physician (decision support, never a decision).
type Sheet struct {
	Summary           string         `json:"summary"`
	Source            BriefingSource `json:"source"`
	Model             string         `json:"model,omitempty"`
	Findings          []Finding      `json:"findings"`
	Recommendations   []string       `json:"recommendations"`
	Allergies         []string       `json:"allergies"`
	CurrentTreatments []string       `json:"currentTreatments"`
	CoverageNote      string         `json:"coverageNote,omitempty"`
	GeneratedAt       time.Time      `json:"generatedAt"`
}
