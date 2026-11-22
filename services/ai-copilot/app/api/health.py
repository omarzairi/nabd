"""Liveness and readiness probes. An unavailable LLM never makes the service unready (rules fallback)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Protocol

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.api.problems import ProblemError, problem_response

router = APIRouter(tags=["Santé"])


class HealthCheck(Protocol):
    name: str
    critical: bool

    def is_up(self) -> bool: ...


@dataclass
class StaticCheck:
    """A check whose state is decided at startup (e.g. LLM configured or not)."""

    name: str
    up: bool
    critical: bool = False

    def is_up(self) -> bool:
        return self.up


def _status(up: bool) -> Literal["UP", "DOWN"]:
    return "UP" if up else "DOWN"


@router.get("/health/live")
async def liveness() -> dict[str, str]:
    return {"status": "UP"}


@router.get("/health/ready", response_model=None)
async def readiness(request: Request) -> JSONResponse:
    checks: list[HealthCheck] = request.app.state.container.health_checks
    results = {check.name: check.is_up() for check in checks}
    failing = [check.name for check in checks if check.critical and not results[check.name]]
    if failing:
        detail = "Dépendance indisponible : " + ", ".join(failing) + "."
        return problem_response(ProblemError(503, detail, title="Service non prêt"), request)
    return JSONResponse({"status": "UP", "checks": {name: _status(up) for name, up in results.items()}})
