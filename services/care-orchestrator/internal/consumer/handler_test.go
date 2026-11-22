package consumer_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/consumer"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/kafka"
	"github.com/nabd/platform/services/care-orchestrator/internal/workflow"
)

const (
	alertID     = "0190a000-0000-7000-8005-000000000001"
	patientID   = "0190a000-0000-7000-8000-000000000001"
	examplesDir = "../../../../contracts/jsonschema/examples"
)

// fakeGateway behaves like Temporal: the workflow id is the alert id and a second start of the
// same id is rejected as "already started".
type fakeGateway struct {
	running    map[string]workflow.Input
	startCalls int
	startErrs  []error // consumed one per call before succeeding
	acks       map[string]workflow.Acknowledgement
	falseAlarm map[string]workflow.FalseAlarm
	signalErr  error
}

func newFakeGateway() *fakeGateway {
	return &fakeGateway{
		running:    map[string]workflow.Input{},
		acks:       map[string]workflow.Acknowledgement{},
		falseAlarm: map[string]workflow.FalseAlarm{},
	}
}

func (f *fakeGateway) StartEmergencyCare(_ context.Context, in workflow.Input) (bool, error) {
	f.startCalls++
	if len(f.startErrs) > 0 {
		err := f.startErrs[0]
		f.startErrs = f.startErrs[1:]
		return false, err
	}
	if _, exists := f.running[in.Alert.AlertID]; exists {
		return false, nil
	}
	f.running[in.Alert.AlertID] = in
	return true, nil
}

func (f *fakeGateway) Acknowledge(_ context.Context, interventionID string, ack workflow.Acknowledgement) error {
	if f.signalErr != nil {
		return f.signalErr
	}
	f.acks[interventionID] = ack
	return nil
}

func (f *fakeGateway) DeclareFalseAlarm(_ context.Context, interventionID string, fa workflow.FalseAlarm) error {
	if f.signalErr != nil {
		return f.signalErr
	}
	f.falseAlarm[interventionID] = fa
	return nil
}

type fakeDLQ struct {
	records []kafka.Record
	err     error
}

func (f *fakeDLQ) Produce(_ context.Context, record kafka.Record) error {
	if f.err != nil {
		return f.err
	}
	f.records = append(f.records, record)
	return nil
}

func newHandler(gateway *fakeGateway, dlq *fakeDLQ) *consumer.Handler {
	return consumer.NewHandler(consumer.Config{
		StartRule: domain.StartRule{
			Risks:      []domain.RiskLevel{domain.RiskMedium, domain.RiskHigh},
			AlertTypes: []domain.AlertType{domain.AlertFall, domain.AlertSuspectedCardiacEvent},
		},
		EscalationTimeout: 2 * time.Minute,
		MaxAttempts:       3,
		Now:               func() time.Time { return time.Date(2026, 11, 17, 10, 21, 0, 0, time.UTC) },
		Backoff:           time.Millisecond,
	}, gateway, dlq, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func example(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(examplesDir, name))
	require.NoError(t, err)
	return raw
}

func message(topic, ceType, ceID string, value []byte) kafka.Record {
	return kafka.Record{
		Topic: topic, Key: []byte(patientID), Value: value,
		Headers: map[string]string{
			"ce_specversion": "1.0", "ce_id": ceID, "ce_type": ceType, "ce_source": "/nabd/telemetry",
			"correlationid": alertID, "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
		},
	}
}

func alertRaised(t *testing.T, ceID string) kafka.Record {
	return message(consumer.TopicAlerts, consumer.TypeAlertRaised, ceID, example(t, "telemetry.alert.raised.v1.example.json"))
}

func alertWith(ceID, id string, typ domain.AlertType, risk domain.RiskLevel) kafka.Record {
	value := `{"alertId":"` + id + `","patientId":"` + patientID + `","deviceId":"NBD-DEV-0001","type":"` + string(typ) +
		`","risk":"` + string(risk) + `","message":"m","evidence":[],"raisedAt":"2026-11-17T10:20:30Z"}`
	return message(consumer.TopicAlerts, consumer.TypeAlertRaised, ceID, []byte(value))
}

func TestAlertRaised_StartsWorkflowWithAlertIDAsWorkflowID(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), alertRaised(t, "ce-1")))

	require.Contains(t, gateway.running, alertID)
	in := gateway.running[alertID]
	assert.Equal(t, patientID, in.Alert.PatientID)
	assert.Equal(t, domain.AlertSuspectedCardiacEvent, in.Alert.Type)
	assert.Equal(t, domain.RiskHigh, in.Alert.Risk)
	require.NotNil(t, in.Alert.News2)
	assert.Equal(t, 9, in.Alert.News2.Total)
	assert.Equal(t, 2*time.Minute, in.EscalationTimeout)
	assert.Empty(t, dlq.records)
}

// Review focus: a replayed alert starts exactly one workflow.
func TestAlertRaised_SameEventDeliveredTwice_StartsOneWorkflow(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	handler := newHandler(gateway, dlq)

	require.NoError(t, handler.Handle(context.Background(), alertRaised(t, "ce-1")))
	require.NoError(t, handler.Handle(context.Background(), alertRaised(t, "ce-1")))

	assert.Len(t, gateway.running, 1)
	assert.Equal(t, 1, gateway.startCalls, "the redelivery is de-duplicated on ce_id (idempotent consumer)")
	assert.Empty(t, dlq.records)
}

// The in-memory ce_id cache is lost on restart and telemetry may re-publish the alert under a new
// ce_id: the durable guarantee is the workflow id (= alertId) with a reject-duplicate policy.
func TestAlertRaised_SameAlertUnderAnotherEventID_AlreadyStartedIsASuccess(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	handler := newHandler(gateway, dlq)

	require.NoError(t, handler.Handle(context.Background(), alertRaised(t, "ce-1")))
	require.NoError(t, handler.Handle(context.Background(), alertRaised(t, "ce-2")))

	assert.Equal(t, 2, gateway.startCalls)
	assert.Len(t, gateway.running, 1, "the second start is rejected as already started")
	assert.Empty(t, dlq.records, "already started is a success, not a failure")
}

func TestAlertRaised_StartRuleR10(t *testing.T) {
	cases := []struct {
		name  string
		typ   domain.AlertType
		risk  domain.RiskLevel
		start bool
	}{
		{"HIGH", domain.AlertNews2Threshold, domain.RiskHigh, true},
		{"MEDIUM", domain.AlertTachycardia, domain.RiskMedium, true},
		{"LOW is dashboard-only", domain.AlertTachycardia, domain.RiskLow, false},
		{"LOW_MEDIUM is dashboard-only", domain.AlertHypoxemia, domain.RiskLowMedium, false},
		{"FALL at low risk", domain.AlertFall, domain.RiskLow, true},
		{"cardiac event at low-medium risk", domain.AlertSuspectedCardiacEvent, domain.RiskLowMedium, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gateway, dlq := newFakeGateway(), &fakeDLQ{}
			require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), alertWith("ce-1", alertID, tc.typ, tc.risk)))
			assert.Equal(t, tc.start, len(gateway.running) == 1)
			assert.Empty(t, dlq.records, "an ignored alert is consumed without effect")
		})
	}
}

func TestAlertRaised_TransientFailureIsRetried(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	gateway.startErrs = []error{errors.New("temporal indisponible"), errors.New("temporal indisponible")}

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), alertRaised(t, "ce-1")))

	assert.Equal(t, 3, gateway.startCalls)
	assert.Len(t, gateway.running, 1)
	assert.Empty(t, dlq.records)
}

func TestAlertRaised_ExhaustedRetriesGoToTheDeadLetterChannel(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	gateway.startErrs = []error{errors.New("e1"), errors.New("e2"), errors.New("temporal indisponible")}
	original := alertRaised(t, "ce-1")

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), original))

	assert.Equal(t, 3, gateway.startCalls, "bounded retries (N = 3)")
	require.Len(t, dlq.records, 1)
	dead := dlq.records[0]
	assert.Equal(t, "nabd.telemetry.alerts.v1.dlq.care-orchestrator", dead.Topic)
	assert.Equal(t, original.Key, dead.Key)
	assert.Equal(t, original.Value, dead.Value, "the original message is copied as is")
	assert.Equal(t, "ce-1", dead.Headers["ce_id"])
	assert.Equal(t, alertID, dead.Headers["correlationid"])
	assert.Equal(t, "nabd.telemetry.alerts.v1", dead.Headers["dlq_original_topic"])
	assert.Equal(t, "care-orchestrator", dead.Headers["dlq_consumer"])
	assert.Equal(t, "3", dead.Headers["dlq_attempts"])
	assert.Contains(t, dead.Headers["dlq_reason"], "temporal indisponible")
	_, err := time.Parse(time.RFC3339, dead.Headers["dlq_failed_at"])
	assert.NoError(t, err)
}

func TestAlertRaised_InvalidPayloadGoesStraightToTheDeadLetterChannel(t *testing.T) {
	cases := map[string][]byte{
		"not JSON":          []byte(`{"alertId":`),
		"missing patientId": []byte(`{"alertId":"` + alertID + `","type":"FALL","risk":"HIGH","raisedAt":"2026-11-17T10:20:30Z"}`),
		"unknown risk":      []byte(`{"alertId":"` + alertID + `","patientId":"` + patientID + `","type":"FALL","risk":"EXTREME","raisedAt":"2026-11-17T10:20:30Z"}`),
	}
	for name, value := range cases {
		t.Run(name, func(t *testing.T) {
			gateway, dlq := newFakeGateway(), &fakeDLQ{}
			msg := message(consumer.TopicAlerts, consumer.TypeAlertRaised, "ce-1", value)

			require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), msg))

			assert.Zero(t, gateway.startCalls)
			require.Len(t, dlq.records, 1)
			assert.Equal(t, "1", dlq.records[0].Headers["dlq_attempts"], "a poison message is never retried")
		})
	}
}

func TestDeadLetterFailure_IsReportedSoThatTheOffsetIsNotCommitted(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{err: errors.New("broker indisponible")}
	msg := message(consumer.TopicAlerts, consumer.TypeAlertRaised, "ce-1", []byte(`{`))

	err := newHandler(gateway, dlq).Handle(context.Background(), msg)

	assert.Error(t, err, "the message is neither processed nor parked: it must be redelivered")
}

func TestOtherEventTypesAreIgnored(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	handler := newHandler(gateway, dlq)

	ack := message(consumer.TopicAlerts, "tn.nabd.telemetry.alert.acknowledged.v1", "ce-1", example(t, "telemetry.alert.acknowledged.v1.example.json"))
	require.NoError(t, handler.Handle(context.Background(), ack))
	unknown := message(consumer.TopicCommands, "tn.nabd.care.intervention.future.v9", "ce-2", []byte(`{}`))
	require.NoError(t, handler.Handle(context.Background(), unknown))

	assert.Zero(t, gateway.startCalls)
	assert.Empty(t, dlq.records, "tolerant reader")
}

func TestAcknowledgeCommand_BecomesTheAcknowledgeSignal(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	msg := message(consumer.TopicCommands, consumer.TypeAcknowledge, "ce-1", example(t, "care.intervention.acknowledge.v1.example.json"))

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), msg))

	require.Contains(t, gateway.acks, alertID, "signal addressed to workflow id = interventionId")
	assert.Equal(t, workflow.Acknowledgement{
		AcknowledgedBy: "dr.belhadj", Note: "Fiche lue, patient orienté vers les urgences cardiologiques.",
		AcknowledgedAt: time.Date(2026, 11, 17, 10, 22, 5, 0, time.UTC),
	}, gateway.acks[alertID])
}

func TestFalseAlarmCommand_BecomesTheFalseAlarmSignal(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	msg := message(consumer.TopicCommands, consumer.TypeFalseAlarm, "ce-1", example(t, "care.intervention.false-alarm.v1.example.json"))

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), msg))

	const fallIntervention = "0190a000-0000-7000-8005-000000000005"
	require.Contains(t, gateway.falseAlarm, fallIntervention)
	assert.Equal(t, workflow.FalseAlarm{
		DeclaredBy: "dr.dridi",
		Reason:     "Capteur tombé de la table de chevet ; patient joint par téléphone, tout va bien.",
		DeclaredAt: time.Date(2026, 11, 17, 11, 2, 40, 0, time.UTC),
	}, gateway.falseAlarm[fallIntervention])
}

func TestCommandForAnUnknownOrClosedIntervention_IsDropped(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	gateway.signalErr = consumer.ErrWorkflowNotFound
	msg := message(consumer.TopicCommands, consumer.TypeAcknowledge, "ce-1", example(t, "care.intervention.acknowledge.v1.example.json"))

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), msg))

	assert.Empty(t, dlq.records, "a late command is harmless: the intervention is already closed")
}

func TestInvalidCommandGoesToTheDeadLetterChannel(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	msg := message(consumer.TopicCommands, consumer.TypeFalseAlarm, "ce-1", []byte(`{"interventionId":"x","declaredBy":"dr.belhadj"}`))

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), msg))

	require.Len(t, dlq.records, 1)
	assert.Equal(t, "nabd.care.commands.v1.dlq.care-orchestrator", dlq.records[0].Topic)
}

func TestMissingCloudEventsHeadersGoToTheDeadLetterChannel(t *testing.T) {
	gateway, dlq := newFakeGateway(), &fakeDLQ{}
	msg := kafka.Record{Topic: consumer.TopicAlerts, Value: example(t, "telemetry.alert.raised.v1.example.json"), Headers: map[string]string{}}

	require.NoError(t, newHandler(gateway, dlq).Handle(context.Background(), msg))

	assert.Zero(t, gateway.startCalls)
	require.Len(t, dlq.records, 1)
}
