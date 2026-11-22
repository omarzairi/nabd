package ai_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/ai"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

const llmResponse = `{
  "sheet": {
    "summary": "Homme de 67 ans, insuffisant cardiaque, tachycardie à 132/min. NEWS2 = 9.",
    "findings": [{"statement": "Fréquence cardiaque à 132/min.", "sourceRef": "vitals.HEART_RATE"}],
    "recommendations": ["Évaluation médicale immédiate ; ECG dès l'arrivée de l'équipe."],
    "allergies": ["Pénicilline (sévère) — éruption cutanée généralisée."],
    "currentTreatments": ["Bisoprolol — 1 comprimé le matin"],
    "coverageNote": "Droits CNAM ouverts ; prise en charge habituelle."
  },
  "generatedBy": "LLM",
  "model": "claude-opus-5-5",
  "sources": [{"ref": "vitals.HEART_RATE", "label": "Fenêtre de fréquence cardiaque (15 min)"}],
  "disclaimer": "Aide à la décision générée automatiquement, à valider par un médecin.",
  "generatedAt": "2026-11-17T10:20:47Z",
  "latencyMs": 2140
}`

type fakeCopilot struct {
	*httptest.Server
	calls  int
	raw    string
	body   map[string]any
	auth   string
	path   string
	status int
	delay  time.Duration
}

func newFakeCopilot(t *testing.T) *fakeCopilot {
	t.Helper()
	f := &fakeCopilot{status: http.StatusOK}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.calls++
		raw, _ := io.ReadAll(r.Body)
		f.raw = string(raw)
		require.NoError(t, json.Unmarshal(raw, &f.body))
		f.auth, f.path = r.Header.Get("Authorization"), r.URL.Path
		if f.delay > 0 {
			select {
			case <-time.After(f.delay):
			case <-r.Context().Done():
				return
			}
		}
		if f.status != http.StatusOK {
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(f.status)
			_, _ = w.Write([]byte(`{"type":"about:blank","title":"Erreur","status":503}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(llmResponse))
	}))
	t.Cleanup(f.Close)
	return f
}

func newClient(t *testing.T, f *fakeCopilot) *ai.Client {
	t.Helper()
	httpClient := &http.Client{Transport: &auth.Transport{Source: auth.StaticToken("svc-token")}}
	client, err := ai.New(f.URL, httpClient, "test-salt")
	require.NoError(t, err)
	return client
}

func briefingInput() activities.BriefingInput {
	return activities.BriefingInput{
		InterventionID: "0190a000-0000-7000-8005-000000000001",
		PatientID:      "0190a000-0000-7000-8000-000000000001",
		Alert: domain.Alert{
			AlertID: "0190a000-0000-7000-8005-000000000001", PatientID: "0190a000-0000-7000-8000-000000000001",
			Type: domain.AlertSuspectedCardiacEvent, Risk: domain.RiskHigh,
			Message:  "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
			RaisedAt: time.Date(2026, 11, 17, 10, 20, 30, 0, time.UTC),
			News2: &domain.News2Score{
				Total: 9, Risk: domain.RiskHigh, Spo2Scale: "SCALE_1", RedParameter: "PULSE", Complete: true,
				Components: []domain.News2Component{{Parameter: "PULSE", Value: 132, Points: 3}, {Parameter: "TEMPERATURE", Value: 37.2, Points: 0}},
			},
		},
		Patient: &domain.PatientContext{
			BirthDate: "1959-03-12", Sex: domain.SexMale,
			Conditions: []domain.Condition{{ICD10Code: "I50.9", Label: "Insuffisance cardiaque", APCI: true}},
			Allergies:  []domain.Allergy{{Substance: "Pénicilline", Severity: "SEVERE", Reaction: "Éruption cutanée généralisée"}},
			Treatments: []domain.Treatment{{DCI: "Bisoprolol", ATCCode: "C07AB07", Dosage: "1 comprimé le matin"}},
		},
		Coverage: domain.CoverageCovered,
		Routing:  domain.RoutingAmbulance,
	}
}

func TestGenerateBriefing_SendsPseudonymisedContractRequest(t *testing.T) {
	f := newFakeCopilot(t)

	sheet, err := newClient(t, f).GenerateBriefing(context.Background(), briefingInput())
	require.NoError(t, err)

	assert.Equal(t, "/v1/briefings", f.path)
	assert.Equal(t, "Bearer svc-token", f.auth)
	assert.Equal(t, map[string]any{
		"interventionId": "0190a000-0000-7000-8005-000000000001",
		"patientRef":     domain.PatientRef("test-salt", "0190a000-0000-7000-8000-000000000001"),
		"patient":        map[string]any{"age": float64(67), "sex": "MALE"},
		"alert": map[string]any{
			"type": "SUSPECTED_CARDIAC_EVENT", "risk": "HIGH",
			"message":  "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
			"raisedAt": "2026-11-17T10:20:30Z",
		},
		"news2": map[string]any{
			"total": float64(9), "risk": "HIGH", "spo2Scale": "SCALE_1", "redParameter": "PULSE", "complete": true,
			"components": []any{
				map[string]any{"parameter": "PULSE", "value": float64(132), "points": float64(3)},
				map[string]any{"parameter": "TEMPERATURE", "value": 37.2, "points": float64(0)},
			},
		},
		"conditions":      []any{map[string]any{"icd10Code": "I50.9", "label": "Insuffisance cardiaque", "apci": true}},
		"allergies":       []any{map[string]any{"substance": "Pénicilline", "severity": "SEVERE", "reaction": "Éruption cutanée généralisée"}},
		"treatments":      []any{map[string]any{"dci": "Bisoprolol", "atcCode": "C07AB07", "dosage": "1 comprimé le matin"}},
		"coverageStatus":  "COVERED",
		"routingDecision": "AMBULANCE",
		"locale":          "fr",
	}, f.body)
	assert.NotContains(t, f.raw, "0190a000-0000-7000-8000-000000000001", "the patient id never reaches the AI service")

	assert.Equal(t, domain.BriefingLLM, sheet.Source)
	assert.Equal(t, "claude-opus-5-5", sheet.Model)
	assert.True(t, strings.HasPrefix(sheet.Summary, "Homme de 67 ans"))
	assert.Equal(t, []domain.Finding{{Statement: "Fréquence cardiaque à 132/min.", SourceRef: "vitals.HEART_RATE"}}, sheet.Findings)
	assert.Equal(t, []string{"Bisoprolol — 1 comprimé le matin"}, sheet.CurrentTreatments)
	assert.Equal(t, "Droits CNAM ouverts ; prise en charge habituelle.", sheet.CoverageNote)
	assert.Equal(t, time.Date(2026, 11, 17, 10, 20, 47, 0, time.UTC), sheet.GeneratedAt)
}

func TestGenerateBriefing_EmptyListsAreSentAsArrays(t *testing.T) {
	f := newFakeCopilot(t)
	in := briefingInput()
	in.Patient.Conditions, in.Patient.Allergies, in.Patient.Treatments = nil, nil, nil

	_, err := newClient(t, f).GenerateBriefing(context.Background(), in)
	require.NoError(t, err)

	for _, key := range []string{"conditions", "allergies", "treatments"} {
		assert.Equal(t, []any{}, f.body[key], "%s is required by the contract", key)
	}
}

func TestGenerateBriefing_ServiceErrorIsReturned(t *testing.T) {
	f := newFakeCopilot(t)
	f.status = http.StatusServiceUnavailable

	_, err := newClient(t, f).GenerateBriefing(context.Background(), briefingInput())
	assert.ErrorContains(t, err, "503")
}

func TestGenerateBriefing_HonoursTheCallerDeadline(t *testing.T) {
	f := newFakeCopilot(t)
	f.delay = 2 * time.Second
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()

	started := time.Now()
	_, err := newClient(t, f).GenerateBriefing(ctx, briefingInput())

	require.Error(t, err)
	assert.Less(t, time.Since(started), time.Second)
}

func TestGenerateBriefing_InsufficientContextIsNotSent(t *testing.T) {
	cases := map[string]func(*activities.BriefingInput){
		"no patient record": func(in *activities.BriefingInput) { in.Patient = nil },
		"no NEWS2 score":    func(in *activities.BriefingInput) { in.Alert.News2 = nil },
		"unknown age":       func(in *activities.BriefingInput) { in.Patient.BirthDate = "" },
		"minor patient":     func(in *activities.BriefingInput) { in.Patient.BirthDate = "2015-01-01" },
		"unknown sex":       func(in *activities.BriefingInput) { in.Patient.Sex = "" },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			f := newFakeCopilot(t)
			in := briefingInput()
			mutate(&in)

			_, err := newClient(t, f).GenerateBriefing(context.Background(), in)

			var permanent *activities.PermanentError
			require.ErrorAs(t, err, &permanent)
			assert.Zero(t, f.calls, "the contract cannot be honoured: the workflow uses the fallback sheet")
		})
	}
}
