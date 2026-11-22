"""Health probes and JWT validation (issuer, audience, expiry, roles)."""

from __future__ import annotations

import pytest
from fastapi import APIRouter, Depends
from jwt import PyJWK
from starlette.testclient import TestClient

from app.api.auth import require_roles
from app.api.health import StaticCheck
from app.config import Settings
from app.container import Container
from app.main import create_app
from app.security.jwt import JwtValidator, Principal, StaticJwksProvider
from tests.conftest import AUDIENCE, ISSUER, KID, TokenFactory


def build_client(public_jwk: PyJWK, *, checks: list[StaticCheck] | None = None) -> TestClient:
    router = APIRouter()

    @router.get("/probe")
    async def probe(principal: Principal = Depends(require_roles("service"))) -> dict[str, str]:  # noqa: B008
        return {"subject": principal.subject}

    container = Container(
        settings=Settings(anomaly_enabled=False),
        jwt_validator=JwtValidator(issuer=ISSUER, audiences=[AUDIENCE], jwks=StaticJwksProvider({KID: public_jwk})),
        llm_label="rules",
        health_checks=list(checks or []),
        routers=[router],
    )
    return TestClient(create_app(container))


def test_liveness_is_up(public_jwk: PyJWK) -> None:
    with build_client(public_jwk) as client:
        response = client.get("/health/live")
    assert response.status_code == 200
    assert response.json() == {"status": "UP"}


def test_readiness_reports_llm_down_but_stays_ready(public_jwk: PyJWK) -> None:
    checks = [StaticCheck("kafka", up=True, critical=True), StaticCheck("llm", up=False)]
    with build_client(public_jwk, checks=checks) as client:
        response = client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "UP", "checks": {"kafka": "UP", "llm": "DOWN"}}


def test_readiness_is_503_problem_when_kafka_is_down(public_jwk: PyJWK) -> None:
    with build_client(public_jwk, checks=[StaticCheck("kafka", up=False, critical=True)]) as client:
        response = client.get("/health/ready")
    assert response.status_code == 503
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.json()["code"] == "NOT_READY"


def test_missing_token_is_401_problem(public_jwk: PyJWK) -> None:
    with build_client(public_jwk) as client:
        response = client.get("/probe")
    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHENTICATED"


@pytest.mark.parametrize(
    "overrides",
    [
        {"issuer": "http://evil.example/realms/nabd"},
        {"audience": "another-api"},
        {"expires_in": -120},
    ],
    ids=["wrong-issuer", "wrong-audience", "expired"],
)
def test_invalid_tokens_are_rejected(public_jwk: PyJWK, make_token: TokenFactory, overrides: dict[str, object]) -> None:
    token = make_token(roles=["service"], **overrides)
    with build_client(public_jwk) as client:
        response = client.get("/probe", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_wrong_role_is_403(public_jwk: PyJWK, make_token: TokenFactory) -> None:
    token = make_token(roles=["patient"])
    with build_client(public_jwk) as client:
        response = client.get("/probe", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403
    assert response.json()["code"] == "FORBIDDEN"


def test_valid_service_token_is_accepted(public_jwk: PyJWK, make_token: TokenFactory) -> None:
    token = make_token(roles=["service"], azp="svc-orchestrator", subject="svc")
    with build_client(public_jwk) as client:
        response = client.get("/probe", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json() == {"subject": "svc"}
