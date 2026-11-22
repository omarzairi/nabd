package domain

import "time"

// StepChanged is the payload of `tn.nabd.care.intervention.step.changed.v1`
// (contracts/jsonschema/care.intervention.step.changed.v1.schema.json). The web client highlights
// `step` on the BPMN diagram.
type StepChanged struct {
	InterventionID string             `json:"interventionId"`
	AlertID        string             `json:"alertId"`
	PatientID      string             `json:"patientId"`
	Step           Step               `json:"step"`
	StepStatus     StepStatus         `json:"stepStatus"`
	PreviousStep   Step               `json:"previousStep,omitempty"`
	Status         InterventionStatus `json:"status"`
	Detail         string             `json:"detail,omitempty"`
	// Attributes carries step-specific scalar values (coverageStatus, routingDecision, dispatchId, …).
	Attributes map[string]any `json:"attributes,omitempty"`
	Sequence   int            `json:"sequence"`
	OccurredAt time.Time      `json:"occurredAt"`
}

// Completed is the payload of `tn.nabd.care.intervention.completed.v1`
// (contracts/jsonschema/care.intervention.completed.v1.schema.json).
type Completed struct {
	InterventionID      string          `json:"interventionId"`
	AlertID             string          `json:"alertId"`
	PatientID           string          `json:"patientId"`
	Outcome             Outcome         `json:"outcome"`
	RoutingDecision     RoutingDecision `json:"routingDecision,omitempty"`
	CoverageStatus      CoverageStatus  `json:"coverageStatus,omitempty"`
	BillingStatus       BillingStatus   `json:"billingStatus,omitempty"`
	CareSheetNumber     string          `json:"careSheetNumber,omitempty"`
	AmbulanceDispatchID string          `json:"ambulanceDispatchId,omitempty"`
	AppointmentID       string          `json:"appointmentId,omitempty"`
	AcknowledgedBy      string          `json:"acknowledgedBy,omitempty"`
	Escalated           bool            `json:"escalated"`
	Compensations       []Compensation  `json:"compensations"`
	StartedAt           time.Time       `json:"startedAt"`
	CompletedAt         time.Time       `json:"completedAt"`
	DurationMs          int64           `json:"durationMs"`
	// Sequence orders this event after the step events of the intervention; it only feeds the
	// deterministic CloudEvents id and is not part of the payload.
	Sequence int `json:"-"`
}

// Specialty is a portal practitioner specialty.
type Specialty string

// Specialties used for emergency teleconsultations.
const (
	SpecialtyCardiology     Specialty = "CARDIOLOGY"
	SpecialtyPneumology     Specialty = "PNEUMOLOGY"
	SpecialtyFamilyMedicine Specialty = "FAMILY_MEDICINE"
)

// SpecialtyFor picks the specialty of the emergency teleconsultation from the alert type.
func SpecialtyFor(t AlertType) Specialty {
	switch t {
	case AlertTachycardia, AlertBradycardia, AlertSuspectedCardiacEvent:
		return SpecialtyCardiology
	case AlertHypoxemia, AlertRespiratoryDistress:
		return SpecialtyPneumology
	default:
		return SpecialtyFamilyMedicine
	}
}

// DispatchPriority is the ambulance dispatch priority of the portal contract.
type DispatchPriority string

// Dispatch priorities.
const (
	PriorityP1 DispatchPriority = "P1"
	PriorityP2 DispatchPriority = "P2"
)

// PriorityFor gives the ambulance priority: P1 for a high clinical risk, P2 otherwise.
func PriorityFor(r RiskLevel) DispatchPriority {
	if r == RiskHigh {
		return PriorityP1
	}
	return PriorityP2
}
