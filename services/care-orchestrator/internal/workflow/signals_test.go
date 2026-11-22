package workflow_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

// slowDispatch makes the dispatch last 30 s, so that a signal sent at 5 s arrives BEFORE the
// process reaches AWAITING_ACK.
func slowDispatch(h *harness) {
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(activities.DispatchResult{DispatchID: dispatchID, AmbulanceID: "AMB-01", ETAMinutes: 8}, nil).
		After(30 * time.Second)
}

func TestAcknowledgeReceivedBeforeAwaitingAck_IsBufferedAndHonoured(t *testing.T) {
	h := newHarness(t)
	slowDispatch(h)
	h.nominal()
	h.acknowledgeAfter(5 * time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, "dr.belhadj", res.AcknowledgedBy)
	assert.False(t, res.Escalated)
	trail := h.trail()
	assert.Less(t, indexOf(trail, "SHEET_PUBLISHED:COMPLETED"), indexOf(trail, "AWAITING_ACK:COMPLETED"),
		"the early acknowledgement is consumed only once the process reaches the human task")
}

func TestFalseAlarmReceivedBeforeAwaitingAck_IsBufferedAndCompensates(t *testing.T) {
	h := newHarness(t)
	slowDispatch(h)
	h.nominal()
	h.falseAlarmAfter(5 * time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeFalseAlarm, res.Outcome)
	assert.Equal(t, []domain.Compensation{domain.CompensationAmbulanceCancelled}, res.Compensations,
		"the dispatch that completed after the signal is cancelled")
	h.env.AssertNumberOfCalls(t, "CancelAmbulanceDispatch", 1)
	h.env.AssertNotCalled(t, "IssueCareSheet", mock.Anything, mock.Anything)
}

// The escalation is a NON-interrupting boundary event: the token stays on the human task. The
// `currentStep` query therefore keeps answering AWAITING_ACK; the escalation is visible through
// the ESCALATED step event and the intervention status.
func TestQueryCurrentStep_StaysOnAwaitingAckAfterEscalation(t *testing.T) {
	h := newHarness(t).nominal()
	var afterEscalation string
	h.env.RegisterDelayedCallback(func() {
		val, err := h.env.QueryWorkflow(workflow.QueryCurrentStep)
		require.NoError(t, err)
		require.NoError(t, val.Get(&afterEscalation))
	}, 5*time.Minute)
	h.acknowledgeAfter(10 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.True(t, res.Escalated)
	assert.Equal(t, "AWAITING_ACK", afterEscalation)
	escalated := h.event(domain.StepEscalated, domain.StepStatusCompleted)
	assert.Equal(t, domain.StatusEscalated, escalated.Status)
	assert.Equal(t, domain.StepAwaitingAck, escalated.PreviousStep)
	acked := h.event(domain.StepAwaitingAck, domain.StepStatusCompleted)
	assert.Equal(t, domain.StepSheetPublished, acked.PreviousStep, "the active step never left AWAITING_ACK")
}

func TestFalseAlarmAfterAcknowledgement_IsIgnoredAndCareIsKept(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.IssueCareSheet, mock.Anything, mock.Anything).
		Return(activities.CareSheetResult{Number: "BS-2026-000102", BillingStatus: domain.BillingAccepted}, nil).
		After(20 * time.Second)
	h.nominal()
	h.acknowledgeAfter(30 * time.Second)
	h.falseAlarmAfter(35 * time.Second) // arrives while the care sheet is being issued

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome, "the decision was already taken: the late signal is logged, not applied")
	assert.Empty(t, res.Compensations)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
}

// The billing status is the workflow's own decision (ruling R11), not an echo of the hub answer.
func TestCoverageClosed_WorkflowTellsTheHubTheSheetIsToRegularize(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.CheckCoverage, mock.Anything, mock.Anything).
		Return(activities.CoverageResult{Status: domain.CoverageClosed}, nil)
	var got activities.CareSheetInput
	h.env.OnActivity(acts.IssueCareSheet, mock.Anything, mock.Anything).
		Return(func(_ context.Context, in activities.CareSheetInput) (activities.CareSheetResult, error) {
			got = in
			return activities.CareSheetResult{Number: "BS-2026-000103", BillingStatus: in.ExpectedBilling}, nil
		})
	h.nominal()
	h.acknowledgeAfter(time.Second)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.CoverageClosed, got.Coverage)
	assert.Equal(t, domain.BillingToRegularize, got.ExpectedBilling)
	assert.Equal(t, domain.RoutingAmbulance, got.Routing)
	assert.Equal(t, alertID, got.InterventionID)
	assert.Equal(t, domain.BillingToRegularize, res.BillingStatus)
}
