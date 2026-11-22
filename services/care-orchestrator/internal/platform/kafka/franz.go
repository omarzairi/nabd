package kafka

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
)

// FranzProducer is the franz-go implementation of Producer (idempotent producer, acks=all).
type FranzProducer struct {
	client *kgo.Client
}

var _ Producer = (*FranzProducer)(nil)

// NewProducer builds a producer. The client connects lazily: an unreachable broker never
// prevents the service from starting.
func NewProducer(brokers []string) (*FranzProducer, error) {
	client, err := kgo.NewClient(
		kgo.SeedBrokers(brokers...),
		kgo.ClientID("care-orchestrator"),
		kgo.RequiredAcks(kgo.AllISRAcks()),
		kgo.ProducerBatchMaxBytes(1<<20),
		kgo.RecordDeliveryTimeout(10*time.Second),
	)
	if err != nil {
		return nil, fmt.Errorf("kafka producer: %w", err)
	}
	return &FranzProducer{client: client}, nil
}

// Produce publishes the record and waits for the broker acknowledgement.
func (p *FranzProducer) Produce(ctx context.Context, record Record) error {
	out := &kgo.Record{Topic: record.Topic, Key: record.Key, Value: record.Value}
	for key, value := range record.Headers {
		out.Headers = append(out.Headers, kgo.RecordHeader{Key: key, Value: []byte(value)})
	}
	return p.client.ProduceSync(ctx, out).FirstErr()
}

// Ping checks the connectivity to the cluster.
func (p *FranzProducer) Ping(ctx context.Context) error { return p.client.Ping(ctx) }

// Close flushes and closes the producer.
func (p *FranzProducer) Close() { p.client.Close() }

// HandlerFunc processes one record. Returning an error means "neither processed nor parked":
// the record must be seen again.
type HandlerFunc func(ctx context.Context, record Record) error

// FranzConsumer is a consumer-group reader with manual commits (at-least-once delivery).
type FranzConsumer struct {
	client *kgo.Client
	logger *slog.Logger
}

// NewConsumer builds a consumer of the given topics in the given group. A new group starts from
// the earliest offset: an alert published while the orchestrator was down is still handled
// (replays are harmless — the workflow id makes the start idempotent).
func NewConsumer(brokers []string, group string, topics []string, logger *slog.Logger) (*FranzConsumer, error) {
	client, err := kgo.NewClient(
		kgo.SeedBrokers(brokers...),
		kgo.ClientID("care-orchestrator"),
		kgo.ConsumerGroup(group),
		kgo.ConsumeTopics(topics...),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()),
		kgo.DisableAutoCommit(),
		kgo.BlockRebalanceOnPoll(),
	)
	if err != nil {
		return nil, fmt.Errorf("kafka consumer: %w", err)
	}
	return &FranzConsumer{client: client, logger: logger}, nil
}

// Run polls and dispatches records until ctx is cancelled. Offsets are committed only after the
// handler is done with a record. When the handler fails (Kafka itself unavailable for the dead
// letter channel), the same record is retried in place with a capped backoff: nothing is skipped.
func (c *FranzConsumer) Run(ctx context.Context, handle HandlerFunc) error {
	for {
		fetches := c.client.PollFetches(ctx)
		if ctx.Err() != nil || fetches.IsClientClosed() {
			// Rebalances are blocked between a poll and AllowRebalance: release the block before
			// leaving, otherwise Close could not leave the group.
			c.client.AllowRebalance()
			return nil
		}
		fetches.EachError(func(topic string, partition int32, err error) {
			c.logger.WarnContext(ctx, "kafka fetch error", "topic", topic, "partition", partition, "error", err.Error())
		})

		var done []*kgo.Record
		aborted := false
		fetches.EachRecord(func(in *kgo.Record) {
			if aborted {
				return
			}
			if !c.dispatch(ctx, in, handle) {
				aborted = true
				return
			}
			done = append(done, in)
		})

		if len(done) > 0 {
			// Commit even while shutting down: these records are fully processed.
			commitCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			if err := c.client.CommitRecords(commitCtx, done...); err != nil {
				c.logger.WarnContext(ctx, "kafka offset commit failed, records may be redelivered", "error", err.Error())
			}
			cancel()
		}
		c.client.AllowRebalance()
		if aborted {
			return nil
		}
	}
}

// dispatch hands one record to the handler, retrying until it is done with. It returns false
// when the context was cancelled before the record could be handled.
func (c *FranzConsumer) dispatch(ctx context.Context, in *kgo.Record, handle HandlerFunc) bool {
	record := Record{Topic: in.Topic, Key: in.Key, Value: in.Value, Headers: make(map[string]string, len(in.Headers))}
	for _, header := range in.Headers {
		record.Headers[header.Key] = string(header.Value)
	}
	backoff := time.Second
	for {
		err := handle(ctx, record)
		if err == nil {
			return true
		}
		if ctx.Err() != nil || errors.Is(err, context.Canceled) {
			return false
		}
		c.logger.ErrorContext(ctx, "record could not be handled nor parked, retrying",
			"topic", in.Topic, "partition", in.Partition, "offset", in.Offset, "error", err.Error())
		select {
		case <-ctx.Done():
			return false
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 30*time.Second)
	}
}

// Close leaves the group and closes the consumer.
func (c *FranzConsumer) Close() { c.client.Close() }
