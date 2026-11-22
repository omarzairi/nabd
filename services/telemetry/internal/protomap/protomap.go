// Package protomap maps the telemetry domain to the nabd.telemetry.v1 and nabd.events.v1 Protobuf contracts
// (shared by the gRPC adapter and the Kafka vitals stream).
package protomap

import (
	"time"

	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	eventsv1 "github.com/nabd/platform/services/telemetry/gen/nabd/events/v1"
	telemetryv1 "github.com/nabd/platform/services/telemetry/gen/nabd/telemetry/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// The domain enumerations use the contract numbering, so conversions are direct (checked by protomap_test.go).

func ts(t time.Time) *timestamppb.Timestamp {
	if t.IsZero() {
		return nil
	}
	return timestamppb.New(t)
}

// Timestamp converts an instant (zero → nil).
func Timestamp(t time.Time) *timestamppb.Timestamp { return ts(t) }

// VitalsBatchToProto maps a batch to nabd.events.v1.VitalsBatchEvent.
func VitalsBatchToProto(b app.VitalsBatch) *eventsv1.VitalsBatchEvent {
	out := &eventsv1.VitalsBatchEvent{
		BatchId: b.BatchID, PatientId: b.PatientID, DeviceId: b.DeviceID, WindowStart: ts(b.WindowStart),
		WindowEnd: ts(b.WindowEnd), News2: News2ToProto(b.News2),
	}
	for _, s := range b.Samples {
		out.Samples = append(out.Samples, VitalToProto(s))
	}
	return out
}

// VitalFromProto maps a received sample.
func VitalFromProto(v *telemetryv1.VitalSample) domain.VitalSample {
	return domain.VitalSample{
		PatientID: v.GetPatientId(), DeviceID: v.GetDeviceId(), EffectiveAt: v.GetEffectiveAt().AsTime(),
		Type: domain.VitalType(v.GetType()), LoincCode: v.GetLoincCode(), Value: v.GetValue(), Unit: v.GetUnit(),
		OnSupplementalOxygen: v.GetOnSupplementalOxygen(), Sequence: v.GetSequence(),
	}
}

// VitalToProto maps a sample for WatchVitals, alerts and Kafka batches.
func VitalToProto(v domain.VitalSample) *telemetryv1.VitalSample {
	return &telemetryv1.VitalSample{
		PatientId: v.PatientID, DeviceId: v.DeviceID, EffectiveAt: ts(v.EffectiveAt), Type: telemetryv1.VitalType(v.Type),
		LoincCode: v.LoincCode, Value: v.Value, Unit: v.Unit, OnSupplementalOxygen: v.OnSupplementalOxygen,
		Sequence: v.Sequence,
	}
}

// MotionFromProto maps an accelerometer sample.
func MotionFromProto(m *telemetryv1.MotionSample) domain.MotionSample {
	return domain.MotionSample{
		PatientID: m.GetPatientId(), DeviceID: m.GetDeviceId(), EffectiveAt: m.GetEffectiveAt().AsTime(),
		Ax: float64(m.GetAxG()), Ay: float64(m.GetAyG()), Az: float64(m.GetAzG()), Sequence: m.GetSequence(),
	}
}

// HelloFromProto maps a DeviceHello.
func HelloFromProto(h *telemetryv1.DeviceHello) app.Hello {
	caps := make([]domain.VitalType, 0, len(h.GetCapabilities()))
	for _, c := range h.GetCapabilities() {
		caps = append(caps, domain.VitalType(c))
	}
	return app.Hello{DeviceID: h.GetDeviceId(), PatientID: h.GetPatientId(), FirmwareVersion: h.GetFirmwareVersion(),
		Capabilities: caps, SamplingIntervalMs: h.GetSamplingIntervalMs()}
}

// News2ToProto maps a NEWS2 score (nil stays nil).
func News2ToProto(s *domain.News2Score) *telemetryv1.News2Score {
	if s == nil {
		return nil
	}
	out := &telemetryv1.News2Score{
		Total: int32(s.Total), Risk: telemetryv1.RiskLevel(s.Risk), Spo2Scale: telemetryv1.Spo2Scale(s.Scale),
		Complete: s.Complete, ComputedAt: ts(s.ComputedAt),
	}
	for _, c := range s.Components {
		out.Components = append(out.Components, &telemetryv1.News2Component{
			Parameter: telemetryv1.News2Parameter(c.Parameter), Value: c.Value, Points: int32(c.Points)})
	}
	if s.RedParameter != domain.ParamUnspecified {
		red := telemetryv1.News2Parameter(s.RedParameter)
		out.RedParameter = &red
	}
	return out
}

// AlertToProto maps an alert.
func AlertToProto(a domain.Alert) *telemetryv1.Alert {
	out := &telemetryv1.Alert{
		AlertId: a.ID, PatientId: a.PatientID, DeviceId: a.DeviceID, Type: telemetryv1.AlertType(a.Type),
		Risk: telemetryv1.RiskLevel(a.Risk), Status: telemetryv1.AlertStatus(a.Status), Message: a.Message,
		News2: News2ToProto(a.News2), RaisedAt: ts(a.RaisedAt), AcknowledgedAt: ts(a.AcknowledgedAt),
		AcknowledgedBy: a.AcknowledgedBy,
	}
	for _, v := range a.Evidence {
		out.Evidence = append(out.Evidence, VitalToProto(v))
	}
	if a.Fall != nil {
		out.Fall = &telemetryv1.FallEvidence{ImpactG: float32(a.Fall.ImpactG), ImmobilitySeconds: a.Fall.ImmobilitySeconds}
	}
	return out
}

// OutboundToProto maps an acknowledgement or a command.
func OutboundToProto(o app.Outbound) *telemetryv1.ServerMessage {
	if o.Ack != nil {
		return &telemetryv1.ServerMessage{Payload: &telemetryv1.ServerMessage_Ack{Ack: &telemetryv1.Ack{
			Sequence: o.Ack.Sequence, ReceivedAt: ts(o.Ack.ReceivedAt)}}}
	}
	c := o.Command
	cmd := &telemetryv1.DeviceCommand{CommandId: c.ID, IssuedAt: ts(c.IssuedAt), TriggerRisk: telemetryv1.RiskLevel(c.TriggerRisk),
		Reason: c.Reason}
	switch c.Kind {
	case app.CommandIncreaseSamplingRate:
		cmd.Command = &telemetryv1.DeviceCommand_IncreaseSamplingRate{IncreaseSamplingRate: &telemetryv1.IncreaseSamplingRate{
			SamplingIntervalMs: c.IntervalMs, Duration: durationpb.New(c.Duration)}}
	case app.CommandRestoreSamplingRate:
		cmd.Command = &telemetryv1.DeviceCommand_RestoreSamplingRate{RestoreSamplingRate: &telemetryv1.RestoreSamplingRate{}}
	case app.CommandRequestConsciousnessCheck:
		cmd.Command = &telemetryv1.DeviceCommand_RequestConsciousnessCheck{RequestConsciousnessCheck: &telemetryv1.RequestConsciousnessCheck{
			Timeout: durationpb.New(c.Timeout)}}
	}
	return &telemetryv1.ServerMessage{Payload: &telemetryv1.ServerMessage_Command{Command: cmd}}
}

// AggregateToProto maps a window aggregate.
func AggregateToProto(a app.VitalAggregate) *telemetryv1.VitalAggregate {
	return &telemetryv1.VitalAggregate{
		Type: telemetryv1.VitalType(a.Type), LoincCode: a.Type.LOINC(), Unit: a.Type.Unit(), Min: a.Min, Max: a.Max,
		Mean: a.Mean, Last: a.Last, LastTime: ts(a.LastTime), Count: a.Count,
	}
}
