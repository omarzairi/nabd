package health

import (
	"context"
	"time"
)

// Backoff tunes WaitUntilHealthy.
type Backoff struct {
	// Initial is the first delay between two checks; it doubles up to Max.
	Initial time.Duration
	Max     time.Duration
	// CheckTimeout bounds one check (default 5 s).
	CheckTimeout time.Duration
}

// WaitUntilHealthy blocks until check succeeds, retrying with a capped exponential backoff, or
// until ctx is done (it then returns the context error). onRetry, when set, is told about each
// failure and the delay before the next check.
//
// It exists because a Temporal worker can be started only ONCE: the SDK memoizes Start(), so a
// failed start can never be retried on the same worker. The service therefore waits for Temporal
// here and then starts the worker a single time.
func WaitUntilHealthy(ctx context.Context, check Check, backoff Backoff, onRetry func(err error, retryIn time.Duration)) error {
	delay := backoff.Initial
	if delay <= 0 {
		delay = time.Second
	}
	limit := backoff.Max
	if limit < delay {
		limit = delay
	}
	checkTimeout := backoff.CheckTimeout
	if checkTimeout <= 0 {
		checkTimeout = 5 * time.Second
	}
	for {
		checkCtx, cancel := context.WithTimeout(ctx, checkTimeout)
		err := check(checkCtx)
		cancel()
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if onRetry != nil {
			onRetry(err, delay)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
		delay = min(delay*2, limit)
	}
}
