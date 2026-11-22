// Package kafka is the messaging adapter: CloudEvents 1.0 binary-mode mapping of the telemetry events
// (contracts/asyncapi/nabd-events.v1.yaml) and a franz-go publisher.
package kafka

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"time"

	"go.opentelemetry.io/otel/trace"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// Topics, source and CloudEvents types (design spec §6.6, AsyncAPI).
const (
	TopicAlerts           = "nabd.telemetry.alerts.v1"
	TopicVitals           = "nabd.telemetry.vitals.v1"
	Source                = "/nabd/telemetry"
	TypeAlertRaised       = "tn.nabd.telemetry.alert.raised.v1"
	TypeAlertAcknowledged = "tn.nabd.telemetry.alert.acknowledged.v1"
	TypeVitalsBatch       = "tn.nabd.telemetry.vitals.batch.v1"
	ContentTypeJSON       = "application/json"
	ContentTypeProtobuf   = "application/protobuf"
)

// Events implements app.EventFactory: it maps domain alerts to the JSON payloads of
// contracts/jsonschema/telemetry.alert.*.v1.schema.json wrapped in outbox events.
type Events struct {
	NewID app.IDGenerator
}

// AlertRaisedPayload is the JSON payload of tn.nabd.telemetry.alert.raised.v1.
type AlertRaisedPayload struct {
	AlertID   string         `json:"alertId"`
	PatientID string         `json:"patientId"`
	DeviceID  string         `json:"deviceId"`
	Type      string         `json:"type"`
	Risk      string         `json:"risk"`
	Message   string         `json:"message"`
	News2     *News2JSON     `json:"news2,omitempty"`
	Evidence  []VitalReading `json:"evidence"`
	Fall      *FallJSON      `json:"fall,omitempty"`
	RaisedAt  string         `json:"raisedAt"`
}

// AlertAcknowledgedPayload is the JSON payload of tn.nabd.telemetry.alert.acknowledged.v1.
type AlertAcknowledgedPayload struct {
	AlertID        string `json:"alertId"`
	PatientID      string `json:"patientId"`
	AcknowledgedBy string `json:"acknowledgedBy"`
	Note           string `json:"note,omitempty"`
	AcknowledgedAt string `json:"acknowledgedAt"`
}

// News2JSON is common.schema.json#/definitions/News2Score.
type News2JSON struct {
	Total        int             `json:"total"`
	Risk         string          `json:"risk"`
	Spo2Scale    string          `json:"spo2Scale"`
	Components   []ComponentJSON `json:"components"`
	RedParameter string          `json:"redParameter,omitempty"`
	Complete     bool            `json:"complete"`
}

// ComponentJSON is one NEWS2 component.
type ComponentJSON struct {
	Parameter string  `json:"parameter"`
	Value     float64 `json:"value"`
	Points    int     `json:"points"`
}

// VitalReading is common.schema.json#/definitions/VitalReading.
type VitalReading struct {
	Type        string  `json:"type"`
	LoincCode   string  `json:"loincCode"`
	Value       float64 `json:"value"`
	Unit        string  `json:"unit"`
	EffectiveAt string  `json:"effectiveAt"`
}

// FallJSON details a FALL alert.
type FallJSON struct {
	ImpactG           float64 `json:"impactG"`
	ImmobilitySeconds uint32  `json:"immobilitySeconds"`
}

// Timestamp formats an instant as ISO 8601 UTC (JSON Schema format date-time).
func Timestamp(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

// News2ToJSON maps a score; partial scores have no risk band and are omitted (the schema requires a band).
func News2ToJSON(s *domain.News2Score) *News2JSON {
	if s == nil || !s.Complete {
		return nil
	}
	out := &News2JSON{Total: s.Total, Risk: s.Risk.String(), Spo2Scale: s.Scale.String(), Complete: true,
		Components: make([]ComponentJSON, 0, len(s.Components))}
	for _, c := range s.Components {
		out.Components = append(out.Components, ComponentJSON{Parameter: c.Parameter.String(), Value: c.Value, Points: c.Points})
	}
	if s.RedParameter != domain.ParamUnspecified {
		out.RedParameter = s.RedParameter.String()
	}
	return out
}

// AlertRaisedJSON maps an alert to its event payload.
func AlertRaisedJSON(a domain.Alert) AlertRaisedPayload {
	p := AlertRaisedPayload{
		AlertID: a.ID, PatientID: a.PatientID, DeviceID: a.DeviceID, Type: a.Type.String(), Risk: a.Risk.String(),
		Message: a.Message, News2: News2ToJSON(a.News2), Evidence: make([]VitalReading, 0, len(a.Evidence)),
		RaisedAt: Timestamp(a.RaisedAt),
	}
	for _, v := range a.Evidence {
		p.Evidence = append(p.Evidence, VitalReading{
			Type: v.Type.String(), LoincCode: v.LoincCode, Value: v.Value, Unit: v.Unit, EffectiveAt: Timestamp(v.EffectiveAt),
		})
	}
	if a.Fall != nil {
		p.Fall = &FallJSON{ImpactG: a.Fall.ImpactG, ImmobilitySeconds: a.Fall.ImmobilitySeconds}
	}
	return p
}

// AlertRaised implements app.EventFactory.
func (e Events) AlertRaised(ctx context.Context, a domain.Alert) (app.OutboxEvent, error) {
	payload, err := json.Marshal(AlertRaisedJSON(a))
	if err != nil {
		return app.OutboxEvent{}, fmt.Errorf("encode alert.raised: %w", err)
	}
	return e.envelope(ctx, TypeAlertRaised, a, a.RaisedAt, payload), nil
}

// AlertAcknowledged implements app.EventFactory.
func (e Events) AlertAcknowledged(ctx context.Context, a domain.Alert) (app.OutboxEvent, error) {
	payload, err := json.Marshal(AlertAcknowledgedPayload{
		AlertID: a.ID, PatientID: a.PatientID, AcknowledgedBy: a.AcknowledgedBy, Note: a.AckNote,
		AcknowledgedAt: Timestamp(a.AcknowledgedAt),
	})
	if err != nil {
		return app.OutboxEvent{}, fmt.Errorf("encode alert.acknowledged: %w", err)
	}
	return e.envelope(ctx, TypeAlertAcknowledged, a, a.AcknowledgedAt, payload), nil
}

// envelope builds the CloudEvents attributes: the whole chain of an alert is correlated by its alertId.
func (e Events) envelope(ctx context.Context, ceType string, a domain.Alert, at time.Time, payload []byte) app.OutboxEvent {
	return app.OutboxEvent{
		ID: e.NewID(), Topic: TopicAlerts, Key: a.PatientID, Type: ceType, Source: Source, Subject: a.PatientID,
		Time: at.UTC(), ContentType: ContentTypeJSON, CorrelationID: a.ID, TraceParent: TraceParent(ctx), Payload: payload,
	}
}

// TraceParent returns the W3C traceparent of the current span, or a fresh random (unsampled) one when tracing is
// disabled: the header is mandatory in the AsyncAPI contract.
func TraceParent(ctx context.Context) string {
	sc := trace.SpanContextFromContext(ctx)
	if sc.IsValid() {
		return fmt.Sprintf("00-%s-%s-%s", sc.TraceID(), sc.SpanID(), sc.TraceFlags())
	}
	var tid [16]byte
	var sid [8]byte
	_, _ = rand.Read(tid[:])
	_, _ = rand.Read(sid[:])
	return "00-" + hex.EncodeToString(tid[:]) + "-" + hex.EncodeToString(sid[:]) + "-00"
}
