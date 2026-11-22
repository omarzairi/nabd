"""Synthetic vital-sign streams (seeded): a stable patient, a drifting one, an isolated sensor spike."""

from __future__ import annotations

import random
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

from app.anomaly.detector import Observation, VitalReading

PATIENT = "0190a000-0000-7000-8000-000000000003"
DEVICE = "NBD-DEV-0003"
START = datetime(2026, 11, 17, 9, 0, tzinfo=UTC)
BATCH_SECONDS = 5
BASELINE = {
    "HEART_RATE": (78.0, 3.0),
    "RESPIRATORY_RATE": (16.0, 1.0),
    "SPO2": (97.0, 0.7),
    "SYSTOLIC_BP": (130.0, 4.0),
    "DIASTOLIC_BP": (82.0, 3.0),
    "TEMPERATURE": (36.8, 0.1),
    "BLOOD_GLUCOSE": (115.0, 6.0),
}


def observations(
    count: int,
    *,
    seed: int = 1,
    drift_from: int | None = None,
    spike_at: int | None = None,
) -> Iterator[Observation]:
    """`count` batches of one reading per vital; optional glucose/heart-rate drift and a one-batch spike."""
    rnd = random.Random(seed)
    for index in range(count):
        start = START + timedelta(seconds=index * BATCH_SECONDS)
        values = {vital: rnd.gauss(mean, sd) for vital, (mean, sd) in BASELINE.items()}
        if drift_from is not None and index >= drift_from:
            values["BLOOD_GLUCOSE"] += 1.5 * (index - drift_from)
            values["HEART_RATE"] += 0.25 * (index - drift_from)
        if spike_at is not None and index == spike_at:
            values["HEART_RATE"] = 168.0
        yield Observation(
            patient_id=PATIENT,
            device_id=DEVICE,
            window_start=start,
            window_end=start + timedelta(seconds=BATCH_SECONDS),
            readings=tuple(VitalReading(vital, value) for vital, value in values.items()),
        )
