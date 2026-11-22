package kafka

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
	"google.golang.org/protobuf/proto"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/protomap"
)

// Producer implements app.Publisher with franz-go: idempotent producer, acks from all in-sync replicas,
// CloudEvents 1.0 binary mode (attributes in ce_* headers, payload alone in the record value).
type Producer struct {
	client  *kgo.Client
	log     *slog.Logger
	timeout time.Duration
}

// NewProducer creates the client. It does not connect eagerly: a missing broker never prevents start-up; the
// outbox keeps alert events until the broker is back.
func NewProducer(brokers []string, log *slog.Logger) (*Producer, error) {
	client, err := kgo.NewClient(
		kgo.SeedBrokers(brokers...),
		kgo.ClientID("telemetry"),
		kgo.RequiredAcks(kgo.AllISRAcks()),
		kgo.ProducerLinger(5*time.Millisecond),
		kgo.ProduceRequestTimeout(5*time.Second),
		kgo.RecordDeliveryTimeout(15*time.Second),
		kgo.MaxBufferedRecords(10_000), // bounded memory (128 MiB container) when the broker is down
	)
	if err != nil {
		return nil, fmt.Errorf("kafka client: %w", err)
	}
	return &Producer{client: client, log: log, timeout: 10 * time.Second}, nil
}

// Headers returns the CloudEvents binary-mode headers of an event (AsyncAPI trait CloudEventsBinary).
func Headers(e app.OutboxEvent) []kgo.RecordHeader {
	h := []kgo.RecordHeader{
		{Key: "ce_specversion", Value: []byte("1.0")},
		{Key: "ce_id", Value: []byte(e.ID)},
		{Key: "ce_source", Value: []byte(e.Source)},
		{Key: "ce_type", Value: []byte(e.Type)},
		{Key: "ce_time", Value: []byte(Timestamp(e.Time))},
		{Key: "content-type", Value: []byte(e.ContentType)},
		{Key: "traceparent", Value: []byte(e.TraceParent)},
		{Key: "correlationid", Value: []byte(e.CorrelationID)},
	}
	if e.Subject != "" {
		h = append(h, kgo.RecordHeader{Key: "ce_subject", Value: []byte(e.Subject)})
	}
	return h
}

// Record builds the Kafka record of an event (key = patientId: per-patient ordering).
func Record(e app.OutboxEvent) *kgo.Record {
	return &kgo.Record{Topic: e.Topic, Key: []byte(e.Key), Value: e.Payload, Headers: Headers(e)}
}

// Publish implements app.Publisher: it returns once every record is acknowledged by the broker.
func (p *Producer) Publish(ctx context.Context, events []app.OutboxEvent) error {
	ctx, cancel := context.WithTimeout(ctx, p.timeout)
	defer cancel()
	records := make([]*kgo.Record, len(events))
	for i, e := range events {
		records[i] = Record(e)
	}
	return p.client.ProduceSync(ctx, records...).FirstErr()
}

// VitalsBatchEvent wraps a batch into an event: ce_id = batch_id = correlationid (root event).
func VitalsBatchEvent(ctx context.Context, b app.VitalsBatch) (app.OutboxEvent, error) {
	payload, err := proto.Marshal(protomap.VitalsBatchToProto(b))
	if err != nil {
		return app.OutboxEvent{}, fmt.Errorf("encode vitals batch: %w", err)
	}
	return app.OutboxEvent{
		ID: b.BatchID, Topic: TopicVitals, Key: b.PatientID, Type: TypeVitalsBatch, Source: Source, Subject: b.PatientID,
		Time: b.WindowEnd, ContentType: ContentTypeProtobuf, CorrelationID: b.BatchID, TraceParent: TraceParent(ctx),
		Payload: payload,
	}, nil
}

// PublishVitalsBatch implements app.Publisher (asynchronous, loss-tolerant).
func (p *Producer) PublishVitalsBatch(ctx context.Context, b app.VitalsBatch) {
	ev, err := VitalsBatchEvent(ctx, b)
	if err != nil {
		p.log.ErrorContext(ctx, "vitals batch not published", "error", err.Error())
		return
	}
	p.client.Produce(context.WithoutCancel(ctx), Record(ev), func(_ *kgo.Record, err error) {
		if err != nil {
			p.log.WarnContext(ctx, "vitals batch not delivered (non-decisional stream)", "error", err.Error(), "correlation_id", ev.CorrelationID)
		}
	})
}

// Ping implements app.Publisher.
func (p *Producer) Ping(ctx context.Context) error { return p.client.Ping(ctx) }

// Close flushes buffered records (bounded by ctx) and closes the client.
func (p *Producer) Close(ctx context.Context) {
	if err := p.client.Flush(ctx); err != nil {
		p.log.WarnContext(ctx, "kafka flush incomplete at shutdown", "error", err.Error())
	}
	p.client.Close()
}
