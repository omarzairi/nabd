"""CloudEvents 1.0 (Kafka binary mode) codec for the pre-alert `tn.nabd.ai.anomaly.detected.v1`."""

from __future__ import annotations

import json
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from opentelemetry import propagate, trace

from app.anomaly.detector import AnomalyFinding

VITALS_TOPIC = "nabd.telemetry.vitals.v1"
VITALS_CE_TYPE = "tn.nabd.telemetry.vitals.batch.v1"
ANOMALY_TOPIC = "nabd.ai.anomalies.v1"
ANOMALY_CE_TYPE = "tn.nabd.ai.anomaly.detected.v1"
CE_SOURCE = "/nabd/ai-copilot"
CONSUMER_GROUP = "ai-copilot"
DLQ_TOPIC = f"{VITALS_TOPIC}.dlq.{CONSUMER_GROUP}"

_TRACEPARENT = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")
_DEVICE_ID = re.compile(r"^NBD-DEV-[0-9]{4}$")


@dataclass(frozen=True)
class OutboundEvent:
    topic: str
    key: str
    value: bytes
    headers: list[tuple[str, str | bytes | None]]


def iso_utc(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def outbound_traceparent(parent: str | None) -> str:
    """Trace context of the produced event: the current span if any, else a child of the consumed batch's trace,
    else a new root — always a valid W3C `traceparent`."""
    if trace.get_current_span().get_span_context().is_valid:
        carrier: dict[str, str] = {}
        propagate.inject(carrier)
        if "traceparent" in carrier:
            return carrier["traceparent"]
    match = _TRACEPARENT.match(parent or "")
    if match:
        return f"00-{match.group(1)}-{secrets.token_hex(8)}-{match.group(3)}"
    return f"00-{secrets.token_hex(16)}-{secrets.token_hex(8)}-01"


def anomaly_event(
    finding: AnomalyFinding,
    *,
    patient_id: str,
    device_id: str | None,
    parent_traceparent: str | None,
    now: datetime | None = None,
) -> OutboundEvent:
    detected_at = now or datetime.now(UTC)
    payload: dict[str, Any] = {
        "anomalyId": str(uuid.uuid7()),
        "patientId": patient_id,
        "detector": finding.detector,
        "score": finding.score,
        "severity": finding.severity,
        "vitalTypes": list(finding.vital_types),
        "windowStart": iso_utc(finding.window_start),
        "windowEnd": iso_utc(finding.window_end),
        "explanation": finding.explanation,
        "decisional": False,
        "detectedAt": iso_utc(detected_at),
    }
    if device_id and _DEVICE_ID.match(device_id):
        payload["deviceId"] = device_id
    event_id = str(uuid.uuid7())
    headers = {
        "ce_specversion": "1.0",
        "ce_id": event_id,
        "ce_source": CE_SOURCE,
        "ce_type": ANOMALY_CE_TYPE,
        "ce_time": iso_utc(detected_at),
        "ce_subject": patient_id,
        "content-type": "application/json",
        "traceparent": outbound_traceparent(parent_traceparent),
        # A pre-alert is a root event: its correlation id is its own ce_id (AsyncAPI conventions).
        "correlationid": event_id,
    }
    return OutboundEvent(
        topic=ANOMALY_TOPIC,
        key=patient_id,
        value=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=[(name, value.encode("utf-8")) for name, value in headers.items()],
    )
