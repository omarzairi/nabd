package httpapi_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/nabd/platform/services/telemetry/internal/httpapi"
)

func get(t *testing.T, h http.Handler, path string) (int, map[string]any) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec.Code, body
}

func TestHealthEndpoints(t *testing.T) {
	dbDown := false
	checks := []httpapi.Check{
		{Name: "database", Required: true, Probe: func(context.Context) error {
			if dbDown {
				return errors.New("down")
			}
			return nil
		}},
		{Name: "kafka", Probe: func(context.Context) error { return errors.New("broker unavailable") }},
	}
	h := httpapi.Handler(checks, prometheus.NewRegistry())

	if code, body := get(t, h, "/health/live"); code != http.StatusOK || body["status"] != "UP" {
		t.Errorf("live = %d %v", code, body)
	}
	code, body := get(t, h, "/health/ready")
	if code != http.StatusOK || body["status"] != "UP" {
		t.Errorf("Kafka down is a degraded mode (outbox), not unreadiness: %d %v", code, body)
	}
	if checks := body["checks"].(map[string]any); checks["kafka"] != "DOWN" || checks["database"] != "UP" {
		t.Errorf("checks = %v", checks)
	}
	dbDown = true
	if code, body := get(t, h, "/health/ready"); code != http.StatusServiceUnavailable || body["status"] != "DOWN" {
		t.Errorf("ready with database down = %d %v", code, body)
	}
	if code, _ := get(t, h, "/metrics"); code != http.StatusOK {
		t.Errorf("metrics = %d", code)
	}
}

func TestProbe(t *testing.T) {
	ok := httptest.NewServer(httpapi.Handler(nil, nil))
	defer ok.Close()
	if err := httpapi.Probe(ok.URL + "/health/ready"); err != nil {
		t.Errorf("probe of a healthy service: %v", err)
	}
	if err := httpapi.Probe(ok.URL + "/missing"); err == nil {
		t.Error("probe must fail on a non-200 answer")
	}
}
