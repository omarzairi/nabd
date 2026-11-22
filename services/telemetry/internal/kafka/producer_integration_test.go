//go:build integration

// Integration test against a real Kafka broker (container phase): KAFKA_BOOTSTRAP (default localhost:9094, the
// host listener of deploy/compose) with the topics created by platform/kafka/create-topics.sh.
package kafka_test

import (
	"context"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/kafka"
)

func TestPublishAlertRaisedToTheBroker(t *testing.T) {
	bootstrap := os.Getenv("KAFKA_BOOTSTRAP")
	if bootstrap == "" {
		bootstrap = "localhost:9094"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	producer, err := kafka.NewProducer([]string{bootstrap}, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer producer.Close(ctx)

	ev, err := kafka.Events{NewID: newID}.AlertRaised(ctx, infarctus())
	if err != nil {
		t.Fatal(err)
	}
	consumer, err := kgo.NewClient(kgo.SeedBrokers(bootstrap), kgo.ConsumeTopics(kafka.TopicAlerts),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtEnd()))
	if err != nil {
		t.Fatal(err)
	}
	defer consumer.Close()
	consumer.PollRecords(ctx, 1) // join before producing so that AtEnd() precedes our record
	if err := producer.Publish(ctx, []app.OutboxEvent{ev}); err != nil {
		t.Fatal(err)
	}
	for ctx.Err() == nil {
		fetches := consumer.PollFetches(ctx)
		for _, r := range fetches.Records() {
			for _, h := range r.Headers {
				if h.Key == "ce_id" && string(h.Value) == ev.ID {
					return
				}
			}
		}
	}
	t.Fatal("published alert.raised not consumed back")
}
