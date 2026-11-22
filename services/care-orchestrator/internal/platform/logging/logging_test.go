package logging_test

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel/trace"

	"github.com/nabd/platform/services/care-orchestrator/internal/platform/logging"
)

func TestLogger_WritesThePlatformFieldSet(t *testing.T) {
	var out bytes.Buffer
	logger := logging.New(&out, "care-orchestrator", "info")

	traceID, _ := trace.TraceIDFromHex("4bf92f3577b34da6a3ce929d0e0e4736")
	spanID, _ := trace.SpanIDFromHex("00f067aa0ba902b7")
	ctx := trace.ContextWithSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{
		TraceID: traceID, SpanID: spanID, TraceFlags: trace.FlagsSampled,
	}))
	ctx = logging.WithCorrelationID(ctx, "0190a000-0000-7000-8005-000000000001")

	logger.InfoContext(ctx, "emergency-care workflow started", "alert_id", "0190a000-0000-7000-8005-000000000001")

	var line map[string]any
	require.NoError(t, json.Unmarshal(out.Bytes(), &line))
	assert.Equal(t, "INFO", line["level"])
	assert.Equal(t, "care-orchestrator", line["service"])
	assert.Equal(t, "emergency-care workflow started", line["message"])
	assert.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", line["trace_id"])
	assert.Equal(t, "00f067aa0ba902b7", line["span_id"])
	assert.Equal(t, "0190a000-0000-7000-8005-000000000001", line["correlation_id"])
	assert.Equal(t, "0190a000-0000-7000-8005-000000000001", line["alert_id"])
	_, err := time.Parse(time.RFC3339Nano, line["timestamp"].(string))
	assert.NoError(t, err)
	assert.NotContains(t, line, "msg")
	assert.NotContains(t, line, "time")
}

func TestLogger_FieldsArePresentEvenWithoutTraceOrCorrelation(t *testing.T) {
	var out bytes.Buffer
	logging.New(&out, "care-orchestrator", "info").With("component", "worker").Info("ready")

	var line map[string]any
	require.NoError(t, json.Unmarshal(out.Bytes(), &line))
	for _, field := range []string{"timestamp", "level", "service", "trace_id", "span_id", "correlation_id", "message"} {
		assert.Contains(t, line, field)
	}
	assert.Equal(t, "worker", line["component"])
}

func TestLogger_HonoursTheLevel(t *testing.T) {
	var out bytes.Buffer
	logger := logging.New(&out, "care-orchestrator", "warn")
	logger.Info("ignored")
	assert.Zero(t, out.Len())
	logger.Warn("kept")
	assert.NotZero(t, out.Len())
}
