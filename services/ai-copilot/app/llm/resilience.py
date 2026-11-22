"""Resilience for LLM calls (design spec §10): a consecutive-failure circuit breaker.

The deadline itself is applied by the use cases with `asyncio.timeout`; once the circuit is open, the LLM is not
called at all until `reset_after_seconds` have elapsed (then one trial call is let through: half-open).
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from enum import StrEnum


class CircuitState(StrEnum):
    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


class CircuitBreaker:
    def __init__(
        self,
        *,
        failure_threshold: int = 3,
        reset_after_seconds: float = 30.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._threshold = failure_threshold
        self._reset_after = reset_after_seconds
        self._clock = clock
        self._failures = 0
        self._opened_at: float | None = None
        self._trial_in_flight = False
        self._lock = threading.Lock()

    @property
    def state(self) -> CircuitState:
        with self._lock:
            return self._state()

    def _state(self) -> CircuitState:
        if self._opened_at is None:
            return CircuitState.CLOSED
        if self._clock() - self._opened_at >= self._reset_after:
            return CircuitState.HALF_OPEN
        return CircuitState.OPEN

    def allow(self) -> bool:
        """Closed: always. Open: never. Half-open: exactly one trial call until its outcome is recorded."""
        with self._lock:
            state = self._state()
            if state is CircuitState.CLOSED:
                return True
            if state is CircuitState.HALF_OPEN and not self._trial_in_flight:
                self._trial_in_flight = True
                return True
            return False

    def release_trial(self) -> None:
        """Free the half-open trial slot when the call ended without a verdict (cancelled, unrelated error).

        Callers invoke it in a `finally` after `allow()`: without it an interrupted trial would keep the circuit
        half-open and refusing every call until the process restarts.
        """
        with self._lock:
            self._trial_in_flight = False

    def record_success(self) -> None:
        with self._lock:
            self._failures = 0
            self._opened_at = None
            self._trial_in_flight = False

    def record_failure(self) -> None:
        with self._lock:
            self._failures += 1
            if self._state() is CircuitState.HALF_OPEN or self._failures >= self._threshold:
                self._opened_at = self._clock()
            self._trial_in_flight = False
