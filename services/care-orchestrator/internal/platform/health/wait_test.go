package health_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/platform/health"
)

// The Temporal worker can be started only once (the SDK memoizes Start): the service must WAIT
// for Temporal to be healthy and then start the worker a single time.
func TestWaitUntilHealthy_RecoversWhenTheDependencyComesUp(t *testing.T) {
	calls := 0
	check := func(context.Context) error {
		calls++
		if calls <= 3 {
			return errors.New("dial tcp temporal:7233: connection refused")
		}
		return nil
	}
	var delays []time.Duration

	err := health.WaitUntilHealthy(context.Background(), check, health.Backoff{Initial: time.Millisecond, Max: 4 * time.Millisecond},
		func(_ error, retryIn time.Duration) { delays = append(delays, retryIn) })

	require.NoError(t, err)
	assert.Equal(t, 4, calls, "fails three times, then succeeds")
	assert.Equal(t, []time.Duration{time.Millisecond, 2 * time.Millisecond, 4 * time.Millisecond}, delays, "exponential backoff, capped")
}

func TestWaitUntilHealthy_BackoffIsCapped(t *testing.T) {
	calls := 0
	var delays []time.Duration
	check := func(context.Context) error {
		calls++
		if calls <= 5 {
			return errors.New("down")
		}
		return nil
	}
	require.NoError(t, health.WaitUntilHealthy(context.Background(), check, health.Backoff{Initial: time.Millisecond, Max: 2 * time.Millisecond},
		func(_ error, retryIn time.Duration) { delays = append(delays, retryIn) }))
	assert.Equal(t, 2*time.Millisecond, delays[len(delays)-1])
}

func TestWaitUntilHealthy_StopsWhenTheContextIsCancelled(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()

	err := health.WaitUntilHealthy(ctx, func(context.Context) error { return errors.New("down") },
		health.Backoff{Initial: 5 * time.Millisecond, Max: 5 * time.Millisecond}, nil)

	assert.ErrorIs(t, err, context.DeadlineExceeded)
}

func TestWaitUntilHealthy_EachCheckIsBounded(t *testing.T) {
	calls := 0
	check := func(ctx context.Context) error {
		calls++
		if calls == 1 {
			<-ctx.Done() // a hanging dependency must not block the wait forever
			return ctx.Err()
		}
		return nil
	}
	started := time.Now()
	require.NoError(t, health.WaitUntilHealthy(context.Background(), check,
		health.Backoff{Initial: time.Millisecond, Max: time.Millisecond, CheckTimeout: 20 * time.Millisecond}, nil))
	assert.Less(t, time.Since(started), time.Second)
	assert.Equal(t, 2, calls)
}
