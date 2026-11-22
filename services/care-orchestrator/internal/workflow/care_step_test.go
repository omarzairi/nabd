package workflow_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
	"go.temporal.io/sdk/temporal"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// Ruling R16: organising care is retried durably — a transient portal outage must not abandon
// the emergency after a handful of attempts.
func TestDispatch_TransientOutageIsRetriedDurablyUntilItSucceeds(t *testing.T) {
	h := newHarness(t)
	calls := 0
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(func(context.Context, activities.DispatchInput) (activities.DispatchResult, error) {
			calls++
			if calls <= 8 { // beyond the former 5 attempts (the test environment caps unlimited retries at 10)
				return activities.DispatchResult{}, errors.New("portal 503")
			}
			return activities.DispatchResult{DispatchID: dispatchID, AmbulanceID: "AMB-01", ETAMinutes: 8}, nil
		})
	h.nominal()
	h.acknowledgeAfter(20 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, 9, calls)
	assert.Equal(t, dispatchID, res.AmbulanceDispatchID)
	assert.False(t, res.CareNotOrganised)
	assert.Contains(t, h.trail(), "AMBULANCE_DISPATCH:COMPLETED")
}

func assertManualActionFlagged(t *testing.T, h *harness, step domain.Step) {
	t.Helper()
	failed := h.event(step, domain.StepStatusFailed)
	assert.Equal(t, true, failed.Attributes["manualActionRequired"])
	assert.Contains(t, failed.Detail, "action manuelle requise")
	assert.Equal(t, domain.StatusInProgress, failed.Status, "the emergency is not abandoned")

	require.Len(t, h.sheets, 1, "the physician is still informed through the sheet")
	published := h.sheets[0]
	assert.Empty(t, published.DispatchID)
	assert.Empty(t, published.AppointmentID)
	assert.Contains(t, published.Sheet.Summary, "PRISE EN CHARGE NON ORGANISÉE")
	require.NotEmpty(t, published.Sheet.Recommendations)
	assert.Contains(t, published.Sheet.Recommendations[0], "action manuelle requise")

	trail := h.trail()
	assert.Less(t, indexOf(trail, string(step)+":FAILED"), indexOf(trail, "AI_BRIEFING:STARTED"))
	assert.Contains(t, trail, "SHEET_PUBLISHED:COMPLETED")
	assert.Contains(t, trail, "AWAITING_ACK:STARTED")
	assert.Contains(t, trail, "CARE_SHEET_ISSUED:SKIPPED", "nothing was delivered by the platform: nothing is billed")
	assert.NotContains(t, trail, "COMPENSATING:STARTED")
	h.env.AssertNotCalled(t, "IssueCareSheet", mock.Anything, mock.Anything)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
}

// The Temporal test environment caps an unlimited retry policy at 10 attempts, so the 15-minute
// window itself is asserted on the activity options (options_internal_test.go); this test proves
// what happens once the retries are exhausted.
func TestDispatch_RetriesExhausted_ContinuesWithManualActionFlagAndEscalates(t *testing.T) {
	h := newHarness(t)
	calls := 0
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(func(context.Context, activities.DispatchInput) (activities.DispatchResult, error) {
			calls++
			return activities.DispatchResult{}, errors.New("portal 503")
		})
	h.nominal()
	h.acknowledgeAfter(40 * time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Greater(t, calls, 5, "retried well beyond the former 5 attempts")
	assert.True(t, res.CareNotOrganised)
	assert.True(t, res.Escalated, "the escalation timer still runs")
	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Equal(t, "dr.belhadj", res.AcknowledgedBy)
	assertManualActionFlagged(t, h, domain.StepAmbulanceDispatch)
}

func TestDispatch_PermanentRefusal_IsNotRetriedAndContinuesWithManualActionFlag(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(activities.DispatchResult{}, temporal.NewNonRetryableApplicationError("portal 422", activities.ErrTypePermanent, nil))
	h.nominal()
	h.acknowledgeAfter(time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	h.env.AssertNumberOfCalls(t, "DispatchAmbulance", 1)
	assert.True(t, res.CareNotOrganised)
	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assertManualActionFlagged(t, h, domain.StepAmbulanceDispatch)
}

func TestAppointment_PermanentRefusal_ContinuesWithManualActionFlag(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.BookEmergencyAppointment, mock.Anything, mock.Anything).
		Return(activities.AppointmentResult{}, temporal.NewNonRetryableApplicationError("portal 404", activities.ErrTypePermanent, nil))
	h.nominal()
	h.acknowledgeAfter(time.Minute)

	res, err := h.run(mediumRiskAlert())
	require.NoError(t, err)

	assert.True(t, res.CareNotOrganised)
	assertManualActionFlagged(t, h, domain.StepEmergencyAppointment)
}

func TestCareNotOrganised_FalseAlarmHasNothingToCompensate(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(activities.DispatchResult{}, temporal.NewNonRetryableApplicationError("portal 422", activities.ErrTypePermanent, nil))
	h.nominal()
	h.falseAlarmAfter(time.Minute)

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeFalseAlarm, res.Outcome)
	assert.Empty(t, res.Compensations)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
}
