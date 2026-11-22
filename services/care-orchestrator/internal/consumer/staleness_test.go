package consumer_test

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/consumer"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

// A new consumer group reads the topic from the earliest offset, and Temporal forgets closed
// workflows after the namespace retention: an OLD alert replayed after that would look new and
// send an ambulance for an emergency of last week. Alerts older than MaxAlertAge are ignored.
func handlerAt(now time.Time, maxAge time.Duration, gateway *fakeGateway, dlq *fakeDLQ) *consumer.Handler {
	return consumer.NewHandler(consumer.Config{
		StartRule:   domain.StartRule{Risks: []domain.RiskLevel{domain.RiskMedium, domain.RiskHigh}},
		MaxAlertAge: maxAge,
		Now:         func() time.Time { return now },
		Backoff:     time.Millisecond,
	}, gateway, dlq, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func TestStaleAlert_IsIgnoredInsteadOfStartingAnEmergency(t *testing.T) {
	raisedAt := time.Date(2026, 11, 17, 10, 20, 30, 0, time.UTC) // raisedAt of alertWith(...)
	cases := []struct {
		name   string
		now    time.Time
		maxAge time.Duration
		start  bool
	}{
		{"fresh alert", raisedAt.Add(2 * time.Second), 24 * time.Hour, true},
		{"just under the limit", raisedAt.Add(24*time.Hour - time.Second), 24 * time.Hour, true},
		{"older than the limit", raisedAt.Add(24*time.Hour + time.Second), 24 * time.Hour, false},
		{"replayed a week later", raisedAt.Add(7 * 24 * time.Hour), 24 * time.Hour, false},
		{"default limit is 24 h", raisedAt.Add(25 * time.Hour), 0, false},
		{"custom limit", raisedAt.Add(25 * time.Hour), 48 * time.Hour, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gateway, dlq := newFakeGateway(), &fakeDLQ{}
			handler := handlerAt(tc.now, tc.maxAge, gateway, dlq)

			require.NoError(t, handler.Handle(context.Background(), alertWith("ce-1", alertID, domain.AlertTachycardia, domain.RiskHigh)))

			assert.Equal(t, tc.start, len(gateway.running) == 1)
			assert.Empty(t, dlq.records, "a stale alert is not a poison message: it is consumed without effect")
		})
	}
}
