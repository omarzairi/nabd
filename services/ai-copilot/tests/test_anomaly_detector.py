"""Streaming unsupervised detector: flags an injected drift, stays quiet on normal data and isolated spikes."""

from __future__ import annotations

import pytest

from app.anomaly.detector import AnomalyFinding, DetectorConfig, PatientAnomalyDetector
from tests.vitals_series import observations

DRIFT_FROM = 200


def run(**series: int | None) -> list[tuple[int, AnomalyFinding]]:
    detector = PatientAnomalyDetector(DetectorConfig())
    findings = []
    for index, observation in enumerate(observations(400, **series)):  # type: ignore[arg-type]
        finding = detector.observe(observation)
        if finding is not None:
            findings.append((index, finding))
    return findings


@pytest.mark.parametrize("seed", range(1, 11))
def test_stays_quiet_on_a_stable_patient(seed: int) -> None:
    assert run(seed=seed) == []


@pytest.mark.parametrize("seed", range(1, 11))
def test_an_isolated_sensor_spike_is_not_an_anomaly(seed: int) -> None:
    assert run(seed=seed, spike_at=250) == []


@pytest.mark.parametrize("seed", range(1, 11))
def test_flags_an_injected_drift_soon_after_it_starts(seed: int) -> None:
    findings = run(seed=seed, drift_from=DRIFT_FROM)
    assert findings, "the drift must be flagged"
    first_index, first = findings[0]
    assert DRIFT_FROM < first_index <= DRIFT_FROM + 60
    assert "BLOOD_GLUCOSE" in first.vital_types
    assert 0.0 <= first.score <= 1.0
    assert first.severity in {"INFO", "WATCH"}
    assert "glycémie" in first.explanation
    assert first.window_start < first.window_end


def test_cooldown_prevents_a_flood_of_pre_alerts() -> None:
    findings = run(seed=3, drift_from=DRIFT_FROM)
    # 200 drifting batches, cooldown 30 batches, at most one INFO→WATCH escalation inside a cooldown.
    assert len(findings) <= 200 // DetectorConfig().cooldown + 2


def test_escalates_to_watch_when_the_drift_grows() -> None:
    findings = run(seed=4, drift_from=DRIFT_FROM)
    assert findings[-1][1].severity == "WATCH"
