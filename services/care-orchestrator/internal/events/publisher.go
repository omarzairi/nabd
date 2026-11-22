// Package events publishes the orchestrator's domain events on `nabd.care.interventions.v1`
// (contracts/asyncapi/nabd-events.v1.yaml): CloudEvents 1.0 in BINARY mode — attributes in the
// `ce_*` Kafka headers, payload alone in the value — keyed by patientId.
package events

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"time"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/kafka"
)

const (
	// Topic receives `intervention.step.changed` and `intervention.completed`.
	Topic = "nabd.care.interventions.v1"
	// Source is the CloudEvents source of the orchestrator.
	Source = "/nabd/care-orchestrator"
	// TypeStepChanged is the CloudEvents type of a step change.
	TypeStepChanged = "tn.nabd.care.intervention.step.changed.v1"
	// TypeCompleted is the CloudEvents type of the end of an intervention.
	TypeCompleted = "tn.nabd.care.intervention.completed.v1"
)

var careSheetNumber = regexp.MustCompile(`^BS-[0-9]{4}-[0-9]{6}$`)

// Publisher implements activities.EventPublisher on top of a Kafka producer.
type Publisher struct {
	producer kafka.Producer
}

var _ activities.EventPublisher = (*Publisher)(nil)

// NewPublisher builds the publisher.
func NewPublisher(producer kafka.Producer) *Publisher {
	return &Publisher{producer: producer}
}

// PublishStepChanged publishes `intervention.step.changed`; `step` is the BPMN element id.
func (p *Publisher) PublishStepChanged(ctx context.Context, event domain.StepChanged) error {
	event.Attributes = scalarsOnly(event.Attributes)
	id := domain.EventID(event.InterventionID, "step.changed", event.Sequence)
	return p.publish(ctx, TypeStepChanged, id, event.PatientID, event.AlertID, event.OccurredAt, event)
}

// PublishCompleted publishes `intervention.completed`.
func (p *Publisher) PublishCompleted(ctx context.Context, event domain.Completed) error {
	if event.Compensations == nil {
		event.Compensations = []domain.Compensation{}
	}
	if !careSheetNumber.MatchString(event.CareSheetNumber) {
		// A sheet to regularise manually has no certified number: the property is omitted.
		event.CareSheetNumber = ""
	}
	id := domain.EventID(event.InterventionID, "completed", event.Sequence)
	return p.publish(ctx, TypeCompleted, id, event.PatientID, event.AlertID, event.CompletedAt, event)
}

func (p *Publisher) publish(ctx context.Context, ceType, id, patientID, alertID string, at time.Time, payload any) error {
	value, err := json.Marshal(payload)
	if err != nil {
		return activities.Permanent(fmt.Errorf("encode %s: %w", ceType, err))
	}
	headers := map[string]string{
		"ce_specversion": "1.0",
		"ce_id":          id,
		"ce_source":      Source,
		"ce_type":        ceType,
		"ce_time":        at.UTC().Format(time.RFC3339),
		"ce_subject":     patientID,
		"content-type":   "application/json",
		// Every event of an alert chain carries the alert id as correlation id.
		"correlationid": alertID,
	}
	kafka.InjectTrace(ctx, headers)

	record := kafka.Record{Topic: Topic, Key: []byte(patientID), Value: value, Headers: headers}
	if err := p.producer.Produce(ctx, record); err != nil {
		return fmt.Errorf("publish %s: %w", ceType, err)
	}
	return nil
}

// scalarsOnly keeps the attribute values the schema allows (string, number, boolean).
func scalarsOnly(attrs map[string]any) map[string]any {
	if len(attrs) == 0 {
		return nil
	}
	out := make(map[string]any, len(attrs))
	for key, value := range attrs {
		switch value.(type) {
		case string, bool, int, int32, int64, float32, float64:
			out[key] = value
		}
	}
	return out
}
