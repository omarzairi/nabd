"""Kafka adapters (confluent-kafka, see docs/adr-001-kafka-client.md) of the anomaly pipeline.

- `VitalsConsumerWorker`: *Polling Consumer* on `nabd.telemetry.vitals.v1` (group `ai-copilot`) in a dedicated
  thread; offsets committed only after processing (at-least-once, the service deduplicates on `ce_id`); bounded
  retries then *Dead Letter Channel* `nabd.telemetry.vitals.v1.dlq.ai-copilot` with the `dlq_*` headers.
- `KafkaAnomalyPublisher`: idempotent producer (`acks=all`) of `nabd.ai.anomalies.v1`, key = patientId.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from confluent_kafka import Consumer, Message, Producer
from opentelemetry import context as otel_context
from opentelemetry import propagate, trace

from app.anomaly.events import CONSUMER_GROUP, DLQ_TOPIC, VITALS_TOPIC, OutboundEvent, iso_utc
from app.anomaly.service import AnomalyDetectionService, PoisonMessageError, VitalsEnvelope

_log = logging.getLogger(__name__)
_tracer = trace.get_tracer("ai-copilot.anomaly")
PROBE_INTERVAL_SECONDS = 10.0


_LIBRDKAFKA_LOGGER = logging.getLogger("librdkafka")  # librdkafka logs go through the JSON formatter, not stderr


def producer_config(bootstrap: str) -> dict[str, Any]:
    return {
        "bootstrap.servers": bootstrap,
        "client.id": "ai-copilot",
        "acks": "all",
        "enable.idempotence": True,
        "linger.ms": 5,
        "logger": _LIBRDKAFKA_LOGGER,
    }


def consumer_config(bootstrap: str, group_id: str, on_error: Callable[[Any], None]) -> dict[str, Any]:
    return {
        "bootstrap.servers": bootstrap,
        "group.id": group_id,
        "client.id": "ai-copilot",
        "enable.auto.commit": False,
        # Live stream: a brand-new group starts with current data (no replay of old batches).
        "auto.offset.reset": "latest",
        "error_cb": on_error,
        "logger": _LIBRDKAFKA_LOGGER,
    }


HeaderValue = str | bytes | None
HeaderList = list[tuple[str, HeaderValue]]


def _header_list(headers: dict[str, HeaderValue] | HeaderList | None) -> HeaderList:
    if headers is None:
        return []
    return list(headers.items()) if isinstance(headers, dict) else list(headers)


def _header_map(headers: dict[str, HeaderValue] | HeaderList | None) -> dict[str, str]:
    result: dict[str, str] = {}
    for name, value in _header_list(headers):
        if value is None:
            continue
        result[name.lower()] = value.decode("utf-8", "replace") if isinstance(value, bytes) else value
    return result


class KafkaAnomalyPublisher:
    def __init__(self, producer: Producer) -> None:
        self._producer = producer

    def publish(self, event: OutboundEvent) -> None:
        self._producer.produce(
            event.topic,
            value=event.value,
            key=event.key.encode("utf-8"),
            headers=list(event.headers),
            on_delivery=_report_delivery,
        )
        self._producer.poll(0)


def _report_delivery(error: Any, _message: Any) -> None:
    if error is not None:
        _log.error("échec de publication d'une pré-alerte", extra={"kafka_error": str(error)})


class VitalsConsumerWorker:
    """Background worker owning the consumer thread; `start()`/`stop()` are called by the app lifespan."""

    name = "kafka"
    critical = True

    def __init__(
        self,
        *,
        consumer_factory: Callable[[Callable[[Any], None]], Consumer],
        producer: Producer,
        service: AnomalyDetectionService,
        max_attempts: int = 3,
        retry_backoff_seconds: float = 0.2,
    ) -> None:
        self._consumer_factory = consumer_factory
        self._producer = producer
        self._service = service
        self._max_attempts = max_attempts
        self._backoff = retry_backoff_seconds
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._healthy = False
        self._last_probe_ok = 0.0

    # ------------------------------------------------------------------------------------------------- health
    def is_up(self) -> bool:
        """Ready when the broker answered a metadata request recently (a silent `poll()` proves nothing)."""
        return self._healthy and time.monotonic() - self._last_probe_ok < PROBE_INTERVAL_SECONDS * 3

    def probe(self, consumer: Consumer) -> None:
        try:
            consumer.list_topics(topic=VITALS_TOPIC, timeout=2.0)
        except Exception as error:
            self._healthy = False
            _log.warning("courtier Kafka injoignable", extra={"kafka_error": str(error)})
        else:
            self._healthy, self._last_probe_ok = True, time.monotonic()

    def _on_client_error(self, error: Any) -> None:
        self._healthy = False
        _log.warning("erreur du client Kafka", extra={"kafka_error": str(error)})

    # ------------------------------------------------------------------------------------------------- lifecycle
    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="vitals-consumer", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=10.0)
        self._producer.flush(5.0)

    def _run(self) -> None:
        consumer = self._consumer_factory(self._on_client_error)
        consumer.subscribe([VITALS_TOPIC])
        next_probe = 0.0
        try:
            while not self._stop.is_set():
                if time.monotonic() >= next_probe:
                    self.probe(consumer)
                    next_probe = time.monotonic() + PROBE_INTERVAL_SECONDS
                message = consumer.poll(1.0)
                if message is None:
                    continue
                if message.error() is not None:
                    _log.warning("message Kafka en erreur", extra={"kafka_error": str(message.error())})
                    continue
                self.process(message)
                consumer.commit(message=message, asynchronous=True)
        except Exception:
            _log.exception("arrêt inattendu du consommateur de constantes")
            self._healthy = False
        finally:
            consumer.close()

    # ------------------------------------------------------------------------------------------------- per record
    def process(self, message: Message) -> None:
        """Handle one record with bounded retries; after the last failure, move it to the dead-letter topic."""
        headers = _header_map(message.headers())
        envelope = VitalsEnvelope(
            ce_id=headers.get("ce_id"),
            ce_type=headers.get("ce_type"),
            key=(message.key() or b"").decode("utf-8", "replace") or None,
            traceparent=headers.get("traceparent"),
            payload=message.value() or b"",
        )
        parent = propagate.extract({"traceparent": envelope.traceparent} if envelope.traceparent else {})
        token = otel_context.attach(parent)
        try:
            with _tracer.start_as_current_span(f"{VITALS_TOPIC} process", kind=trace.SpanKind.CONSUMER):
                last_error: Exception | None = None
                for attempt in range(1, self._max_attempts + 1):
                    try:
                        self._service.handle(envelope)
                        return
                    except PoisonMessageError as error:  # retrying cannot help: dead-letter it at once
                        self._dead_letter(message, error, attempts=attempt)
                        self._service.discard_pending(envelope.ce_id)
                        return
                    except Exception as error:
                        last_error = error
                        if attempt < self._max_attempts:
                            time.sleep(self._backoff * attempt)
                self._dead_letter(message, last_error, attempts=self._max_attempts)
                self._service.discard_pending(envelope.ce_id)
        finally:
            otel_context.detach(token)

    def _dead_letter(self, message: Message, error: Exception | None, *, attempts: int) -> None:
        reason = f"{type(error).__name__}: {error}" if error else "inconnu"
        headers = _header_list(message.headers())
        headers += [
            ("dlq_original_topic", (message.topic() or VITALS_TOPIC).encode()),
            ("dlq_consumer", CONSUMER_GROUP.encode()),
            ("dlq_reason", reason[:500].encode("utf-8")),
            ("dlq_attempts", str(attempts).encode()),
            ("dlq_failed_at", iso_utc(datetime.now(UTC)).encode()),
        ]
        self._producer.produce(DLQ_TOPIC, value=message.value(), key=message.key(), headers=headers)
        self._producer.poll(0)
        _log.error("lot de constantes déplacé en DLQ", extra={"dlq_topic": DLQ_TOPIC, "reason": reason[:200]})
