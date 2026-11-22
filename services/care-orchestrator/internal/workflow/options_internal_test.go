package workflow

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
)

// Ruling R16: the care steps are retried durably. The Temporal test environment caps unlimited
// retries at 10 attempts, so the policy itself is asserted here.
func TestCareStepOptions_RetryDurablyWithinFifteenMinutes(t *testing.T) {
	opts := portalOptions()

	assert.Equal(t, 15*time.Minute, opts.ScheduleToCloseTimeout)
	assert.Equal(t, 10*time.Second, opts.StartToCloseTimeout)
	require.NotNil(t, opts.RetryPolicy)
	assert.Zero(t, opts.RetryPolicy.MaximumAttempts, "0 = unlimited attempts within the window")
	assert.Equal(t, 30*time.Second, opts.RetryPolicy.MaximumInterval)
	assert.Equal(t, []string{activities.ErrTypePermanent}, opts.RetryPolicy.NonRetryableErrorTypes,
		"only a permanent refusal stops the retries")
}

func TestEventOptions_AreShortAndBounded(t *testing.T) {
	opts := eventOptions()
	assert.LessOrEqual(t, opts.StartToCloseTimeout, 5*time.Second)
	assert.EqualValues(t, 3, opts.RetryPolicy.MaximumAttempts)
}
