package kafka_test

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"google.golang.org/protobuf/proto"

	eventsv1 "github.com/nabd/platform/services/telemetry/gen/nabd/events/v1"
	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
	"github.com/nabd/platform/services/telemetry/internal/kafka"
	"github.com/nabd/platform/services/telemetry/internal/news2"
)

const contracts = "../../../../contracts"

const schemaBase = "https://nabd.tn/schemas/events/"

func compile(t *testing.T, name string) *jsonschema.Schema {
	t.Helper()
	c := jsonschema.NewCompiler()
	c.AssertFormat()
	for _, f := range []string{"common.schema.json", name} {
		raw, err := os.ReadFile(filepath.Join(contracts, "jsonschema", f))
		if err != nil {
			t.Fatal(err)
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if err := c.AddResource(schemaBase+f, doc); err != nil {
			t.Fatal(err)
		}
	}
	s, err := c.Compile(schemaBase + name)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func validate(t *testing.T, s *jsonschema.Schema, payload []byte) {
	t.Helper()
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Validate(doc); err != nil {
		t.Errorf("payload does not match the contract: %v\n%s", err, payload)
	}
}

func newID() string { return uuid.Must(uuid.NewV7()).String() }

var at = time.Date(2026, 11, 17, 10, 20, 28, 0, time.UTC)

func sample(t domain.VitalType, v float64, when time.Time) domain.VitalSample {
	return domain.VitalSample{PatientID: "0190a000-0000-7000-8000-000000000001", DeviceID: "NBD-DEV-0001", EffectiveAt: when,
		Type: t, LoincCode: t.LOINC(), Value: v, Unit: t.Unit(), Sequence: 42}
}

// infarctus rebuilds the alert of the AsyncAPI / JSON Schema example from the domain.
func infarctus() domain.Alert {
	f := func(v float64) *float64 { return &v }
	air := false
	score := news2.Score(news2.Input{RespiratoryRate: f(24), SpO2: f(93), OnOxygen: &air, SystolicBP: f(95), Pulse: f(132),
		Consciousness: domain.ConsciousnessAlert, Temperature: f(37.2), At: at}, domain.Spo2Scale1)
	return domain.Alert{
		ID: "0190a000-0000-7000-8005-000000000001", PatientID: "0190a000-0000-7000-8000-000000000001", DeviceID: "NBD-DEV-0001",
		Type: domain.AlertSuspectedCardiacEvent, Risk: domain.RiskHigh, Status: domain.AlertActive,
		Message: "Suspicion d’événement cardiaque — NEWS2 = 9 (risque élevé)", News2: &score,
		Evidence: []domain.VitalSample{
			sample(domain.HeartRate, 132, at), sample(domain.SpO2, 93, at), sample(domain.RespiratoryRate, 24, at),
			sample(domain.SystolicBP, 95, at.Add(-3*time.Second)),
		},
		RaisedAt: time.Date(2026, 11, 17, 10, 20, 30, 0, time.UTC),
	}
}

func TestAlertRaisedReproducesTheContractExample(t *testing.T) {
	ev, err := kafka.Events{NewID: newID}.AlertRaised(context.Background(), infarctus())
	if err != nil {
		t.Fatal(err)
	}
	validate(t, compile(t, "telemetry.alert.raised.v1.schema.json"), ev.Payload)

	raw, err := os.ReadFile(filepath.Join(contracts, "jsonschema", "examples", "telemetry.alert.raised.v1.example.json"))
	if err != nil {
		t.Fatal(err)
	}
	var want, got any
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(ev.Payload, &got); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(want, got) {
		t.Errorf("payload differs from the contract example\nwant %s\ngot  %s", raw, ev.Payload)
	}
}

func TestEveryAlertShapeMatchesTheSchema(t *testing.T) {
	schema := compile(t, "telemetry.alert.raised.v1.schema.json")
	partial := infarctus()
	partial.News2 = &domain.News2Score{Total: 5, Complete: false, Components: []domain.News2Component{{Parameter: domain.ParamPulse, Value: 132, Points: 3}}}
	partial.Message = "Tachycardie persistante — NEWS2 partiel (paramètres manquants)"
	fallAlert := domain.Alert{ID: newID(), PatientID: "0190a000-0000-7000-8000-000000000005", DeviceID: "NBD-DEV-0005",
		Type: domain.AlertFall, Risk: domain.RiskHigh, Message: "Chute détectée avec immobilité — impact 4.2 g, immobilité 30 s",
		Fall: &domain.FallEvidence{ImpactG: 4.2, ImmobilitySeconds: 30}, RaisedAt: at.Add(1500 * time.Millisecond)}
	for name, a := range map[string]domain.Alert{"partial NEWS2": partial, "fall without evidence": fallAlert} {
		ev, err := kafka.Events{NewID: newID}.AlertRaised(context.Background(), a)
		if err != nil {
			t.Fatal(err)
		}
		validate(t, schema, ev.Payload)
		var p map[string]any
		_ = json.Unmarshal(ev.Payload, &p)
		if name == "partial NEWS2" && p["news2"] != nil {
			t.Error("a partial score has no risk band and must be omitted")
		}
		if name == "fall without evidence" && (p["evidence"] == nil || p["fall"] == nil) {
			t.Errorf("fall payload: %s", ev.Payload)
		}
	}
}

func TestAlertAcknowledgedMatchesTheSchema(t *testing.T) {
	a := infarctus()
	a.AcknowledgedAt = time.Date(2026, 11, 17, 10, 22, 5, 0, time.UTC)
	a.AcknowledgedBy = "dr.belhadj"
	a.AckNote = "Patient pris en charge par l’équipe d’urgence."
	ev, err := kafka.Events{NewID: newID}.AlertAcknowledged(context.Background(), a)
	if err != nil {
		t.Fatal(err)
	}
	validate(t, compile(t, "telemetry.alert.acknowledged.v1.schema.json"), ev.Payload)
	if ev.Type != kafka.TypeAlertAcknowledged || ev.CorrelationID != a.ID || !ev.Time.Equal(a.AcknowledgedAt) {
		t.Errorf("envelope = %+v", ev)
	}
}

func TestCloudEventsBinaryHeaders(t *testing.T) {
	ev, err := kafka.Events{NewID: newID}.AlertRaised(context.Background(), infarctus())
	if err != nil {
		t.Fatal(err)
	}
	rec := kafka.Record(ev)
	h := map[string]string{}
	for _, kv := range rec.Headers {
		h[kv.Key] = string(kv.Value)
	}
	patterns := map[string]string{
		"ce_specversion": `^1\.0$`,
		"ce_id":          `^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$`,
		"ce_source":      `^/nabd/telemetry$`,
		"ce_type":        `^tn\.nabd\.telemetry\.alert\.raised\.v1$`,
		"ce_time":        `^2026-11-17T10:20:30Z$`,
		"ce_subject":     `^0190a000-0000-7000-8000-000000000001$`,
		"content-type":   `^application/json$`,
		"traceparent":    `^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`,
		"correlationid":  `^0190a000-0000-7000-8005-000000000001$`,
	}
	for k, p := range patterns {
		if !regexp.MustCompile(p).MatchString(h[k]) {
			t.Errorf("header %s = %q, want /%s/", k, h[k], p)
		}
	}
	if rec.Topic != kafka.TopicAlerts || string(rec.Key) != "0190a000-0000-7000-8000-000000000001" {
		t.Errorf("topic/key = %s/%s", rec.Topic, rec.Key)
	}
}

func TestVitalsBatchIsProtobufWithBatchIdAsCloudEventId(t *testing.T) {
	score := domain.News2Score{Total: 0, Risk: domain.RiskLow, Complete: true, Scale: domain.Spo2Scale1}
	batch := app.VitalsBatch{BatchID: newID(), PatientID: "0190a000-0000-7000-8000-000000000001", DeviceID: "NBD-DEV-0001",
		WindowStart: at, WindowEnd: at.Add(4 * time.Second), News2: &score,
		Samples: []domain.VitalSample{sample(domain.HeartRate, 74, at), sample(domain.SpO2, 97, at.Add(4*time.Second))}}
	ev, err := kafka.VitalsBatchEvent(context.Background(), batch)
	if err != nil {
		t.Fatal(err)
	}
	if ev.ID != batch.BatchID || ev.CorrelationID != batch.BatchID || ev.ContentType != "application/protobuf" ||
		ev.Type != "tn.nabd.telemetry.vitals.batch.v1" || ev.Topic != "nabd.telemetry.vitals.v1" || ev.Key != batch.PatientID {
		t.Errorf("envelope = %+v", ev)
	}
	var decoded eventsv1.VitalsBatchEvent
	if err := proto.Unmarshal(ev.Payload, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.GetBatchId() != batch.BatchID || len(decoded.GetSamples()) != 2 || decoded.GetSamples()[0].GetLoincCode() != "8867-4" ||
		!decoded.GetWindowEnd().AsTime().Equal(batch.WindowEnd) || decoded.GetNews2() == nil {
		t.Errorf("decoded = %v", &decoded)
	}
}
