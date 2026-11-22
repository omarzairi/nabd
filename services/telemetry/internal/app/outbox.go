package app

import (
	"context"
	"log/slog"
	"time"
)

// OutboxRelay is the Polling Publisher of the Transactional Outbox [MS-OUTBOX]: it publishes the events stored
// with the alerts and marks them published. Delivery is at least once; consumers are idempotent on ce_id.
type OutboxRelay struct {
	store    Store
	pub      Publisher
	log      *slog.Logger
	interval time.Duration
	batch    int
	wake     chan struct{}
}

// NewOutboxRelay returns a relay polling every interval (and immediately when notified).
func NewOutboxRelay(store Store, pub Publisher, log *slog.Logger, interval time.Duration) *OutboxRelay {
	return &OutboxRelay{store: store, pub: pub, log: log, interval: interval, batch: 100, wake: make(chan struct{}, 1)}
}

// Notify wakes the relay up (a new event was stored); it never blocks.
func (r *OutboxRelay) Notify() {
	select {
	case r.wake <- struct{}{}:
	default:
	}
}

// Run publishes pending events until ctx is cancelled, backing off exponentially while the broker is unavailable.
func (r *OutboxRelay) Run(ctx context.Context) {
	delay := r.interval
	for {
		if err := r.Drain(ctx); err != nil {
			if ctx.Err() != nil {
				return
			}
			r.log.WarnContext(ctx, "outbox relay: publication failed, retrying", "error", err.Error(), "retry_in", delay.String())
			delay = min(delay*2, 10*time.Second)
		} else {
			delay = r.interval
		}
		select {
		case <-ctx.Done():
			return
		case <-r.wake:
		case <-time.After(delay):
		}
	}
}

// Drain publishes pending events until none is left or an error occurs.
func (r *OutboxRelay) Drain(ctx context.Context) error {
	for {
		events, err := r.store.PendingEvents(ctx, r.batch)
		if err != nil || len(events) == 0 {
			return err
		}
		if err := r.pub.Publish(ctx, events); err != nil {
			return err
		}
		ids := make([]string, len(events))
		for i, e := range events {
			ids[i] = e.ID
		}
		if err := r.store.MarkEventsPublished(ctx, ids); err != nil {
			return err
		}
		if len(events) < r.batch {
			return nil
		}
	}
}
