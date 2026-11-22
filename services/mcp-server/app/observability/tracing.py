"""OpenTelemetry setup from the standard `OTEL_*` environment variables.

A missing collector never crashes the service: the OTLP exporter retries in the background and drops spans.
"""

from __future__ import annotations

import logging
import os
import secrets

from opentelemetry import propagate, trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

_log = logging.getLogger(__name__)


def configure_tracing(service_name: str) -> TracerProvider | None:
    """Install a global tracer provider exporting OTLP; returns None when the SDK is disabled."""
    if os.environ.get("OTEL_SDK_DISABLED", "false").strip().lower() == "true":
        return None
    provider = TracerProvider(resource=Resource.create({"service.name": service_name}))
    try:
        from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter

        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    except Exception:  # an exporter misconfiguration must not stop the service
        _log.warning("export OTLP indisponible ; traces conservées localement uniquement", exc_info=True)
    trace.set_tracer_provider(provider)
    return provider


def current_traceparent() -> str:
    """W3C `traceparent` of the current span, or a fresh root context when there is none."""
    carrier: dict[str, str] = {}
    propagate.inject(carrier)
    value = carrier.get("traceparent")
    if value:
        return value
    return f"00-{secrets.token_hex(16)}-{secrets.token_hex(8)}-01"
