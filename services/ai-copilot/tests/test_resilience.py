"""Circuit breaker: opens after N failures, admits exactly one trial call when half-open."""

from __future__ import annotations

from app.config import Settings
from app.container import build_container
from app.llm.resilience import CircuitBreaker, CircuitState


def test_half_open_admits_exactly_one_trial_call() -> None:
    now = [0.0]
    breaker = CircuitBreaker(failure_threshold=2, reset_after_seconds=10, clock=lambda: now[0])
    breaker.record_failure()
    breaker.record_failure()
    assert not breaker.allow()
    now[0] = 11.0
    assert breaker.allow(), "one trial after the reset delay"
    assert not breaker.allow(), "no second concurrent trial"
    breaker.record_failure()
    assert breaker.state is CircuitState.OPEN
    now[0] = 22.0
    assert breaker.allow()
    breaker.record_success()
    assert breaker.allow()
    assert breaker.allow(), "closed again: every call goes through"


def test_briefing_and_assistant_have_their_own_circuit() -> None:
    container = build_container(Settings(anomaly_enabled=False, llm_provider="rules"))
    assert container.briefing_service is not None
    assert container.assistant_service is not None
    assert container.briefing_service.breaker is not container.assistant_service.breaker
