package domain

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
)

// StartRule is ruling R10: telemetry publishes EVERY alert; the orchestrator starts the emergency
// process only when the risk or the alert type justifies it. Values come from the reference data
// (contracts/seed/seed-data.yaml, orchestration.startWorkflowWhen).
type StartRule struct {
	Risks      []RiskLevel
	AlertTypes []AlertType
}

// ShouldStart tells whether the alert must start EmergencyCareWorkflow. Other alerts stay
// dashboard-only.
func (r StartRule) ShouldStart(a Alert) bool {
	return slices.Contains(r.Risks, a.Risk) || slices.Contains(r.AlertTypes, a.Type)
}

// DecideRouting applies the explicit routing rules (step ROUTING_DECISION, design spec §7.4):
// high risk, or a confirmed fall with immobility, sends an ambulance; every other alert that
// started the process gets an emergency teleconsultation. No AI is involved in this decision.
func DecideRouting(a Alert) RoutingDecision {
	if a.Risk == RiskHigh {
		return RoutingAmbulance
	}
	if a.Type == AlertFall && a.Fall != nil && a.Fall.ImmobilitySeconds > 0 {
		return RoutingAmbulance
	}
	return RoutingEmergencyAppointment
}

// BillingForCoverage implements the ethical rule "an emergency is never refused" (ruling R11):
// with closed or unknown rights the intervention goes on and the billing is "to regularise".
// With open rights the billing status is only known once the CNAM has issued the care sheet.
func BillingForCoverage(c CoverageStatus) (BillingStatus, bool) {
	if c == CoverageClosed || c == CoverageUnknown {
		return BillingToRegularize, true
	}
	return "", false
}

// IdempotencyKey derives the `Idempotency-Key` of a portal call from the workflow id and the step,
// as prescribed by the portal contract (`{interventionId}:ambulance-dispatch`, …). Being a pure
// function of the workflow identity, a retried activity always replays the same key.
func IdempotencyKey(interventionID string, step Step) string {
	switch step {
	case StepAmbulanceDispatch:
		return interventionID + ":ambulance-dispatch"
	case StepEmergencyAppointment:
		return interventionID + ":emergency-appointment"
	default:
		return fmt.Sprintf("%s:%s", interventionID, step)
	}
}

// PatientRef computes the opaque pseudonym sent to the AI copilot instead of the patient id
// (salted SHA-256, not reversible on the AI side).
func PatientRef(salt, patientID string) string {
	sum := sha256.Sum256([]byte(salt + ":" + patientID))
	return "patient-" + hex.EncodeToString(sum[:8])
}

// eventNamespace is the UUIDv5 namespace of the events published by the orchestrator.
var eventNamespace = uuid.NewSHA1(uuid.NameSpaceURL, []byte("https://nabd.tn/care-orchestrator/events"))

// EventID derives a deterministic CloudEvents id from the intervention, the event kind and its
// sequence number: a retried publication carries the same `ce_id`, so idempotent consumers
// de-duplicate it.
func EventID(interventionID, kind string, sequence int) string {
	return uuid.NewSHA1(eventNamespace, fmt.Appendf(nil, "%s|%s|%d", interventionID, kind, sequence)).String()
}

// AgeAt computes the age in full years at the given instant from an ISO birth date.
func AgeAt(birthDate string, at time.Time) (int, bool) {
	born, err := time.Parse(time.DateOnly, birthDate)
	if err != nil {
		return 0, false
	}
	age := at.Year() - born.Year()
	if at.Month() < born.Month() || (at.Month() == born.Month() && at.Day() < born.Day()) {
		age--
	}
	if age < 0 {
		return 0, false
	}
	return age, true
}
