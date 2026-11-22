package kafka_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/twmb/franz-go/pkg/kfake"

	"github.com/nabd/platform/services/care-orchestrator/internal/platform/kafka"
)

// These tests run against kfake, the in-process fake Kafka cluster shipped with franz-go: the
// real client code (produce, consumer group, manual commits) is exercised without any container.

const topic = "nabd.telemetry.alerts.v1"

func newCluster(t *testing.T) []string {
	t.Helper()
	cluster, err := kfake.NewCluster(kfake.NumBrokers(1), kfake.SeedTopics(1, topic))
	require.NoError(t, err)
	t.Cleanup(cluster.Close)
	return cluster.ListenAddrs()
}

type collector struct {
	mu      sync.Mutex
	records []kafka.Record
	failFor int // number of leading calls that fail
	calls   int
}

func (c *collector) handle(_ context.Context, record kafka.Record) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls++
	if c.calls <= c.failFor {
		return errors.New("dead letter channel unavailable")
	}
	c.records = append(c.records, record)
	return nil
}

func (c *collector) snapshot() []kafka.Record {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]kafka.Record(nil), c.records...)
}

func consume(t *testing.T, brokers []string, group string, c *collector) (stop func()) {
	t.Helper()
	consumer, err := kafka.NewConsumer(brokers, group, []string{topic}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	require.NoError(t, err)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = consumer.Run(ctx, c.handle)
	}()
	return func() {
		cancel()
		<-done
		consumer.Close()
	}
}

func TestProduceThenConsume_RoundTripsKeyValueAndCloudEventsHeaders(t *testing.T) {
	brokers := newCluster(t)
	producer, err := kafka.NewProducer(brokers)
	require.NoError(t, err)
	defer producer.Close()

	sent := kafka.Record{
		Topic: topic, Key: []byte("patient-1"), Value: []byte(`{"alertId":"a"}`),
		Headers: map[string]string{"ce_id": "ce-1", "ce_type": "tn.nabd.telemetry.alert.raised.v1", "correlationid": "a"},
	}
	require.NoError(t, producer.Produce(context.Background(), sent))
	require.NoError(t, producer.Ping(context.Background()))

	c := &collector{}
	stop := consume(t, brokers, "care-orchestrator", c)
	defer stop()

	require.Eventually(t, func() bool { return len(c.snapshot()) == 1 }, 15*time.Second, 50*time.Millisecond)
	assert.Equal(t, sent, c.snapshot()[0])
}

func TestConsumer_CommittedRecordsAreNotRedeliveredAfterRestart(t *testing.T) {
	brokers := newCluster(t)
	producer, err := kafka.NewProducer(brokers)
	require.NoError(t, err)
	defer producer.Close()
	require.NoError(t, producer.Produce(context.Background(), kafka.Record{Topic: topic, Key: []byte("k"), Value: []byte("1")}))

	first := &collector{}
	stop := consume(t, brokers, "care-orchestrator", first)
	require.Eventually(t, func() bool { return len(first.snapshot()) == 1 }, 15*time.Second, 50*time.Millisecond)
	stop()

	require.NoError(t, producer.Produce(context.Background(), kafka.Record{Topic: topic, Key: []byte("k"), Value: []byte("2")}))
	second := &collector{}
	stop = consume(t, brokers, "care-orchestrator", second)
	defer stop()

	require.Eventually(t, func() bool { return len(second.snapshot()) == 1 }, 15*time.Second, 50*time.Millisecond)
	assert.Equal(t, "2", string(second.snapshot()[0].Value), "the offset of record 1 was committed")
}

func TestConsumer_FailedRecordIsRetriedInPlaceAndNeverSkipped(t *testing.T) {
	brokers := newCluster(t)
	producer, err := kafka.NewProducer(brokers)
	require.NoError(t, err)
	defer producer.Close()
	require.NoError(t, producer.Produce(context.Background(), kafka.Record{Topic: topic, Key: []byte("k"), Value: []byte("1")}))

	c := &collector{failFor: 1}
	stop := consume(t, brokers, "care-orchestrator", c)
	defer stop()

	require.Eventually(t, func() bool { return len(c.snapshot()) == 1 }, 20*time.Second, 50*time.Millisecond)
	assert.Equal(t, "1", string(c.snapshot()[0].Value))
}
