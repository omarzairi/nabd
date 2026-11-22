package platform

import (
	"context"
	"io"
	"log/slog"
	"strings"

	"go.opentelemetry.io/otel/trace"
)

// NewLogger returns the JSON logger of the platform convention: one line per record with timestamp, level, service,
// trace_id, span_id, correlation_id and message (design spec §11). Tokens, passwords and patient names are never
// logged: only identifiers.
func NewLogger(w io.Writer, service, level string) *slog.Logger {
	var lvl slog.Level
	switch strings.ToLower(level) {
	case "debug":
		lvl = slog.LevelDebug
	case "warn":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	h := slog.NewJSONHandler(w, &slog.HandlerOptions{
		Level: lvl,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			if len(groups) > 0 {
				return a
			}
			switch a.Key {
			case slog.TimeKey:
				a.Key = "timestamp"
				a.Value = slog.StringValue(a.Value.Time().UTC().Format("2006-01-02T15:04:05.000Z07:00"))
			case slog.MessageKey:
				a.Key = "message"
			}
			return a
		},
	})
	return slog.New(&traceHandler{Handler: h}).With("service", service)
}

// traceHandler adds trace_id, span_id and correlation_id to every record.
type traceHandler struct {
	slog.Handler
	hasCorrelation bool
}

func (h *traceHandler) Handle(ctx context.Context, r slog.Record) error {
	sc := trace.SpanContextFromContext(ctx)
	traceID, spanID := "", ""
	if sc.IsValid() {
		traceID, spanID = sc.TraceID().String(), sc.SpanID().String()
	}
	r.AddAttrs(slog.String("trace_id", traceID), slog.String("span_id", spanID))
	if !h.hasCorrelation {
		found := false
		r.Attrs(func(a slog.Attr) bool {
			if a.Key == "correlation_id" {
				found = true
				return false
			}
			return true
		})
		if !found {
			r.AddAttrs(slog.String("correlation_id", ""))
		}
	}
	return h.Handler.Handle(ctx, r)
}

func (h *traceHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	has := h.hasCorrelation
	for _, a := range attrs {
		if a.Key == "correlation_id" {
			has = true
		}
	}
	return &traceHandler{Handler: h.Handler.WithAttrs(attrs), hasCorrelation: has}
}

func (h *traceHandler) WithGroup(name string) slog.Handler {
	return &traceHandler{Handler: h.Handler.WithGroup(name), hasCorrelation: h.hasCorrelation}
}
