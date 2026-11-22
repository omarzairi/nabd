package health_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/nabd/platform/services/care-orchestrator/internal/platform/health"
)

func get(t *testing.T, server *httptest.Server, path string) (int, map[string]any) {
	t.Helper()
	resp, err := server.Client().Get(server.URL + path)
	require.NoError(t, err)
	defer resp.Body.Close()
	var body map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
	return resp.StatusCode, body
}

func TestLive_IsUpWhateverTheDependencies(t *testing.T) {
	handler := health.NewHandler(time.Second)
	handler.Register("temporal", func(context.Context) error { return errors.New("down") })
	server := httptest.NewServer(handler.Routes())
	defer server.Close()

	code, body := get(t, server, "/health/live")
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, "UP", body["status"])
}

func TestReady_ReflectsTemporalConnectivityLazily(t *testing.T) {
	temporalUp := false
	calls := 0
	handler := health.NewHandler(time.Second)
	handler.Register("temporal", func(context.Context) error {
		calls++
		if !temporalUp {
			return errors.New("dial tcp temporal:7233: connection refused")
		}
		return nil
	})
	server := httptest.NewServer(handler.Routes())
	defer server.Close()
	assert.Zero(t, calls, "nothing is checked before a probe asks")

	code, body := get(t, server, "/health/ready")
	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.Equal(t, "DOWN", body["status"])
	assert.Equal(t, map[string]any{"temporal": "DOWN"}, body["checks"], "state only: no internal error detail is exposed")

	temporalUp = true
	code, body = get(t, server, "/health/ready")
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, "UP", body["status"])
	assert.Equal(t, 2, calls)
}

func TestReady_SlowDependencyIsBoundedByTheTimeout(t *testing.T) {
	handler := health.NewHandler(50 * time.Millisecond)
	handler.Register("temporal", func(ctx context.Context) error {
		<-ctx.Done()
		return ctx.Err()
	})
	server := httptest.NewServer(handler.Routes())
	defer server.Close()

	started := time.Now()
	code, _ := get(t, server, "/health/ready")
	assert.Equal(t, http.StatusServiceUnavailable, code)
	assert.Less(t, time.Since(started), time.Second)
}

func TestProbe_ContainerHealthcheck(t *testing.T) {
	up := health.NewHandler(time.Second)
	server := httptest.NewServer(up.Routes())
	defer server.Close()
	assert.NoError(t, health.Probe(context.Background(), server.URL+"/health/ready"))

	up.Register("temporal", func(context.Context) error { return errors.New("down") })
	assert.Error(t, health.Probe(context.Background(), server.URL+"/health/ready"))
	assert.Error(t, health.Probe(context.Background(), "http://127.0.0.1:1/health/ready"))
}
