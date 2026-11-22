package workflow_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// Ruling R17: step events go through an ordered in-workflow outbox that the care path never
// awaits. A slow or failing event bus must not delay the ambulance.
func TestSlowFailingEventBus_DoesNotDelayTheDispatch(t *testing.T) {
	h := newHarness(t)
	h.eventsErr = errors.New("kafka indisponible")
	h.stepCall.After(5 * time.Second) // every publication attempt takes 5 s, then fails
	var dispatchedAt time.Time
	h.env.OnActivity(acts.DispatchAmbulance, mock.Anything, mock.Anything).
		Return(func(context.Context, activities.DispatchInput) (activities.DispatchResult, error) {
			dispatchedAt = h.env.Now()
			return activities.DispatchResult{DispatchID: dispatchID}, nil
		})
	h.nominal()
	h.acknowledgeAfter(time.Minute)
	startedAt := h.env.Now()

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	require.False(t, dispatchedAt.IsZero())
	assert.Less(t, dispatchedAt.Sub(startedAt), time.Second,
		"the dispatch must not wait for event publications (was ~28 s per event)")
}

func TestOutbox_PreservesEventOrderWhenPublicationsAreSlow(t *testing.T) {
	h := newHarness(t).nominal()
	h.stepCall.After(time.Second)
	h.acknowledgeAfter(10 * time.Second)

	_, err := h.run(highRiskAlert())
	require.NoError(t, err)

	require.NotEmpty(t, h.events)
	for i, e := range h.events {
		assert.Equal(t, i+1, e.Sequence, "events are published one at a time, in emission order")
	}
	assert.Equal(t, "COMPLETED:COMPLETED", h.trail()[len(h.events)-1], "the outbox is drained before completion")
	require.Len(t, h.done, 1)
}

func TestOutbox_DrainIsBoundedWhenTheEventBusIsDown(t *testing.T) {
	h := newHarness(t).nominal()
	h.eventsErr = errors.New("kafka indisponible")
	h.stepCall.After(5 * time.Second)
	h.acknowledgeAfter(time.Second)
	startedAt := h.env.Now()

	res, err := h.run(highRiskAlert())
	require.NoError(t, err)

	assert.Equal(t, domain.OutcomeCompleted, res.Outcome)
	assert.Less(t, h.env.Now().Sub(startedAt), 2*time.Minute, "completion waits for the outbox for a bounded time only")
}
