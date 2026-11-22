package dashboard_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/activities"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/auth"
	"github.com/nabd/platform/services/care-orchestrator/internal/clients/dashboard"
	"github.com/nabd/platform/services/care-orchestrator/internal/domain"
)

type graphqlRequest struct {
	Query         string         `json:"query"`
	OperationName string         `json:"operationName"`
	Variables     map[string]any `json:"variables"`
}

type fakeDashboard struct {
	*httptest.Server
	request  graphqlRequest
	auth     string
	status   int
	response string
}

func newFakeDashboard(t *testing.T) *fakeDashboard {
	t.Helper()
	f := &fakeDashboard{
		status:   http.StatusOK,
		response: `{"data":{"publishInterventionSheet":{"intervention":{"id":"0190a000-0000-7000-8005-000000000001","status":"IN_PROGRESS","currentStep":"SHEET_PUBLISHED"}}}}`,
	}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		require.NoError(t, json.Unmarshal(raw, &f.request))
		f.auth = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(f.status)
		_, _ = w.Write([]byte(f.response))
	}))
	t.Cleanup(f.Close)
	return f
}

func newClient(f *fakeDashboard) *dashboard.Client {
	return dashboard.New(f.URL, &http.Client{Transport: &auth.Transport{Source: auth.StaticToken("svc-token")}})
}

func publishInput() activities.PublishSheetInput {
	return activities.PublishSheetInput{
		InterventionID: "0190a000-0000-7000-8005-000000000001",
		AlertID:        "0190a000-0000-7000-8005-000000000001",
		PatientID:      "0190a000-0000-7000-8000-000000000001",
		Routing:        domain.RoutingAmbulance,
		Coverage:       domain.CoverageClosed,
		DispatchID:     "0190a000-0000-7000-8006-000000000001",
		Sheet: domain.Sheet{
			Summary: "Alerte : suspicion d'événement cardiaque, risque élevé.", Source: domain.BriefingRules,
			Findings:        []domain.Finding{{Statement: "Fréquence cardiaque 132/min (3 points NEWS2).", SourceRef: "news2.components.PULSE"}},
			Recommendations: []string{"Réponse d'urgence."}, Allergies: []string{"Pénicilline (sévère)"},
			CurrentTreatments: nil,
			CoverageNote:      "Droits CNAM fermés : urgence prise en charge, facturation à régulariser.",
			GeneratedAt:       time.Date(2026, 11, 17, 10, 20, 39, 0, time.UTC),
		},
	}
}

func TestPublishSheet_SendsTypedMutation(t *testing.T) {
	f := newFakeDashboard(t)

	require.NoError(t, newClient(f).PublishSheet(context.Background(), publishInput()))

	assert.Equal(t, "Bearer svc-token", f.auth)
	assert.Equal(t, "PublishInterventionSheet", f.request.OperationName)
	assert.Contains(t, f.request.Query, "publishInterventionSheet(input: $input)")
	assert.Equal(t, map[string]any{
		"interventionId":      "0190a000-0000-7000-8005-000000000001",
		"alertId":             "0190a000-0000-7000-8005-000000000001",
		"patientId":           "0190a000-0000-7000-8000-000000000001",
		"routingDecision":     "AMBULANCE",
		"coverageStatus":      "CLOSED",
		"ambulanceDispatchId": "0190a000-0000-7000-8006-000000000001",
		"appointmentId":       nil,
		"sheet": map[string]any{
			"summary": "Alerte : suspicion d'événement cardiaque, risque élevé.",
			"source":  "RULES",
			"model":   nil,
			"findings": []any{
				map[string]any{"statement": "Fréquence cardiaque 132/min (3 points NEWS2).", "sourceRef": "news2.components.PULSE"},
			},
			"recommendations": []any{
				"Réponse d'urgence.",
				"Droits CNAM fermés : urgence prise en charge, facturation à régulariser.",
			},
			"allergies":         []any{"Pénicilline (sévère)"},
			"currentTreatments": []any{},
			"generatedAt":       "2026-11-17T10:20:39Z",
		},
	}, f.request.Variables["input"])
}

func TestPublishSheet_LLMSheetCarriesTheModel(t *testing.T) {
	f := newFakeDashboard(t)
	in := publishInput()
	in.Sheet.Source, in.Sheet.Model = domain.BriefingLLM, "claude-opus-5-5"
	in.DispatchID, in.AppointmentID = "", "0190a000-0000-7000-8003-000000000009"
	in.Routing = domain.RoutingEmergencyAppointment

	require.NoError(t, newClient(f).PublishSheet(context.Background(), in))

	input := f.request.Variables["input"].(map[string]any)
	assert.Nil(t, input["ambulanceDispatchId"])
	assert.Equal(t, "0190a000-0000-7000-8003-000000000009", input["appointmentId"])
	assert.Equal(t, "claude-opus-5-5", input["sheet"].(map[string]any)["model"])
	assert.Equal(t, "LLM", input["sheet"].(map[string]any)["source"])
}

func TestPublishSheet_ErrorClassification(t *testing.T) {
	gqlError := func(code string) string {
		return `{"data":null,"errors":[{"message":"refusé","extensions":{"code":"` + code + `"}}]}`
	}
	cases := []struct {
		name      string
		status    int
		response  string
		permanent bool
	}{
		{"validation error", http.StatusOK, gqlError("BAD_USER_INPUT"), true},
		{"forbidden", http.StatusOK, gqlError("FORBIDDEN"), true},
		{"conflict (already closed)", http.StatusOK, gqlError("CONFLICT"), true},
		{"expired token", http.StatusOK, gqlError("UNAUTHENTICATED"), false},
		{"upstream unavailable", http.StatusOK, gqlError("UPSTREAM_UNAVAILABLE"), false},
		{"internal error", http.StatusOK, gqlError("INTERNAL_SERVER_ERROR"), false},
		{"dashboard down", http.StatusServiceUnavailable, `{"errors":[{"message":"down"}]}`, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFakeDashboard(t)
			f.status, f.response = tc.status, tc.response

			err := newClient(f).PublishSheet(context.Background(), publishInput())

			require.Error(t, err)
			var permanent *activities.PermanentError
			assert.Equal(t, tc.permanent, errors.As(err, &permanent))
		})
	}
}
