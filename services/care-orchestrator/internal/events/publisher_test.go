package events_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
	"github.com/nabd/platform/services/care-orchestrator/internal/events"
	"github.com/nabd/platform/services/care-orchestrator/internal/platform/kafka"
)

const (
	interventionID = "0190a000-0000-7000-8005-000000000001"
	patientID      = "0190a000-0000-7000-8000-000000000001"
	schemaDir      = "../../../../contracts/jsonschema"
)

type fakeProducer struct {
	records []kafka.Record
	err     error
}

func (f *fakeProducer) Produce(_ context.Context, record kafka.Record) error {
	if f.err != nil {
		return f.err
	}
	f.records = append(f.records, record)
	return nil
}

func stepChanged() domain.StepChanged {
	return domain.StepChanged{
		InterventionID: interventionID, AlertID: interventionID, PatientID: patientID,
		Step: domain.StepAmbulanceDispatch, StepStatus: domain.StepStatusCompleted, PreviousStep: domain.StepRoutingDecision,
		Status: domain.StatusInProgress, Detail: "Ambulance AMB-01 dépêchée, arrivée estimée 8 min",
		Attributes: map[string]any{"routingDecision": "AMBULANCE", "dispatchId": "0190a000-0000-7000-8006-000000000001", "etaMinutes": 8},
		Sequence:   8, OccurredAt: time.Date(2026, 11, 17, 10, 20, 43, 0, time.UTC),
	}
}

func completed() domain.Completed {
	return domain.Completed{
		InterventionID: interventionID, AlertID: interventionID, PatientID: patientID,
		Outcome: domain.OutcomeFalseAlarm, RoutingDecision: domain.RoutingAmbulance, CoverageStatus: domain.CoverageClosed,
		BillingStatus: domain.BillingToRegularize, AmbulanceDispatchID: "0190a000-0000-7000-8006-000000000001",
		Escalated: true, Compensations: []domain.Compensation{domain.CompensationAmbulanceCancelled},
		StartedAt: time.Date(2026, 11, 17, 10, 20, 31, 0, time.UTC), CompletedAt: time.Date(2026, 11, 17, 10, 22, 19, 0, time.UTC),
		DurationMs: 108000, Sequence: 21,
	}
}

func validate(t *testing.T, schemaFile string, payload []byte) {
	t.Helper()
	// The schemas reference each other through their absolute `$id`: register the local files
	// under those ids so that nothing is fetched from the network.
	const base = "https://nabd.tn/schemas/events/"
	compiler := jsonschema.NewCompiler()
	for _, name := range []string{"common.schema.json", schemaFile} {
		file, err := os.Open(filepath.Join(schemaDir, name))
		require.NoError(t, err)
		doc, err := jsonschema.UnmarshalJSON(file)
		_ = file.Close()
		require.NoError(t, err)
		require.NoError(t, compiler.AddResource(base+name, doc))
	}
	schema, err := compiler.Compile(base + schemaFile)
	require.NoError(t, err)
	var instance any
	require.NoError(t, json.Unmarshal(payload, &instance))
	require.NoError(t, schema.Validate(instance), "payload must conform to %s", schemaFile)
}

func TestPublishStepChanged_CloudEventsBinaryMode(t *testing.T) {
	producer := &fakeProducer{}
	publisher := events.NewPublisher(producer)

	require.NoError(t, publisher.PublishStepChanged(context.Background(), stepChanged()))

	require.Len(t, producer.records, 1)
	record := producer.records[0]
	assert.Equal(t, "nabd.care.interventions.v1", record.Topic)
	assert.Equal(t, patientID, string(record.Key), "partition key = patientId")

	headers := record.Headers
	assert.Equal(t, "1.0", headers["ce_specversion"])
	assert.Equal(t, "/nabd/care-orchestrator", headers["ce_source"])
	assert.Equal(t, "tn.nabd.care.intervention.step.changed.v1", headers["ce_type"])
	assert.Equal(t, "2026-11-17T10:20:43Z", headers["ce_time"])
	assert.Equal(t, patientID, headers["ce_subject"])
	assert.Equal(t, "application/json", headers["content-type"])
	assert.Equal(t, interventionID, headers["correlationid"], "correlation id of an alert chain = alertId")
	assert.Equal(t, domain.EventID(interventionID, "step.changed", 8), headers["ce_id"])
	assert.Regexp(t, `^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`, headers["traceparent"])

	validate(t, "care.intervention.step.changed.v1.schema.json", record.Value)
	var payload map[string]any
	require.NoError(t, json.Unmarshal(record.Value, &payload))
	assert.Equal(t, "AMBULANCE_DISPATCH", payload["step"], "step id = BPMN element id")
	assert.NotContains(t, payload, "ce_id", "binary mode: the value is the payload only")
}

func TestPublishStepChanged_RetryCarriesTheSameEventID(t *testing.T) {
	producer := &fakeProducer{}
	publisher := events.NewPublisher(producer)

	require.NoError(t, publisher.PublishStepChanged(context.Background(), stepChanged()))
	require.NoError(t, publisher.PublishStepChanged(context.Background(), stepChanged()))

	assert.Equal(t, producer.records[0].Headers["ce_id"], producer.records[1].Headers["ce_id"],
		"idempotent consumers de-duplicate a retried publication")
}

func TestPublishStepChanged_MinimalEventIsSchemaValid(t *testing.T) {
	producer := &fakeProducer{}
	event := domain.StepChanged{
		InterventionID: interventionID, AlertID: interventionID, PatientID: patientID,
		Step: domain.StepTriggered, StepStatus: domain.StepStatusCompleted, Status: domain.StatusInProgress,
		Sequence: 1, OccurredAt: time.Date(2026, 11, 17, 10, 20, 31, 0, time.UTC),
	}
	require.NoError(t, events.NewPublisher(producer).PublishStepChanged(context.Background(), event))
	validate(t, "care.intervention.step.changed.v1.schema.json", producer.records[0].Value)
}

func TestPublishCompleted_CloudEventsBinaryMode(t *testing.T) {
	producer := &fakeProducer{}

	require.NoError(t, events.NewPublisher(producer).PublishCompleted(context.Background(), completed()))

	record := producer.records[0]
	assert.Equal(t, "nabd.care.interventions.v1", record.Topic)
	assert.Equal(t, patientID, string(record.Key))
	assert.Equal(t, "tn.nabd.care.intervention.completed.v1", record.Headers["ce_type"])
	assert.Equal(t, "2026-11-17T10:22:19Z", record.Headers["ce_time"])
	assert.Equal(t, interventionID, record.Headers["correlationid"])
	validate(t, "care.intervention.completed.v1.schema.json", record.Value)

	var payload map[string]any
	require.NoError(t, json.Unmarshal(record.Value, &payload))
	assert.Equal(t, []any{"AMBULANCE_CANCELLED"}, payload["compensations"])
	assert.NotContains(t, payload, "careSheetNumber", "absent, not empty: the schema requires the BS-… pattern")
	assert.NotContains(t, payload, "appointmentId")
}

func TestPublishCompleted_NilCompensationsAreAnEmptyArray(t *testing.T) {
	producer := &fakeProducer{}
	event := completed()
	event.Compensations = nil
	require.NoError(t, events.NewPublisher(producer).PublishCompleted(context.Background(), event))
	validate(t, "care.intervention.completed.v1.schema.json", producer.records[0].Value)
}

func TestPublish_ProducerErrorIsReturnedForRetry(t *testing.T) {
	publisher := events.NewPublisher(&fakeProducer{err: errors.New("broker indisponible")})
	assert.ErrorContains(t, publisher.PublishStepChanged(context.Background(), stepChanged()), "broker indisponible")
	assert.ErrorContains(t, publisher.PublishCompleted(context.Background(), completed()), "broker indisponible")
}
