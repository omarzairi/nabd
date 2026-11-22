"""Kafka adapter policy without a broker: retries, dead-letter channel, header mapping, publisher."""

from __future__ import annotations

from typing import Any

from app.anomaly.events import DLQ_TOPIC, OutboundEvent
from app.anomaly.kafka_adapter import KafkaAnomalyPublisher, VitalsConsumerWorker
from app.anomaly.service import PoisonMessageError, VitalsEnvelope


class FakeMessage:
    def __init__(self, value: bytes, headers: list[tuple[str, bytes]]) -> None:
        self._value = value
        self._headers = headers

    def error(self) -> None:
        return None

    def value(self) -> bytes:
        return self._value

    def key(self) -> bytes:
        return b"0190a000-0000-7000-8000-000000000001"

    def headers(self) -> list[tuple[str, bytes]]:
        return self._headers

    def topic(self) -> str:
        return "nabd.telemetry.vitals.v1"


class FakeProducer:
    def __init__(self) -> None:
        self.produced: list[dict[str, Any]] = []

    def produce(self, topic: str, value: bytes | None = None, key: bytes | str | None = None, **kwargs: Any) -> None:
        self.produced.append({"topic": topic, "value": value, "key": key, **kwargs})

    def poll(self, timeout: float = 0) -> int:
        return 0

    def flush(self, timeout: float = 0) -> int:
        return 0


class FlakyService:
    """Fails `failures` times, then succeeds."""

    def __init__(self, failures: int) -> None:
        self.failures = failures
        self.calls: list[VitalsEnvelope] = []
        self.discarded: list[str | None] = []

    def discard_pending(self, event_id: str | None) -> None:
        self.discarded.append(event_id)

    def handle(self, envelope: VitalsEnvelope) -> bool:
        self.calls.append(envelope)
        if len(self.calls) <= self.failures:
            raise RuntimeError("panne transitoire")
        return True


HEADERS = [
    ("ce_id", b"0190a000-0000-7000-8008-000000000001"),
    ("ce_type", b"tn.nabd.telemetry.vitals.batch.v1"),
    ("traceparent", b"00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"),
]


def _worker(service: FlakyService, producer: FakeProducer) -> VitalsConsumerWorker:
    return VitalsConsumerWorker(
        consumer_factory=lambda _: None,  # type: ignore[arg-type,return-value]
        producer=producer,  # type: ignore[arg-type]
        service=service,  # type: ignore[arg-type]
        retry_backoff_seconds=0.0,
    )


def test_transient_failures_are_retried_and_headers_are_mapped() -> None:
    service, producer = FlakyService(failures=2), FakeProducer()
    _worker(service, producer).process(FakeMessage(b"batch", HEADERS))  # type: ignore[arg-type]
    assert len(service.calls) == 3
    envelope = service.calls[0]
    assert envelope.ce_id == "0190a000-0000-7000-8008-000000000001"
    assert envelope.ce_type == "tn.nabd.telemetry.vitals.batch.v1"
    assert envelope.key == "0190a000-0000-7000-8000-000000000001"
    assert envelope.payload == b"batch"
    assert producer.produced == []


def test_after_three_failures_the_record_goes_to_the_dead_letter_topic() -> None:
    service, producer = FlakyService(failures=99), FakeProducer()
    _worker(service, producer).process(FakeMessage(b"batch", HEADERS))  # type: ignore[arg-type]
    assert len(service.calls) == 3
    [dead] = producer.produced
    assert dead["topic"] == DLQ_TOPIC == "nabd.telemetry.vitals.v1.dlq.ai-copilot"
    assert dead["value"] == b"batch"
    headers = dict(dead["headers"])
    assert headers["ce_id"] == b"0190a000-0000-7000-8008-000000000001", "original headers are kept"
    assert headers["dlq_original_topic"] == b"nabd.telemetry.vitals.v1"
    assert headers["dlq_consumer"] == b"ai-copilot"
    assert headers["dlq_attempts"] == b"3"
    assert service.discarded == ["0190a000-0000-7000-8008-000000000001"], "no outcome kept for a dead letter"
    assert headers["dlq_reason"].startswith(b"RuntimeError")
    assert b"dlq_failed_at" in [name.encode() for name in headers]


class PoisonService:
    def __init__(self) -> None:
        self.calls = 0

    def handle(self, envelope: VitalsEnvelope) -> bool:
        self.calls += 1
        raise PoisonMessageError("illisible")

    def discard_pending(self, event_id: str | None) -> None:
        return None


def test_a_poison_message_goes_to_the_dead_letter_topic_without_retries() -> None:
    service, producer = PoisonService(), FakeProducer()
    _worker(service, producer).process(FakeMessage(b"\xff", HEADERS))  # type: ignore[arg-type]
    assert service.calls == 1
    [dead] = producer.produced
    assert dict(dead["headers"])["dlq_attempts"] == b"1"


class MetadataConsumer:
    def __init__(self, reachable: bool) -> None:
        self.reachable = reachable

    def list_topics(self, topic: str | None = None, timeout: float = -1) -> object:
        if not self.reachable:
            raise RuntimeError("KafkaError{code=_TRANSPORT}")
        return object()


def test_readiness_follows_the_broker_metadata_probe() -> None:
    worker = _worker(FlakyService(failures=0), FakeProducer())
    assert not worker.is_up(), "not ready before the first successful probe"
    worker.probe(MetadataConsumer(reachable=True))  # type: ignore[arg-type]
    assert worker.is_up()
    worker.probe(MetadataConsumer(reachable=False))  # type: ignore[arg-type]
    assert not worker.is_up()


def test_publisher_sends_binary_cloudevents_keyed_by_patient() -> None:
    producer = FakeProducer()
    event = OutboundEvent(topic="nabd.ai.anomalies.v1", key="p-1", value=b"{}", headers=[("ce_id", b"1")])
    KafkaAnomalyPublisher(producer).publish(event)  # type: ignore[arg-type]
    [sent] = producer.produced
    assert sent["topic"] == "nabd.ai.anomalies.v1"
    assert sent["key"] == b"p-1"
    assert sent["headers"] == [("ce_id", b"1")]
