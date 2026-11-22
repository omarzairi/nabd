package domain_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

var seedRule = domain.StartRule{
	Risks:      []domain.RiskLevel{domain.RiskMedium, domain.RiskHigh},
	AlertTypes: []domain.AlertType{domain.AlertFall, domain.AlertSuspectedCardiacEvent},
}

func TestStartRule_R10(t *testing.T) {
	cases := []struct {
		name string
		typ  domain.AlertType
		risk domain.RiskLevel
		want bool
	}{
		{"HIGH risk starts", domain.AlertNews2Threshold, domain.RiskHigh, true},
		{"MEDIUM risk starts", domain.AlertTachycardia, domain.RiskMedium, true},
		{"LOW risk is dashboard-only", domain.AlertTachycardia, domain.RiskLow, false},
		{"LOW_MEDIUM risk is dashboard-only", domain.AlertHypoxemia, domain.RiskLowMedium, false},
		{"fall starts whatever the risk", domain.AlertFall, domain.RiskLow, true},
		{"suspected cardiac event starts whatever the risk", domain.AlertSuspectedCardiacEvent, domain.RiskLowMedium, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := seedRule.ShouldStart(domain.Alert{Type: tc.typ, Risk: tc.risk})
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestDecideRouting(t *testing.T) {
	cases := []struct {
		name  string
		alert domain.Alert
		want  domain.RoutingDecision
	}{
		{"HIGH risk -> ambulance", domain.Alert{Type: domain.AlertSuspectedCardiacEvent, Risk: domain.RiskHigh}, domain.RoutingAmbulance},
		{"MEDIUM risk -> emergency appointment", domain.Alert{Type: domain.AlertTachycardia, Risk: domain.RiskMedium}, domain.RoutingEmergencyAppointment},
		{"fall with immobility -> ambulance even at lower risk", domain.Alert{Type: domain.AlertFall, Risk: domain.RiskLow, Fall: &domain.FallDetail{ImpactG: 4.2, ImmobilitySeconds: 30}}, domain.RoutingAmbulance},
		{"fall without immobility -> emergency appointment", domain.Alert{Type: domain.AlertFall, Risk: domain.RiskLow, Fall: &domain.FallDetail{ImpactG: 4.2}}, domain.RoutingEmergencyAppointment},
		{"cardiac event at lower risk -> emergency appointment", domain.Alert{Type: domain.AlertSuspectedCardiacEvent, Risk: domain.RiskLowMedium}, domain.RoutingEmergencyAppointment},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, domain.DecideRouting(tc.alert))
		})
	}
}

func TestBillingForCoverage_EmergencyIsNeverRefused(t *testing.T) {
	billing, known := domain.BillingForCoverage(domain.CoverageClosed)
	assert.True(t, known)
	assert.Equal(t, domain.BillingToRegularize, billing)

	billing, known = domain.BillingForCoverage(domain.CoverageUnknown)
	assert.True(t, known)
	assert.Equal(t, domain.BillingToRegularize, billing)

	_, known = domain.BillingForCoverage(domain.CoverageCovered)
	assert.False(t, known, "open rights: the billing status is decided by the CNAM when the care sheet is issued")
}

func TestIdempotencyKey_MatchesPortalContract(t *testing.T) {
	const id = "0190a000-0000-7000-8005-000000000001"
	assert.Equal(t, id+":ambulance-dispatch", domain.IdempotencyKey(id, domain.StepAmbulanceDispatch))
	assert.Equal(t, id+":emergency-appointment", domain.IdempotencyKey(id, domain.StepEmergencyAppointment))
}

func TestPatientRef_IsOpaqueStableAndContractShaped(t *testing.T) {
	const patient = "0190a000-0000-7000-8000-000000000001"
	ref := domain.PatientRef("salt", patient)
	assert.Regexp(t, `^patient-[0-9a-f]{16}$`, ref)
	assert.Equal(t, ref, domain.PatientRef("salt", patient))
	assert.NotEqual(t, ref, domain.PatientRef("other-salt", patient))
	assert.NotContains(t, ref, "0190a000")
}

func TestEventID_IsDeterministicPerSequence(t *testing.T) {
	const id = "0190a000-0000-7000-8005-000000000001"
	assert.Equal(t, domain.EventID(id, "step", 3), domain.EventID(id, "step", 3))
	assert.NotEqual(t, domain.EventID(id, "step", 3), domain.EventID(id, "step", 4))
	assert.NotEqual(t, domain.EventID(id, "step", 3), domain.EventID(id, "completed", 3))
	assert.Regexp(t, `^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`, domain.EventID(id, "step", 3))
}

func TestAgeAt(t *testing.T) {
	at := time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)
	age, ok := domain.AgeAt("1959-03-12", at)
	require.True(t, ok)
	assert.Equal(t, 67, age)

	age, ok = domain.AgeAt("1959-12-01", at)
	require.True(t, ok)
	assert.Equal(t, 66, age, "birthday not reached yet this year")

	_, ok = domain.AgeAt("", at)
	assert.False(t, ok)
	_, ok = domain.AgeAt("12/03/1959", at)
	assert.False(t, ok)
}

func validAlert() domain.Alert {
	return domain.Alert{
		AlertID:   "0190a000-0000-7000-8005-000000000001",
		PatientID: "0190a000-0000-7000-8000-000000000001",
		DeviceID:  "NBD-DEV-0001",
		Type:      domain.AlertSuspectedCardiacEvent,
		Risk:      domain.RiskHigh,
		Message:   "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
		RaisedAt:  time.Date(2026, 11, 17, 10, 20, 30, 0, time.UTC),
	}
}

func TestAlertValidate(t *testing.T) {
	require.NoError(t, validAlert().Validate())

	a := validAlert()
	a.AlertID = "not-a-uuid"
	assert.ErrorContains(t, a.Validate(), "alertId")

	a = validAlert()
	a.PatientID = ""
	assert.ErrorContains(t, a.Validate(), "patientId")

	a = validAlert()
	a.Risk = "EXTREME"
	assert.ErrorContains(t, a.Validate(), "risk")

	a = validAlert()
	a.Type = "UNKNOWN_TYPE"
	assert.ErrorContains(t, a.Validate(), "type")

	a = validAlert()
	a.RaisedAt = time.Time{}
	assert.ErrorContains(t, a.Validate(), "raisedAt")
}
