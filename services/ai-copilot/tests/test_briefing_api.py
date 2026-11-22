"""`POST /v1/briefings` (role `service`): contract, authorisation and validation."""

from __future__ import annotations

from datetime import date

import pytest
from jwt import PyJWK
from starlette.testclient import TestClient

from app.api.briefings import router as briefings_router
from app.briefing.service import BriefingService
from app.config import Settings
from app.container import Container
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.main import create_app
from app.privacy.pseudonymize import Pseudonymizer
from app.security.jwt import JwtValidator, StaticJwksProvider
from tests.conftest import AHMED_ID, AUDIENCE, ISSUER, KID, SEED_PATH, TokenFactory
from tests.contract import assert_valid
from tests.fixtures import briefing_request_payload


@pytest.fixture(scope="module")
def client(public_jwk: PyJWK) -> TestClient:
    service = BriefingService(
        pseudonymizer=Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17)),
        primary=None,
        rules=RulesAdapter(),
        deadline_seconds=8.0,
        breaker=CircuitBreaker(),
    )
    container = Container(
        settings=Settings(anomaly_enabled=False),
        jwt_validator=JwtValidator(issuer=ISSUER, audiences=[AUDIENCE], jwks=StaticJwksProvider({KID: public_jwk})),
        llm_label="rules",
        routers=[briefings_router],
        briefing_service=service,
    )
    return TestClient(create_app(container))


def test_service_account_gets_a_contract_valid_rules_fiche(client: TestClient, make_token: TokenFactory) -> None:
    token = make_token(roles=["service"], azp="svc-orchestrator")
    response = client.post(
        "/v1/briefings", json=briefing_request_payload(), headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["generatedBy"] == "RULES"
    assert "model" not in body
    assert_valid("BriefingResponse", body)


def test_patient_cannot_request_a_briefing(client: TestClient, make_token: TokenFactory) -> None:
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    response = client.post(
        "/v1/briefings", json=briefing_request_payload(), headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 403


def test_identifying_properties_are_refused(client: TestClient, make_token: TokenFactory) -> None:
    payload = briefing_request_payload()
    payload["patient"]["fullName"] = "Ahmed Ben Salah"
    token = make_token(roles=["service"])
    response = client.post("/v1/briefings", json=payload, headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 400
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.json()["code"] == "VALIDATION_ERROR"


def test_out_of_range_news2_is_a_validation_error(client: TestClient, make_token: TokenFactory) -> None:
    payload = briefing_request_payload()
    payload["news2"]["total"] = 25
    token = make_token(roles=["service"])
    response = client.post("/v1/briefings", json=payload, headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 400
