//! JSON logs of the platform convention (timestamp, level, service, trace_id, span_id, correlation_id, message)
//! and OpenTelemetry traces exported over OTLP gRPC when configured (a missing collector never stops the service).

use std::fmt::Write as _;
use std::io::Write as _;

use opentelemetry::trace::{TraceContextExt, TracerProvider as _};
use opentelemetry_sdk::Resource;
use opentelemetry_sdk::trace::SdkTracerProvider;
use serde_json::{Map, Value};
use tracing::field::{Field, Visit};
use tracing::{Event, Subscriber};
use tracing_opentelemetry::OpenTelemetrySpanExt;
use tracing_subscriber::EnvFilter;
use tracing_subscriber::Layer;
use tracing_subscriber::layer::{Context, SubscriberExt};
use tracing_subscriber::registry::LookupSpan;
use tracing_subscriber::util::SubscriberInitExt;

#[derive(Default)]
struct Fields(Map<String, Value>);

impl Visit for Fields {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        let mut s = String::new();
        let _ = write!(s, "{value:?}");
        self.0.insert(field.name().to_string(), Value::String(s));
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        self.0.insert(field.name().to_string(), Value::String(value.to_string()));
    }
    fn record_i64(&mut self, field: &Field, value: i64) {
        self.0.insert(field.name().to_string(), Value::from(value));
    }
    fn record_u64(&mut self, field: &Field, value: u64) {
        self.0.insert(field.name().to_string(), Value::from(value));
    }
    fn record_bool(&mut self, field: &Field, value: bool) {
        self.0.insert(field.name().to_string(), Value::from(value));
    }
    fn record_f64(&mut self, field: &Field, value: f64) {
        self.0.insert(field.name().to_string(), Value::from(value));
    }
}

/// Formats one event as a JSON line (public for tests).
pub fn format_event(
    service: &str,
    level: &str,
    mut fields: Map<String, Value>,
    trace: Option<(String, String)>,
) -> String {
    let message = fields.remove("message").unwrap_or(Value::String(String::new()));
    let correlation = fields.remove("correlation_id").unwrap_or(Value::String(String::new()));
    let (trace_id, span_id) = trace.unwrap_or_default();
    let mut line = Map::new();
    line.insert("timestamp".into(), Value::String(chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()));
    line.insert("level".into(), Value::String(level.to_string()));
    line.insert("service".into(), Value::String(service.to_string()));
    line.insert("trace_id".into(), Value::String(trace_id));
    line.insert("span_id".into(), Value::String(span_id));
    line.insert("correlation_id".into(), correlation);
    line.insert("message".into(), message);
    line.extend(fields);
    Value::Object(line).to_string()
}

/// tracing layer writing the platform JSON lines on stdout.
struct JsonLines {
    service: String,
}

impl<S: Subscriber + for<'a> LookupSpan<'a>> Layer<S> for JsonLines {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let mut fields = Fields::default();
        event.record(&mut fields);
        let context = tracing::Span::current().context();
        let span = context.span();
        let sc = span.span_context();
        let trace = sc.is_valid().then(|| (sc.trace_id().to_string(), sc.span_id().to_string()));
        let line = format_event(&self.service, event.metadata().level().as_str(), fields.0, trace);
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{line}");
    }
}

/// Handle flushing the traces at shutdown.
pub struct Telemetry {
    provider: Option<SdkTracerProvider>,
}

impl Telemetry {
    /// Flushes and stops the exporter.
    pub fn shutdown(self) {
        if let Some(p) = self.provider {
            let _ = p.shutdown();
        }
    }
}

/// Installs the logger and, when OTEL_EXPORTER_OTLP_ENDPOINT is set and OTEL_SDK_DISABLED is not true, the OTLP
/// trace exporter (lazy gRPC channel). Must run inside the Tokio runtime.
pub fn init(service: &str, level: &str) -> Telemetry {
    let filter = EnvFilter::try_new(format!("{level},h2=warn,hyper=warn,tower=warn,tonic=warn,reqwest=warn"))
        .unwrap_or_else(|_| EnvFilter::new("info"));
    let disabled = std::env::var("OTEL_SDK_DISABLED").is_ok_and(|v| v.eq_ignore_ascii_case("true"));
    let endpoint = std::env::var("OTEL_EXPORTER_OTLP_ENDPOINT").is_ok_and(|v| !v.trim().is_empty());
    let provider = if !disabled && endpoint {
        opentelemetry_otlp::SpanExporter::builder().with_tonic().build().ok().map(|exporter| {
            SdkTracerProvider::builder()
                .with_batch_exporter(exporter)
                .with_resource(Resource::builder().with_service_name(service.to_string()).build())
                .build()
        })
    } else {
        None
    };
    opentelemetry::global::set_text_map_propagator(opentelemetry_sdk::propagation::TraceContextPropagator::new());
    let registry = tracing_subscriber::registry().with(filter).with(JsonLines { service: service.to_string() });
    match &provider {
        Some(p) => {
            opentelemetry::global::set_tracer_provider(p.clone());
            let otel = tracing_opentelemetry::layer().with_tracer(p.tracer("device-simulator"));
            let _ = registry.with(otel).try_init();
        }
        None => {
            let _ = registry.try_init();
        }
    }
    Telemetry { provider }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_lines_follow_the_platform_convention() {
        let mut fields = Map::new();
        fields.insert("message".into(), Value::String("device connected to telemetry".into()));
        fields.insert("device_id".into(), Value::String("NBD-DEV-0001".into()));
        let line = format_event("device-simulator", "INFO", fields, None);
        let v: Value = serde_json::from_str(&line).unwrap();
        for key in ["timestamp", "level", "service", "trace_id", "span_id", "correlation_id", "message"] {
            assert!(v.get(key).is_some(), "missing {key} in {line}");
        }
        assert_eq!(v["service"], "device-simulator");
        assert_eq!(v["message"], "device connected to telemetry");
        assert_eq!(v["device_id"], "NBD-DEV-0001");
    }
}
