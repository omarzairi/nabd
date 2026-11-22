"""Container phase: real Kafka broker (`KAFKA_BOOTSTRAP`, topics created by platform/kafka/create-topics.sh).

Run: `uv run pytest -m integration` with the compose stack up (`docker compose up -d kafka kafka-init`).
"""

from __future__ import annotations

import json
import os
import time
import uuid

import pytest
from confluent_kafka import Consumer, Producer

from app.anomaly.detector import DetectorConfig
from app.anomaly.events import ANOMALY_TOPIC, VITALS_CE_TYPE, VITALS_TOPIC
from app.anomaly.kafka_adapter import (
    KafkaAnomalyPublisher,
    VitalsConsumerWorker,
    consumer_config,
    producer_config,
)
from app.anomaly.service import AnomalyDetectionService
from tests.test_anomaly_service import TRACEPARENT, to_batch
from tests.vitals_series import PATIENT, observations

pytestmark = pytest.mark.integration
BOOTSTRAP = os.environ.get("KAFKA_BOOTSTRAP", "localhost:9094")


def test_drifting_stream_yields_a_pre_alert_on_the_anomalies_topic() -> None:
    producer = Producer(producer_config(BOOTSTRAP))
    service = AnomalyDetectionService(KafkaAnomalyPublisher(producer), DetectorConfig())
    group = f"ai-copilot-it-{uuid.uuid4().hex[:8]}"
    worker = VitalsConsumerWorker(
        consumer_factory=lambda on_error: Consumer(
            {**consumer_config(BOOTSTRAP, group, on_error), "auto.offset.reset": "earliest"}
        ),
        producer=producer,
        service=service,
    )
    listener = Consumer({"bootstrap.servers": BOOTSTRAP, "group.id": f"{group}-listen", "auto.offset.reset": "latest"})
    listener.subscribe([ANOMALY_TOPIC])
    listener.poll(5.0)
    worker.start()
    try:
        for observation in observations(320, seed=2, drift_from=200):
            batch_id = str(uuid.uuid4())
            producer.produce(
                VITALS_TOPIC,
                key=PATIENT.encode(),
                value=to_batch(observation),
                headers=[
                    ("ce_id", batch_id.encode()),
                    ("ce_type", VITALS_CE_TYPE.encode()),
                    ("traceparent", TRACEPARENT.encode()),
                ],
            )
        producer.flush(10)
        deadline = time.monotonic() + 60
        received = None
        while received is None and time.monotonic() < deadline:
            message = listener.poll(1.0)
            if message is not None and message.error() is None and message.key() == PATIENT.encode():
                received = json.loads(message.value() or b"null")
        assert received is not None
        assert received["decisional"] is False
    finally:
        worker.stop()
        listener.close()
