package kafka

import (
	"context"
	"crypto/rand"
	"encoding/hex"

	"go.opentelemetry.io/otel/propagation"
)

// HeaderTraceparent is the W3C Trace Context header carried by every event.
const HeaderTraceparent = "traceparent"

// traceContext propagates W3C Trace Context through Kafka headers, whatever the global
// propagator configuration is (the event contract mandates `traceparent`).
var traceContext = propagation.TraceContext{}

// InjectTrace writes the trace context of ctx into the record headers. The event contract makes
// `traceparent` mandatory: when no span is recording (OpenTelemetry disabled) a fresh, unsampled
// trace id is generated so that downstream consumers can still correlate their own spans.
func InjectTrace(ctx context.Context, headers map[string]string) {
	traceContext.Inject(ctx, propagation.MapCarrier(headers))
	if headers[HeaderTraceparent] == "" {
		headers[HeaderTraceparent] = newTraceparent()
	}
}

// ExtractTrace returns a context that continues the trace carried by the record headers.
func ExtractTrace(ctx context.Context, headers map[string]string) context.Context {
	return traceContext.Extract(ctx, propagation.MapCarrier(headers))
}

func newTraceparent() string {
	var ids [24]byte
	if _, err := rand.Read(ids[:]); err != nil {
		// crypto/rand never fails on supported platforms; keep a syntactically valid value anyway.
		ids = [24]byte{0: 1, 16: 1}
	}
	return "00-" + hex.EncodeToString(ids[:16]) + "-" + hex.EncodeToString(ids[16:]) + "-00"
}
