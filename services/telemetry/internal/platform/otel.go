package platform

import (
	"context"
	"errors"
	"log/slog"

	promclient "github.com/prometheus/client_golang/prometheus"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetricgrpc"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/exporters/prometheus"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/propagation"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"

	"github.com/nabd/platform/services/telemetry/internal/app"
	"github.com/nabd/platform/services/telemetry/internal/domain"
)

// Telemetry holds the OpenTelemetry providers and the Prometheus registry served on /metrics.
type Telemetry struct {
	Registry      *promclient.Registry
	MeterProvider metric.MeterProvider
	shutdown      []func(context.Context) error
}

// SetupOTel configures traces (OTLP gRPC) and metrics (Prometheus pull + OTLP push) from the standard OTEL_* env
// vars. Exporters connect lazily: a missing collector never prevents start-up (it only logs export errors).
func SetupOTel(ctx context.Context, cfg Config, log *slog.Logger) (*Telemetry, error) {
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	otel.SetErrorHandler(otel.ErrorHandlerFunc(func(err error) {
		log.Debug("opentelemetry export error", "error", err.Error())
	}))
	// OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES (compose) override the defaults.
	res, err := resource.New(ctx, resource.WithTelemetrySDK(), resource.WithAttributes(
		attribute.String("service.name", cfg.ServiceName), attribute.String("service.version", cfg.ServiceVersion)),
		resource.WithFromEnv())
	if err != nil {
		res = resource.Default()
	}
	t := &Telemetry{Registry: promclient.NewRegistry()}
	promExporter, err := prometheus.New(prometheus.WithRegisterer(t.Registry))
	if err != nil {
		return nil, err
	}
	readers := []sdkmetric.Option{sdkmetric.WithResource(res), sdkmetric.WithReader(promExporter)}

	if !cfg.OTelDisabled && cfg.OTLPEndpointSet {
		traceExp, err := otlptracegrpc.New(ctx)
		if err != nil {
			return nil, err
		}
		tp := sdktrace.NewTracerProvider(sdktrace.WithBatcher(traceExp), sdktrace.WithResource(res))
		otel.SetTracerProvider(tp)
		t.shutdown = append(t.shutdown, tp.Shutdown)

		metricExp, err := otlpmetricgrpc.New(ctx)
		if err != nil {
			return nil, err
		}
		readers = append(readers, sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metricExp)))
	}
	mp := sdkmetric.NewMeterProvider(readers...)
	otel.SetMeterProvider(mp)
	t.MeterProvider = mp
	t.shutdown = append(t.shutdown, mp.Shutdown)
	return t, nil
}

// Shutdown flushes and stops the providers.
func (t *Telemetry) Shutdown(ctx context.Context) error {
	var errs []error
	for _, f := range t.shutdown {
		errs = append(errs, f(ctx))
	}
	return errors.Join(errs...)
}

// Metrics implements app.Metrics with OpenTelemetry instruments (business metrics of the Grafana dashboards).
type Metrics struct {
	vitals     metric.Int64Counter
	duplicates metric.Int64Counter
	alerts     metric.Int64Counter
	commands   metric.Int64Counter
	sessions   metric.Int64UpDownCounter
	news2      metric.Int64Histogram
}

// NewMetrics creates the instruments.
func NewMetrics(mp metric.MeterProvider) (*Metrics, error) {
	m := mp.Meter("github.com/nabd/platform/services/telemetry")
	var err error
	out := &Metrics{}
	if out.vitals, err = m.Int64Counter("telemetry.vitals.received", metric.WithDescription("Vital-sign samples received")); err != nil {
		return nil, err
	}
	if out.duplicates, err = m.Int64Counter("telemetry.samples.duplicates", metric.WithDescription("Re-sent samples dropped by the idempotent receiver")); err != nil {
		return nil, err
	}
	if out.alerts, err = m.Int64Counter("telemetry.alerts.raised", metric.WithDescription("Clinical alerts raised")); err != nil {
		return nil, err
	}
	if out.commands, err = m.Int64Counter("telemetry.device.commands", metric.WithDescription("Commands sent to devices")); err != nil {
		return nil, err
	}
	if out.sessions, err = m.Int64UpDownCounter("telemetry.device.sessions", metric.WithDescription("Open device sessions")); err != nil {
		return nil, err
	}
	if out.news2, err = m.Int64Histogram("telemetry.news2.score", metric.WithDescription("Complete NEWS2 scores computed"),
		metric.WithExplicitBucketBoundaries(0, 1, 3, 4, 5, 6, 7, 9, 12, 20)); err != nil {
		return nil, err
	}
	return out, nil
}

var _ app.Metrics = (*Metrics)(nil)

func (m *Metrics) VitalReceived(t domain.VitalType) {
	m.vitals.Add(context.Background(), 1, metric.WithAttributes(attribute.String("vital_type", t.String())))
}
func (m *Metrics) DuplicateDropped() { m.duplicates.Add(context.Background(), 1) }
func (m *Metrics) AlertRaised(a domain.Alert) {
	m.alerts.Add(context.Background(), 1, metric.WithAttributes(attribute.String("alert_type", a.Type.String()),
		attribute.String("risk", a.Risk.String())))
}
func (m *Metrics) News2Scored(total int) { m.news2.Record(context.Background(), int64(total)) }
func (m *Metrics) SessionOpened()        { m.sessions.Add(context.Background(), 1) }
func (m *Metrics) SessionClosed()        { m.sessions.Add(context.Background(), -1) }
func (m *Metrics) CommandSent(kind app.CommandKind) {
	m.commands.Add(context.Background(), 1, metric.WithAttributes(attribute.String("command", kind.String())))
}
