"""Application service of the anomaly pipeline: decode a vitals batch, run the patient's detector, publish.

Patterns: *Idempotent Receiver* (deduplication on `ce_id`, at-least-once delivery), *Event-Driven Consumer*;
detectors are kept per patient in a bounded LRU map.
"""

from __future__ import annotations

import logging
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC
from typing import Protocol

from google.protobuf.message import DecodeError

from app.anomaly.detector import AnomalyFinding, DetectorConfig, Observation, PatientAnomalyDetector, VitalReading
from app.anomaly.events import VITALS_CE_TYPE, OutboundEvent, anomaly_event
from app.anomaly.proto import telemetry_pb2, vitals_event_pb2

_log = logging.getLogger(__name__)


class PoisonMessageError(Exception):
    """The message cannot be processed whatever the number of attempts (e.g. undecodable payload)."""


class Detector(Protocol):
    def observe(self, observation: Observation) -> AnomalyFinding | None: ...


class AnomalyPublisher(Protocol):
    def publish(self, event: OutboundEvent) -> None: ...


@dataclass(frozen=True)
class VitalsEnvelope:
    """A consumed Kafka record, transport-agnostic (CloudEvents binary mode)."""

    ce_id: str | None
    ce_type: str | None
    key: str | None
    traceparent: str | None
    payload: bytes


class AnomalyDetectionService:
    def __init__(
        self,
        publisher: AnomalyPublisher,
        config: DetectorConfig,
        *,
        max_patients: int = 100,
        dedupe_capacity: int = 50_000,
        detector_factory: Callable[[], Detector] | None = None,
    ) -> None:
        self._publisher = publisher
        self._config = config
        self._max_patients = max_patients
        self._dedupe_capacity = dedupe_capacity
        self._detector_factory: Callable[[], Detector] = detector_factory or (lambda: PatientAnomalyDetector(config))
        self._detectors: OrderedDict[str, Detector] = OrderedDict()
        # Outcome of a batch whose publication failed: a redelivery publishes it without observing again
        # (the detector is stateful — observing twice would skew the patient's baseline).
        self._pending: dict[str, OutboundEvent | None] = {}
        self._seen: OrderedDict[str, None] = OrderedDict()

    def handle(self, envelope: VitalsEnvelope) -> bool:
        """Process one record; returns False when it was skipped (other type or duplicate)."""
        if envelope.ce_type is not None and envelope.ce_type != VITALS_CE_TYPE:
            return False  # tolerant reader: unknown event types are skipped
        try:
            batch = vitals_event_pb2.VitalsBatchEvent.FromString(envelope.payload)
        except DecodeError as error:
            raise PoisonMessageError("lot de constantes illisible (protobuf)") from error
        event_id = envelope.ce_id or batch.batch_id
        if event_id in self._seen:
            return False
        if event_id not in self._pending:
            self._pending[event_id] = self._decide(batch, envelope.traceparent)
        event = self._pending[event_id]
        if event is not None:
            self._publisher.publish(event)  # may raise: the outcome stays pending for the retry
            _log.info("pré-alerte IA publiée", extra={"ce_type": "tn.nabd.ai.anomaly.detected.v1"})
        del self._pending[event_id]
        self._remember(event_id)
        return True

    @property
    def pending_count(self) -> int:
        return len(self._pending)

    def discard_pending(self, event_id: str | None) -> None:
        """Forget the outcome of a batch moved to the dead-letter topic (it will not be retried here)."""
        if event_id is not None:
            self._pending.pop(event_id, None)

    def _decide(self, batch: vitals_event_pb2.VitalsBatchEvent, traceparent: str | None) -> OutboundEvent | None:
        observation = _to_observation(batch)
        if observation is None:
            return None
        finding = self._detector(observation.patient_id).observe(observation)
        if finding is None:
            return None
        return anomaly_event(
            finding,
            patient_id=observation.patient_id,
            device_id=observation.device_id,
            parent_traceparent=traceparent,
        )

    def _detector(self, patient_id: str) -> Detector:
        detector = self._detectors.get(patient_id)
        if detector is None:
            detector = self._detector_factory()
            self._detectors[patient_id] = detector
            if len(self._detectors) > self._max_patients:
                self._detectors.popitem(last=False)
        else:
            self._detectors.move_to_end(patient_id)
        return detector

    def _remember(self, event_id: str) -> None:
        self._seen[event_id] = None
        if len(self._seen) > self._dedupe_capacity:
            self._seen.popitem(last=False)


def _to_observation(batch: vitals_event_pb2.VitalsBatchEvent) -> Observation | None:
    if not batch.patient_id or not batch.samples:
        return None
    readings = tuple(
        VitalReading(telemetry_pb2.VitalType.Name(sample.type).removeprefix("VITAL_TYPE_"), sample.value)
        for sample in batch.samples
        if sample.type != telemetry_pb2.VITAL_TYPE_UNSPECIFIED
    )
    return Observation(
        patient_id=batch.patient_id,
        device_id=batch.device_id or None,
        window_start=batch.window_start.ToDatetime(tzinfo=UTC),
        window_end=batch.window_end.ToDatetime(tzinfo=UTC),
        readings=readings,
    )
