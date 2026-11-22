"""Application service: protobuf batches in, schema-valid CloudEvents out; idempotent on `ce_id`."""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from google.protobuf.timestamp_pb2 import Timestamp
from jsonschema import Draft7Validator
from referencing import Registry, Resource

from app.anomaly.detector import AnomalyFinding, DetectorConfig, Observation
from app.anomaly.events import ANOMALY_CE_TYPE, ANOMALY_TOPIC, VITALS_CE_TYPE, OutboundEvent
from app.anomaly.proto import telemetry_pb2, vitals_event_pb2
from app.anomaly.service import AnomalyDetectionService, PoisonMessageError, VitalsEnvelope
from tests.conftest import REPO_ROOT
from tests.vitals_series import observations

SCHEMAS = REPO_ROOT / "contracts" / "jsonschema"
LOINC = {
    "HEART_RATE": ("8867-4", "/min"),
    "RESPIRATORY_RATE": ("9279-1", "/min"),
    "SPO2": ("59408-5", "%"),
    "SYSTOLIC_BP": ("8480-6", "mm[Hg]"),
    "DIASTOLIC_BP": ("8462-4", "mm[Hg]"),
    "TEMPERATURE": ("8310-5", "Cel"),
    "BLOOD_GLUCOSE": ("41653-7", "mg/dL"),
}
TRACEPARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"


def anomaly_validator() -> Draft7Validator:
    common = json.loads((SCHEMAS / "common.schema.json").read_text(encoding="utf-8"))
    schema = json.loads((SCHEMAS / "ai.anomaly.detected.v1.schema.json").read_text(encoding="utf-8"))
    registry = Registry().with_resources(
        [(common["$id"], Resource.from_contents(common)), (schema["$id"], Resource.from_contents(schema))]
    )
    return Draft7Validator(schema, registry=registry, format_checker=Draft7Validator.FORMAT_CHECKER)


def to_batch(observation: Observation) -> bytes:
    start, end = Timestamp(), Timestamp()
    start.FromDatetime(observation.window_start)
    end.FromDatetime(observation.window_end)
    batch = vitals_event_pb2.VitalsBatchEvent(
        batch_id=str(uuid.uuid4()),
        patient_id=observation.patient_id,
        device_id=observation.device_id or "",
        window_start=start,
        window_end=end,
    )
    for sequence, reading in enumerate(observation.readings):
        sample = batch.samples.add()
        sample.patient_id = observation.patient_id
        sample.device_id = observation.device_id or ""
        sample.effective_at.CopyFrom(end)
        sample.type = getattr(telemetry_pb2, f"VITAL_TYPE_{reading.vital_type}")
        sample.loinc_code, sample.unit = LOINC[reading.vital_type]
        sample.value = reading.value
        sample.sequence = sequence
    return batch.SerializeToString()


def envelopes(**series: Any) -> Iterator[VitalsEnvelope]:
    for observation in observations(400, **series):
        yield VitalsEnvelope(
            ce_id=str(uuid.uuid4()),
            ce_type=VITALS_CE_TYPE,
            key=observation.patient_id,
            traceparent=TRACEPARENT,
            payload=to_batch(observation),
        )


class RecordingPublisher:
    def __init__(self) -> None:
        self.events: list[OutboundEvent] = []

    def publish(self, event: OutboundEvent) -> None:
        self.events.append(event)


@pytest.fixture
def publisher() -> RecordingPublisher:
    return RecordingPublisher()


def test_drift_produces_schema_valid_cloudevents(publisher: RecordingPublisher) -> None:
    service = AnomalyDetectionService(publisher, DetectorConfig())
    for envelope in envelopes(seed=2, drift_from=200):
        service.handle(envelope)

    assert publisher.events, "the drift must be published"
    validator = anomaly_validator()
    for event in publisher.events:
        payload = json.loads(event.value)
        assert not list(validator.iter_errors(payload)), list(validator.iter_errors(payload))
        assert payload["decisional"] is False
        headers = {name: value.decode() for name, value in event.headers if isinstance(value, bytes)}
        assert event.topic == ANOMALY_TOPIC
        assert event.key == payload["patientId"] == headers["ce_subject"]
        assert headers["ce_specversion"] == "1.0"
        assert headers["ce_type"] == ANOMALY_CE_TYPE
        assert headers["ce_source"] == "/nabd/ai-copilot"
        assert headers["content-type"] == "application/json"
        assert headers["correlationid"] == headers["ce_id"], "a pre-alert is a root event"
        assert uuid.UUID(headers["ce_id"]).version == 7
        assert re.fullmatch(r"00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}", headers["traceparent"])
        assert headers["traceparent"].split("-")[1] == TRACEPARENT.split("-")[1], "same trace as the batch"


def test_normal_stream_publishes_nothing(publisher: RecordingPublisher) -> None:
    service = AnomalyDetectionService(publisher, DetectorConfig())
    for envelope in envelopes(seed=5):
        service.handle(envelope)
    assert publisher.events == []


def test_redelivered_batches_are_processed_once(publisher: RecordingPublisher) -> None:
    service = AnomalyDetectionService(publisher, DetectorConfig(warmup=1, persistence=1))
    envelope = next(envelopes(seed=1))
    assert service.handle(envelope) is True
    assert service.handle(envelope) is False


def test_other_event_types_are_ignored(publisher: RecordingPublisher) -> None:
    service = AnomalyDetectionService(publisher, DetectorConfig())
    envelope = next(envelopes(seed=1))
    other = VitalsEnvelope(ce_id="x", ce_type="tn.nabd.other.v1", key=envelope.key, traceparent=None, payload=b"")
    assert service.handle(other) is False


class AlwaysAnomalous:
    def __init__(self) -> None:
        self.observed = 0

    def observe(self, observation: Observation) -> AnomalyFinding:
        self.observed += 1
        return AnomalyFinding(0.9, "WATCH", ("HEART_RATE",), observation.window_start, observation.window_end, "x")


class FailingOncePublisher(RecordingPublisher):
    def __init__(self) -> None:
        super().__init__()
        self.failures = 1

    def publish(self, event: OutboundEvent) -> None:
        if self.failures:
            self.failures -= 1
            raise RuntimeError("courtier indisponible")
        super().publish(event)


def test_a_publish_retry_does_not_observe_the_batch_twice() -> None:
    detector, publisher = AlwaysAnomalous(), FailingOncePublisher()
    service = AnomalyDetectionService(publisher, DetectorConfig(), detector_factory=lambda: detector)
    envelope = next(envelopes(seed=1))
    with pytest.raises(RuntimeError):
        service.handle(envelope)
    assert service.handle(envelope) is True, "the retry publishes the pending pre-alert"
    assert service.handle(envelope) is False, "then the batch is a duplicate"
    assert detector.observed == 1
    assert len(publisher.events) == 1


def test_a_dead_lettered_batch_leaves_no_pending_outcome() -> None:
    publisher = FailingOncePublisher()
    service = AnomalyDetectionService(publisher, DetectorConfig(), detector_factory=AlwaysAnomalous)
    envelope = next(envelopes(seed=1))
    with pytest.raises(RuntimeError):
        service.handle(envelope)
    assert service.pending_count == 1
    service.discard_pending(envelope.ce_id)
    assert service.pending_count == 0


def test_undecodable_payload_is_a_poison_message(publisher: RecordingPublisher) -> None:
    service = AnomalyDetectionService(publisher, DetectorConfig())
    poison = VitalsEnvelope(
        ce_id=str(uuid.uuid4()), ce_type=VITALS_CE_TYPE, key="k", traceparent=None, payload=b"\xff\xff\xff"
    )
    with pytest.raises(PoisonMessageError):
        service.handle(poison)
