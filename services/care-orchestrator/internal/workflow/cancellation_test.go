package workflow_test

import (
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

// A cancellation that interrupts a step with a degraded mode must not be mistaken for a technical
// failure of that step: the process stops, as Canceled, instead of degrading and carrying on.

func TestCancellationDuringCoverageCheck_StopsAsCanceledWithoutDegrading(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.CheckCoverage, mock.Anything, mock.Anything).
		Return(activities.CoverageResult{}, errors.New("CNAM injoignable")).After(2 * time.Second)
	h.nominal()
	h.env.RegisterDelayedCallback(h.env.CancelWorkflow, 3*time.Second)

	_, err := h.run(highRiskAlert())

	require.Error(t, err)
	assert.True(t, temporal.IsCanceledError(err), "ends as Canceled, not Failed: %v", err)
	h.env.AssertNotCalled(t, "DispatchAmbulance", mock.Anything, mock.Anything)
	for _, e := range h.events {
		assert.NotContains(t, e.Attributes, "coverageStatus", "no UNKNOWN coverage is recorded for a cancelled check")
	}
	assert.NotContains(t, h.trail(), "ROUTING_DECISION:COMPLETED")
}

func TestCancellationDuringAIBriefing_DoesNotPublishAFallbackSheet(t *testing.T) {
	h := newHarness(t)
	h.env.OnActivity(acts.GenerateBriefing, mock.Anything, mock.Anything).
		Return(domain.Sheet{Summary: "Synthèse IA", Source: domain.BriefingLLM}, nil).After(8 * time.Second)
	h.nominal()
	h.env.RegisterDelayedCallback(h.env.CancelWorkflow, 2*time.Second)

	_, err := h.run(highRiskAlert())

	require.Error(t, err)
	assert.True(t, temporal.IsCanceledError(err), "ends as Canceled, not Failed: %v", err)
	assert.Empty(t, h.sheets)
	h.env.AssertNotCalled(t, "CancelAmbulanceDispatch", mock.Anything, mock.Anything)
	require.Len(t, h.done, 1, "the closure is still announced")
	assert.Equal(t, domain.OutcomeFailed, h.done[0].Outcome)
}

func TestCancellationWhileAwaitingAcknowledgement_EndsAsCanceled(t *testing.T) {
	h := newHarness(t).nominal()
	h.env.RegisterDelayedCallback(h.env.CancelWorkflow, 30*time.Second)

	_, err := h.run(highRiskAlert())

	require.Error(t, err)
	assert.True(t, temporal.IsCanceledError(err), "ends as Canceled, not Failed: %v", err)
}
