"""Per-patient online anomaly detector (domain logic, no I/O).

Each vitals batch becomes one observation (mean value per vital type). Two complementary unsupervised signals:

- **Half-Space Trees** (River, Tan et al. 2011): an online isolation-forest-like ensemble trained on the patient's
  own stream; features are scaled with fixed physiological bounds (HST expects values in [0, 1]); its score in
  [0, 1] measures how unusual the *combination* of vitals is compared with the recent reference window.
- **Robust z-score** per vital: distance to the median of a reference window in units of MAD, the reference only
  absorbing non-anomalous values so a drift cannot silently become the baseline. It names the vitals involved.

An observation is a *candidate* when a vital is far from its baseline (|z| ≥ `z_strong`), or moderately far while
the multivariate HST score is high. A pre-alert is emitted only after `persistence` consecutive candidates
(debounce: an isolated sensor spike is ignored), then the patient is in `cooldown` unless the severity escalates.
The output is a weak signal, displayed to clinicians and never decisional.
"""

from __future__ import annotations

import statistics
from collections import deque
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol, cast

from river import anomaly

DETECTOR_NAME = "half-space-trees+robust-z/1"

# Physiological bounds used to scale features into [0, 1] (values outside are clipped).
VITAL_BOUNDS: dict[str, tuple[float, float]] = {
    "HEART_RATE": (30.0, 220.0),
    "RESPIRATORY_RATE": (4.0, 50.0),
    "SPO2": (60.0, 100.0),
    "SYSTOLIC_BP": (50.0, 250.0),
    "DIASTOLIC_BP": (30.0, 150.0),
    "TEMPERATURE": (33.0, 43.0),
    "BLOOD_GLUCOSE": (30.0, 500.0),
}
# Minimum spread (same unit as the vital) so a very regular sensor does not turn noise into huge z-scores.
MAD_FLOOR: dict[str, float] = {
    "HEART_RATE": 2.0,
    "RESPIRATORY_RATE": 1.0,
    "SPO2": 0.5,
    "SYSTOLIC_BP": 3.0,
    "DIASTOLIC_BP": 2.0,
    "TEMPERATURE": 0.1,
    "BLOOD_GLUCOSE": 4.0,
}
_LABELS = {
    "HEART_RATE": "la fréquence cardiaque",
    "RESPIRATORY_RATE": "la fréquence respiratoire",
    "SPO2": "la SpO2",
    "SYSTOLIC_BP": "la pression systolique",
    "DIASTOLIC_BP": "la pression diastolique",
    "TEMPERATURE": "la température",
    "BLOOD_GLUCOSE": "la glycémie",
}

Severity = Literal["INFO", "WATCH"]


class _OnlineAnomalyModel(Protocol):
    """Typed view of the River anomaly-detector API used here."""

    def score_one(self, x: dict[str, float]) -> float: ...

    def learn_one(self, x: dict[str, float]) -> None: ...


@dataclass(frozen=True)
class VitalReading:
    vital_type: str
    value: float


@dataclass(frozen=True)
class Observation:
    patient_id: str
    device_id: str | None
    window_start: datetime
    window_end: datetime
    readings: tuple[VitalReading, ...]


@dataclass(frozen=True)
class AnomalyFinding:
    score: float
    severity: Severity
    vital_types: tuple[str, ...]
    window_start: datetime
    window_end: datetime
    explanation: str
    detector: str = DETECTOR_NAME


@dataclass(frozen=True)
class DetectorConfig:
    warmup: int = 60  # observations before any scoring (builds the patient's baseline)
    reference_size: int = 60  # robust-z reference window (observations)
    hst_window: int = 50
    hst_trees: int = 25
    hst_height: int = 8
    z_moderate: float = 3.5
    z_strong: float = 5.0
    hst_threshold: float = 0.6
    watch_score: float = 0.8
    persistence: int = 3
    cooldown: int = 30
    seed: int = 42


class PatientAnomalyDetector:
    """Stateful detector of one patient. Not thread-safe: one consumer thread owns it."""

    def __init__(self, config: DetectorConfig) -> None:
        self._config = config
        self._model: _OnlineAnomalyModel | None = None  # built after warm-up, once all features are known
        self._warmup_batches: list[dict[str, float]] = []
        self._last: dict[str, float] = {}
        self._references: dict[str, deque[float]] = {}
        self._features: tuple[str, ...] = ()
        self._seen = 0
        self._streak = 0
        self._streak_start: datetime | None = None
        self._cooldown_left = 0
        self._last_severity: Severity | None = None

    def observe(self, observation: Observation) -> AnomalyFinding | None:
        means = _batch_means(observation.readings)
        if not means:
            return None
        self._last.update(means)
        self._seen += 1
        if self._seen <= self._config.warmup:
            self._warmup_batches.append(means)
            self._update_references(means, anomalous=set())
            return None
        model = self._model or self._build_model()

        hst_score = model.score_one(self._scaled(self._last))
        raw_z = {vital: self._robust_z(vital, value) for vital, value in means.items()}
        z_scores: dict[str, float] = {vital: z for vital, z in raw_z.items() if z is not None}
        max_z = max((abs(z) for z in z_scores.values()), default=0.0)
        involved = {v for v, z in z_scores.items() if abs(z) >= self._config.z_moderate}
        candidate = max_z >= self._config.z_strong or (
            max_z >= self._config.z_moderate and hst_score >= self._config.hst_threshold
        )
        model.learn_one(self._scaled(self._last))
        self._update_references(means, anomalous=involved)

        if not candidate:
            self._streak, self._streak_start = 0, None
            self._tick_cooldown()
            return None
        self._streak += 1
        if self._streak_start is None:
            self._streak_start = observation.window_start
        if self._streak < self._config.persistence:
            self._tick_cooldown()
            return None

        score = round(max(hst_score, min(1.0, max_z / (2 * self._config.z_strong))), 3)
        severity: Severity = "WATCH" if score >= self._config.watch_score else "INFO"
        escalates = severity == "WATCH" and self._last_severity == "INFO"
        if self._cooldown_left > 0 and not escalates:
            self._tick_cooldown()
            return None
        ranked = sorted(involved, key=lambda v: -abs(z_scores[v]))
        finding = AnomalyFinding(
            score=score,
            severity=severity,
            vital_types=tuple(ranked),
            window_start=self._streak_start,
            window_end=observation.window_end,
            explanation=_explain(ranked, z_scores),
        )
        self._cooldown_left = self._config.cooldown
        self._last_severity = severity
        return finding

    # ------------------------------------------------------------------------------------------------- internals
    def _build_model(self) -> _OnlineAnomalyModel:
        """Create the trees on the full feature set and replay the warm-up batches (carried-forward values)."""
        self._features = tuple(sorted(self._last))
        model = cast(
            _OnlineAnomalyModel,
            anomaly.HalfSpaceTrees(
                n_trees=self._config.hst_trees,
                height=self._config.hst_height,
                window_size=self._config.hst_window,
                seed=self._config.seed,
            ),
        )
        current: dict[str, float] = {}
        for means in self._warmup_batches:
            current.update(means)
            model.learn_one(self._scaled({**self._last, **current}))
        self._warmup_batches.clear()
        self._model = model
        return model

    def _scaled(self, values: dict[str, float]) -> dict[str, float]:
        return {vital: _scale(vital, values[vital]) for vital in self._features}

    def _update_references(self, means: dict[str, float], *, anomalous: set[str]) -> None:
        for vital, value in means.items():
            if vital in anomalous:
                continue  # the baseline never absorbs anomalous values
            self._references.setdefault(vital, deque(maxlen=self._config.reference_size)).append(value)

    def _robust_z(self, vital: str, value: float) -> float | None:
        reference = self._references.get(vital)
        if reference is None or len(reference) < self._config.reference_size // 2:
            return None
        median = statistics.median(reference)
        mad = statistics.median(abs(x - median) for x in reference)
        return 0.6745 * (value - median) / max(mad, MAD_FLOOR.get(vital, 1e-6))

    def _tick_cooldown(self) -> None:
        if self._cooldown_left > 0:
            self._cooldown_left -= 1


def _batch_means(readings: tuple[VitalReading, ...]) -> dict[str, float]:
    grouped: dict[str, list[float]] = {}
    for reading in readings:
        if reading.vital_type in VITAL_BOUNDS:
            grouped.setdefault(reading.vital_type, []).append(reading.value)
    return {vital: statistics.fmean(values) for vital, values in grouped.items()}


def _scale(vital: str, value: float) -> float:
    low, high = VITAL_BOUNDS[vital]
    return min(1.0, max(0.0, (value - low) / (high - low)))


def _explain(vitals: list[str], z_scores: dict[str, float]) -> str:
    parts = [f"{_LABELS[v]} {'en hausse' if z_scores[v] > 0 else 'en baisse'}" for v in vitals[:3]]
    if not parts:
        return "Combinaison inhabituelle des constantes."
    head = parts[0][0].upper() + parts[0][1:]
    if len(parts) == 1:
        return f"Dérive inhabituelle : {head}."
    return f"Dérive inhabituelle : {head}, associée à {' et '.join(parts[1:])}."
