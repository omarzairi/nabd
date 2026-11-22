package workflow_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"go.temporal.io/sdk/client"
	"go.temporal.io/sdk/testsuite"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

const (
	alertID    = "0190a000-0000-7000-8005-000000000001"
	patientID  = "0190a000-0000-7000-8000-000000000001"
	dispatchID = "0190a000-0000-7000-8006-000000000001"
	apptID     = "0190a000-0000-7000-8003-000000000009"
)

// acts is only used to reference activity methods by name.
var acts *activities.Activities

// harness wires a Temporal test environment whose activities are all mocked, with the nominal
// ("happy path") behaviour; each test overrides what it exercises.
type harness struct {
	t      *testing.T
	env    *testsuite.TestWorkflowEnvironment
	events []domain.StepChanged
	done   []domain.Completed
	sheets []activities.PublishSheetInput
	// Injected failures of the recording activities.
	eventsErr       error
	publishSheetErr error
	// stepCall is the PublishStepChanged mock, so that a test can slow it down (.After).
	stepCall *testsuite.MockCallWrapper
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	var suite testsuite.WorkflowTestSuite
	h := &harness{t: t, env: suite.NewTestWorkflowEnvironment()}
	h.env.RegisterActivity(&activities.Activities{})
	// In production the consumer starts the workflow with id = alertId.
	h.env.SetStartWorkflowOptions(client.StartWorkflowOptions{ID: alertID})

	h.stepCall = h.env.OnActivity(acts.PublishStepChanged, mock.Anything, mock.Anything).
		Return(func(_ context.Context, e domain.StepChanged) error {
			if h.eventsErr != nil {
				return h.eventsErr
			}
			h.events = append(h.events, e)
			return nil
		}).Maybe()
	h.env.OnActivity(acts.PublishCompleted, mock.Anything, mock.Anything).
		Return(func(_ context.Context, e domain.Completed) error {
			if h.eventsErr != nil {
				return h.eventsErr
			}
			h.done = append(h.done, e)
			return nil
		}).Maybe()
	h.env.OnActivity(acts.PublishSheet, mock.Anything, mock.Anything).
		Return(func(_ context.Context, in activities.PublishSheetInput) error {
			if h.publishSheetErr != nil {
				return h.publishSheetErr
			}
			h.sheets = append(h.sheets, in)
			return nil
		}).Maybe()
	return h
}

// nominal mocks every business activity with a successful answer. `.Maybe()` keeps the
// expectations optional so that each scenario asserts explicitly what must (not) be called.
func (h *harness) nominal() *harness {
	h.env.OnActivity(acts.GetPatientContext, mock.Anything, mock.Anything).
		Return(&domain.PatientContext{BirthDate: "1959-03-12", Sex: domain.SexMale}, nil).Maybe()
	h.env.OnActivity(acts.CheckCoverage, mock.Anything, mock.Anything).
		Return(activities.CoverageResult{Status: domain.CoverageCovered}, nil).Maybe()
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(activities.DispatchResult{DispatchID: dispatchID, AmbulanceID: "AMB-01", ETAMinutes: 8}, nil).Maybe()
	h.env.OnActivity(acts.BookEmergencyAppointment, mock.Anything, mock.Anything).
		Return(activities.AppointmentResult{AppointmentID: apptID}, nil).Maybe()
	h.env.OnActivity(acts.GenerateBriefing, mock.Anything, mock.Anything).
		Return(domain.Sheet{Summary: "Synthèse IA", Source: domain.BriefingLLM, Model: "claude-opus-5-5",
			Findings: []domain.Finding{}, Recommendations: []string{}, Allergies: []string{}, CurrentTreatments: []string{}}, nil).Maybe()
	h.env.OnActivity(acts.IssueCareSheet, mock.Anything, mock.Anything).
		Return(activities.CareSheetResult{Number: "BS-2026-000102", BillingStatus: domain.BillingAccepted}, nil).Maybe()
	h.env.OnActivity(acts.CancelAmbulanceDispatch, mock.Anything, mock.Anything).Return(nil).Maybe()
	h.env.OnActivity(acts.CancelAppointment, mock.Anything, mock.Anything).Return(nil).Maybe()
	return h
}

func highRiskAlert() domain.Alert {
	return domain.Alert{
		AlertID: alertID, PatientID: patientID, DeviceID: "NBD-DEV-0001",
		Type: domain.AlertSuspectedCardiacEvent, Risk: domain.RiskHigh,
		Message:  "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
		RaisedAt: time.Date(2026, 11, 17, 10, 20, 30, 0, time.UTC),
	}
}

func mediumRiskAlert() domain.Alert {
	a := highRiskAlert()
	a.Type, a.Risk, a.Message = domain.AlertTachycardia, domain.RiskMedium, "Tachycardie persistante — NEWS2 = 5 (risque moyen)"
	return a
}

func (h *harness) acknowledgeAfter(d time.Duration) {
	h.env.RegisterDelayedCallback(func() {
		h.env.SignalWorkflow(workflow.SignalAcknowledge, workflow.Acknowledgement{
			AcknowledgedBy: "dr.belhadj", Note: "Fiche lue", AcknowledgedAt: time.Date(2026, 11, 17, 10, 22, 5, 0, time.UTC),
		})
	}, d)
}

func (h *harness) falseAlarmAfter(d time.Duration) {
	h.env.RegisterDelayedCallback(func() {
		h.env.SignalWorkflow(workflow.SignalFalseAlarm, workflow.FalseAlarm{
			DeclaredBy: "dr.belhadj", Reason: "Capteur déplacé", DeclaredAt: time.Date(2026, 11, 17, 10, 22, 5, 0, time.UTC),
		})
	}, d)
}

func (h *harness) run(alert domain.Alert) (workflow.Result, error) {
	h.t.Helper()
	h.env.ExecuteWorkflow(workflow.EmergencyCareWorkflow, workflow.Input{Alert: alert, EscalationTimeout: 2 * time.Minute})
	require.True(h.t, h.env.IsWorkflowCompleted())
	if err := h.env.GetWorkflowError(); err != nil {
		return workflow.Result{}, err
	}
	var res workflow.Result
	require.NoError(h.t, h.env.GetWorkflowResult(&res))
	return res, nil
}

// trail renders the published step events as "STEP:STATUS" for compact assertions.
func (h *harness) trail() []string {
	out := make([]string, 0, len(h.events))
	for _, e := range h.events {
		out = append(out, string(e.Step)+":"+string(e.StepStatus))
	}
	return out
}

func (h *harness) event(step domain.Step, status domain.StepStatus) domain.StepChanged {
	h.t.Helper()
	for _, e := range h.events {
		if e.Step == step && e.StepStatus == status {
			return e
		}
	}
	h.t.Fatalf("no %s:%s event in %v", step, status, h.trail())
	return domain.StepChanged{}
}

func TestHighRisk_DispatchesAmbulanceAndCompletes(t *testing.T) {
	h := newHarness(t).nominal()
	h.acknowledgeAfter(30 * time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, domain.RoutingAmbulance, res.RoutingDecision)
	assert.Equal(t, dispatchID, res.AmbulanceDispatchID)
	assert.Empty(t, res.AppointmentID)
	assert.Equal(t, domain.CoverageCovered, res.CoverageStatus)
	assert.Equal(t, domain.BillingAccepted, res.BillingStatus)
	assert.Equal(t, "BS-2026-000102", res.CareSheetNumber)
	assert.Equal(t, "dr.belhadj", res.AcknowledgedBy)
	assert.False(t, res.Escalated)

	h.env.AssertNumberOfCalls(t, "DispatchAmbulance", 1)
	h.env.AssertNotCalled(t, "BookEmergencyAppointment", mock.Anything, mock.Anything)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)

	assert.Equal(t, []string{
		"TRIGGERED:COMPLETED",
		"PATIENT_CONTEXT:STARTED", "PATIENT_CONTEXT:COMPLETED",
		"COVERAGE_CHECK:STARTED", "COVERAGE_CHECK:COMPLETED",
		"ROUTING_DECISION:COMPLETED",
		"AMBULANCE_DISPATCH:STARTED", "AMBULANCE_DISPATCH:COMPLETED",
		"AI_BRIEFING:STARTED", "AI_BRIEFING:COMPLETED",
		"SHEET_PUBLISHED:STARTED", "SHEET_PUBLISHED:COMPLETED",
		"AWAITING_ACK:STARTED", "AWAITING_ACK:COMPLETED",
		"CARE_SHEET_ISSUED:STARTED", "CARE_SHEET_ISSUED:COMPLETED",
		"COMPLETED:COMPLETED",
	}, h.trail())

	dispatched := h.event(domain.StepAmbulanceDispatch, domain.StepStatusCompleted)
	assert.Equal(t, 8, dispatched.Sequence, "same sequence as the contract example")
	assert.Equal(t, domain.StepRoutingDecision, dispatched.PreviousStep)
	assert.Equal(t, "AMBULANCE", dispatched.Attributes["routingDecision"])
	assert.Equal(t, dispatchID, dispatched.Attributes["dispatchId"])

	require.Len(t, h.done, 1)
	assert.Equal(t, domain.OutcomeCompleted, h.done[0].Outcome)
	assert.Equal(t, alertID, h.done[0].InterventionID, "interventionId = alertId = workflow id")
	assert.Empty(t, h.done[0].Compensations)
	assert.NotNil(t, h.done[0].Compensations)
}

func TestHighRisk_PortalCallCarriesDeterministicIdempotencyKey(t *testing.T) {
	h := newHarness(t)
	var got activities.DispatchInput
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(func(_ context.Context, in activities.DispatchInput) (activities.DispatchResult, error) {
			got = in
			return activities.DispatchResult{DispatchID: dispatchID}, nil
		})
	h.nominal()
	h.acknowledgeAfter(time.Second)

	_, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, alertID+":ambulance-dispatch", got.IdempotencyKey)
	assert.Equal(t, domain.PriorityP1, got.Priority)
	assert.Equal(t, alertID, got.InterventionID)
}

func TestMediumRisk_BooksEmergencyAppointment(t *testing.T) {
	h := newHarness(t)
	var got activities.AppointmentInput
	h.env.OnActivity(acts.BookEmergencyAppointment, mock.Anything, mock.Anything).
		Return(func(_ context.Context, in activities.AppointmentInput) (activities.AppointmentResult, error) {
			got = in
			return activities.AppointmentResult{AppointmentID: apptID}, nil
		})
	h.nominal()
	h.acknowledgeAfter(time.Second)

	res, err := h.run(mediumRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.RoutingEmergencyAppointment, res.RoutingDecision)
	assert.Equal(t, apptID, res.AppointmentID)
	assert.Empty(t, res.AmbulanceDispatchID)
	assert.Equal(t, alertID+":emergency-appointment", got.IdempotencyKey)
	assert.Equal(t, domain.SpecialtyCardiology, got.Specialty)
	h.env.AssertNotCalled(t, "DispatchAmbulance", mock.Anything, mock.Anything)
	assert.Contains(t, h.trail(), "EMERGENCY_APPOINTMENT:COMPLETED")
	assert.NotContains(t, h.trail(), "AMBULANCE_DISPATCH:STARTED")
}

// Review focus: patient 6 (Salma Jaziri) — closed CNAM rights never stop an emergency.
func TestCoverageClosed_ContinuesWithBillingToRegularize(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.CheckCoverage, mock.Anything, mock.Anything).
		Return(activities.CoverageResult{Status: domain.CoverageClosed, ClosureReason: "INSUFFICIENT_CONTRIBUTIONS"}, nil)
	h.env.OnActivity(acts.IssueCareSheet, mock.Anything, mock.Anything).
		Return(activities.CareSheetResult{Number: "BS-2026-000103", BillingStatus: domain.BillingToRegularize}, nil)
	h.nominal()
	h.acknowledgeAfter(time.Second)

	alert := highRiskAlert()
	alert.PatientID = "0190a000-0000-7000-8000-000000000006"
	res, err := h.run(alert)
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, domain.CoverageClosed, res.CoverageStatus)
	assert.Equal(t, domain.BillingToRegularize, res.BillingStatus)
	assert.Equal(t, domain.RoutingAmbulance, res.RoutingDecision, "the ambulance is dispatched despite closed rights")
	h.env.AssertNumberOfCalls(t, "DispatchAmbulance", 1)

	coverage := h.event(domain.StepCoverageCheck, domain.StepStatusCompleted)
	assert.Equal(t, "CLOSED", coverage.Attributes["coverageStatus"])
	assert.Equal(t, "TO_REGULARIZE", coverage.Attributes["billingStatus"])

	require.Len(t, h.sheets, 1)
	assert.Equal(t, domain.CoverageClosed, h.sheets[0].Coverage)
	require.Len(t, h.done, 1)
	assert.Equal(t, domain.BillingToRegularize, h.done[0].BillingStatus)
}

func TestCoverageUnavailable_RetriesThenRecordsUnknownAndContinues(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.CheckCoverage, mock.Anything, mock.Anything).
		Return(activities.CoverageResult{}, errors.New("rpc error: code = Unavailable desc = CNAM injoignable"))
	h.nominal()
	h.acknowledgeAfter(5 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	h.env.AssertNumberOfCalls(t, "CheckCoverage", workflow.CoverageMaxAttempts)
	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, domain.CoverageUnknown, res.CoverageStatus)
	h.env.AssertNumberOfCalls(t, "DispatchAmbulance", 1)

	failed := h.event(domain.StepCoverageCheck, domain.StepStatusFailed)
	assert.Equal(t, "UNKNOWN", failed.Attributes["coverageStatus"])
	assert.Equal(t, "TO_REGULARIZE", failed.Attributes["billingStatus"])
	assert.Equal(t, domain.StatusInProgress, failed.Status, "a failed coverage check does not fail the intervention")
}

// Review focus: AI failure -> deterministic fallback sheet, the workflow completes.
func TestAIFailure_PublishesDeterministicFallbackSheet(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.GenerateBriefing, mock.Anything, mock.Anything).
		Return(domain.Sheet{}, errors.New("ai-copilot: délai dépassé"))
	h.nominal()
	h.acknowledgeAfter(time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, domain.BriefingRules, res.BriefingSource)
	h.env.AssertNumberOfCalls(t, "GenerateBriefing", 1)

	require.Len(t, h.sheets, 1)
	published := h.sheets[0].Sheet
	assert.Equal(t, domain.BriefingRules, published.Source)
	assert.Contains(t, published.Summary, "SUSPECTED_CARDIAC_EVENT")
	assert.False(t, published.GeneratedAt.IsZero())
	assert.Equal(t, dispatchID, h.sheets[0].DispatchID)

	briefing := h.event(domain.StepAIBriefing, domain.StepStatusCompleted)
	assert.Equal(t, "RULES", briefing.Attributes["briefingSource"])
}

func TestAISuccess_PublishesLLMSheet(t *testing.T) {
	h := newHarness(t).nominal()
	h.acknowledgeAfter(time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.BriefingLLM, res.BriefingSource)
	require.Len(t, h.sheets, 1)
	assert.Equal(t, "Synthèse IA", h.sheets[0].Sheet.Summary)
}

func TestNoAcknowledgement_EscalatesThenStillWaitsForThePhysician(t *testing.T) {
	h := newHarness(t).nominal()
	h.acknowledgeAfter(10 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.True(t, res.Escalated)
	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)

	escalated := h.event(domain.StepEscalated, domain.StepStatusCompleted)
	assert.Equal(t, domain.StatusEscalated, escalated.Status)
	assert.Equal(t, domain.StepAwaitingAck, escalated.PreviousStep)

	trail := h.trail()
	assert.Less(t, indexOf(trail, "AWAITING_ACK:STARTED"), indexOf(trail, "ESCALATED:COMPLETED"))
	assert.Less(t, indexOf(trail, "ESCALATED:COMPLETED"), indexOf(trail, "AWAITING_ACK:COMPLETED"))
	require.Len(t, h.done, 1)
	assert.True(t, h.done[0].Escalated)
}

func TestAcknowledgedInTime_DoesNotEscalate(t *testing.T) {
	h := newHarness(t).nominal()
	h.acknowledgeAfter(119 * time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.False(t, res.Escalated)
	assert.NotContains(t, h.trail(), "ESCALATED:COMPLETED")
}

func TestFalseAlarmAfterDispatch_CancelsTheAmbulance(t *testing.T) {
	h := newHarness(t)
	var cancelled activities.CancelDispatchInput
	h.env.OnActivity(acts.CancelAmbulanceDispatch, mock.Anything, mock.Anything).
		Return(func(_ context.Context, in activities.CancelDispatchInput) error {
			cancelled = in
			return nil
		})
	h.nominal()
	h.falseAlarmAfter(20 * time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeFalseAlarm, res.Outcome)
	assert.Equal(t, []domain.Compensation{domain.CompensationAmbulanceCancelled}, res.Compensations)
	assert.Equal(t, dispatchID, cancelled.DispatchID)
	assert.Contains(t, cancelled.Reason, "Capteur déplacé")
	h.env.AssertNumberOfCalls(t, "CancelAmbulanceDispatch", 1)
	h.env.AssertNotCalled(t, "IssueCareSheet", mock.Anything, mock.Anything)

	trail := h.trail()
	assert.Equal(t, []string{
		"COMPENSATING:STARTED", "AMBULANCE_DISPATCH:COMPENSATED", "COMPENSATING:COMPLETED", "FALSE_ALARM:COMPLETED",
	}, trail[len(trail)-4:])
	assert.Equal(t, domain.StatusFalseAlarm, h.events[len(h.events)-1].Status)

	require.Len(t, h.done, 1)
	assert.Equal(t, domain.OutcomeFalseAlarm, h.done[0].Outcome)
	assert.Equal(t, []domain.Compensation{domain.CompensationAmbulanceCancelled}, h.done[0].Compensations)
}

func TestFalseAlarmAfterAppointment_ReleasesTheSlot(t *testing.T) {
	h := newHarness(t).nominal()
	h.falseAlarmAfter(20 * time.Second)

	res, err := h.run(mediumRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeFalseAlarm, res.Outcome)
	assert.Equal(t, []domain.Compensation{domain.CompensationAppointmentReleased}, res.Compensations)
	h.env.AssertNumberOfCalls(t, "CancelAppointment", 1)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
}

func TestFalseAlarmAfterEscalation_StillCompensates(t *testing.T) {
	h := newHarness(t).nominal()
	h.falseAlarmAfter(5 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeFalseAlarm, res.Outcome)
	assert.True(t, res.Escalated)
	h.env.AssertNumberOfCalls(t, "CancelAmbulanceDispatch", 1)
}

// Ruling R14 (patient safety): a technical failure of a NON-care step never undoes dispatched
// care. Compensations run only on an explicit clinical decision (falseAlarm).
func TestSheetPublicationFailure_NeverCancelsTheAmbulanceAndTheProcessGoesOn(t *testing.T) {
	h := newHarness(t).nominal()
	h.publishSheetErr = errors.New("dashboard indisponible")
	h.acknowledgeAfter(30 * time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, dispatchID, res.AmbulanceDispatchID)
	assert.Empty(t, res.Compensations)
	h.env.AssertNumberOfCalls(t, "PublishSheet", workflow.PublishSheetMaxAttempts)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
	h.env.AssertNumberOfCalls(t, "IssueCareSheet", 1)

	trail := h.trail()
	assert.Contains(t, trail, "SHEET_PUBLISHED:FAILED")
	assert.NotContains(t, trail, "COMPENSATING:STARTED")
	assert.NotContains(t, trail, "AMBULANCE_DISPATCH:COMPENSATED")
	assert.Less(t, indexOf(trail, "SHEET_PUBLISHED:FAILED"), indexOf(trail, "AWAITING_ACK:STARTED"))
	assert.Equal(t, "COMPLETED:COMPLETED", trail[len(trail)-1])

	degraded := h.event(domain.StepSheetPublished, domain.StepStatusFailed)
	assert.Equal(t, domain.StatusInProgress, degraded.Status, "degraded, not failed")
	assert.Equal(t, true, degraded.Attributes["degraded"])
	require.Len(t, h.done, 1)
	assert.Equal(t, domain.OutcomeCompleted, h.done[0].Outcome)
	assert.Empty(t, h.done[0].Compensations)
}

func TestSheetPublicationFailure_StillEscalatesWhenNobodyAcknowledges(t *testing.T) {
	h := newHarness(t).nominal()
	h.publishSheetErr = errors.New("dashboard indisponible")
	h.acknowledgeAfter(10 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.True(t, res.Escalated)
	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Contains(t, h.trail(), "ESCALATED:COMPLETED")
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
}

func TestSheetPublicationFailure_FalseAlarmStillCompensates(t *testing.T) {
	h := newHarness(t).nominal()
	h.publishSheetErr = errors.New("dashboard indisponible")
	h.falseAlarmAfter(time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeFalseAlarm, res.Outcome)
	assert.Equal(t, []domain.Compensation{domain.CompensationAmbulanceCancelled}, res.Compensations)
	h.env.AssertNumberOfCalls(t, "CancelAmbulanceDispatch", 1)
}

// An operator cancelling the workflow is not a clinical decision either: care stays dispatched.
func TestWorkflowCancellation_DoesNotCancelTheAmbulance(t *testing.T) {
	h := newHarness(t).nominal()
	h.env.RegisterDelayedCallback(h.env.CancelWorkflow, 30*time.Second)

	_, err := h.run(highRiskAlert())
	require.Error(t, err)

	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
	assert.NotContains(t, h.trail(), "COMPENSATING:STARTED")
	require.Len(t, h.done, 1)
	assert.Equal(t, domain.OutcomeFailed, h.done[0].Outcome)
	assert.Empty(t, h.done[0].Compensations)
}

func TestDispatchRefused_FailsWithoutCompensation(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(activities.DispatchResult{}, errors.New("409 aucune ambulance disponible"))
	h.nominal()

	_, err := h.run(highRiskAlert())
	require.Error(t, err)

	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
	assert.Contains(t, h.trail(), "AMBULANCE_DISPATCH:FAILED")
	assert.NotContains(t, h.trail(), "COMPENSATING:STARTED")
	require.Len(t, h.done, 1)
	assert.Equal(t, domain.OutcomeFailed, h.done[0].Outcome)
}

func TestPatientRecordUnavailable_ContinuesWithoutContext(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.GetPatientContext, mock.Anything, mock.Anything).
		Return(nil, errors.New("hub injoignable"))
	h.nominal()
	h.acknowledgeAfter(5 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Contains(t, h.trail(), "PATIENT_CONTEXT:FAILED")
	h.env.AssertNumberOfCalls(t, "DispatchAmbulance", 1)
}

func TestCareSheetFailure_ClosesToRegularize(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.IssueCareSheet, mock.Anything, mock.Anything).
		Return(activities.CareSheetResult{}, errors.New("CNAM injoignable"))
	h.nominal()
	h.acknowledgeAfter(time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome, "care was delivered: the intervention is closed, not undone")
	assert.Equal(t, domain.BillingToRegularize, res.BillingStatus)
	assert.Empty(t, res.CareSheetNumber)
	assert.Contains(t, h.trail(), "CARE_SHEET_ISSUED:FAILED")
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
}

func TestEventPublicationFailure_NeverBlocksTheEmergency(t *testing.T) {
	h := newHarness(t).nominal()
	h.eventsErr = errors.New("kafka indisponible")
	h.acknowledgeAfter(10 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)
	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	h.env.AssertNumberOfCalls(t, "DispatchAmbulance", 1)
}

func TestQueryCurrentStep(t *testing.T) {
	h := newHarness(t).nominal()
	var whileWaiting string
	h.env.RegisterDelayedCallback(func() {
		val, err := h.env.QueryWorkflow(workflow.QueryCurrentStep)
		require.NoError(t, err)
		require.NoError(t, val.Get(&whileWaiting))
	}, 10*time.Second)
	h.acknowledgeAfter(30 * time.Second)

	_, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, "AWAITING_ACK", whileWaiting)
	val, err := h.env.QueryWorkflow(workflow.QueryCurrentStep)
	require.NoError(t, err)
	var final string
	require.NoError(t, val.Get(&final))
	assert.Equal(t, "COMPLETED", final)
}

func TestEvents_SequenceIsStrictlyIncreasingAndStepsAreCanonical(t *testing.T) {
	h := newHarness(t).nominal()
	h.falseAlarmAfter(5 * time.Minute)

	_, err := h.run(highRiskAlert())
	require.NoError(t, err)

	canonical := map[domain.Step]bool{}
	for _, s := range domain.AllSteps() {
		canonical[s] = true
	}
	for i, e := range h.events {
		assert.Equal(t, i+1, e.Sequence)
		assert.True(t, canonical[e.Step], "step %q is not a BPMN element id", e.Step)
		assert.Equal(t, alertID, e.InterventionID)
		assert.Equal(t, patientID, e.PatientID)
		assert.False(t, e.OccurredAt.IsZero())
	}
}

func indexOf(items []string, want string) int {
	for i, item := range items {
		if item == want {
			return i
		}
	}
	return -1
}
