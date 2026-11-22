"""`POST /v1/assistant/messages` (role `patient`): contract shape, authorisation, conversation ownership."""

from __future__ import annotations

from datetime import date

import pytest
from jwt import PyJWK
from starlette.testclient import TestClient

from app.api.assistant import router as assistant_router
from app.assistant.conversations import InMemoryConversationStore
from app.assistant.service import AssistantService
from app.config import Settings
from app.container import Container
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.main import create_app
from app.privacy.pseudonymize import Pseudonymizer
from app.security.jwt import JwtValidator, StaticJwksProvider
from tests.conftest import AHMED_ID, AUDIENCE, ISSUER, KID, SEED_PATH, TokenFactory
from tests.contract import assert_valid
from tests.mcp_fakes import FakeExchanger, FakeNabdMcp, InProcessMcpFactory


@pytest.fixture(scope="module")
def client(public_jwk: PyJWK) -> TestClient:
    service = AssistantService(
        primary=None,
        rules=RulesAdapter(),
        exchanger=FakeExchanger(),
        mcp=InProcessMcpFactory(FakeNabdMcp().build()),
        store=InMemoryConversationStore(),
        pseudonymizer=Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17)),
        breaker=CircuitBreaker(),
        step_timeout_seconds=5.0,
        deadline_seconds=10.0,
    )
    container = Container(
        settings=Settings(anomaly_enabled=False),
        jwt_validator=JwtValidator(issuer=ISSUER, audiences=[AUDIENCE], jwks=StaticJwksProvider({KID: public_jwk})),
        llm_label="rules",
        routers=[assistant_router],
        assistant_service=service,
    )
    return TestClient(create_app(container))


def _auth(make_token: TokenFactory, **claims: object) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(**claims)}"}


def test_patient_gets_a_contract_valid_answer(client: TestClient, make_token: TokenFactory) -> None:
    response = client.post(
        "/v1/assistant/messages",
        json={"message": "Quand est mon prochain rendez-vous ?"},
        headers=_auth(make_token, roles=["patient"], patient_id=AHMED_ID),
    )
    assert response.status_code == 200
    body = response.json()
    assert_valid("AssistantMessageResponse", body)
    assert body["generatedBy"] == "RULES"
    assert body["toolCalls"][0]["tool"] == "get_patient_summary"
    assert body["disclaimer"].endswith("appelez le 190.")


def test_clinicians_cannot_use_the_patient_assistant(client: TestClient, make_token: TokenFactory) -> None:
    response = client.post(
        "/v1/assistant/messages", json={"message": "Bonjour"}, headers=_auth(make_token, roles=["medecin"])
    )
    assert response.status_code == 403


def test_patient_token_without_patient_id_is_forbidden(client: TestClient, make_token: TokenFactory) -> None:
    response = client.post(
        "/v1/assistant/messages", json={"message": "Bonjour"}, headers=_auth(make_token, roles=["patient"])
    )
    assert response.status_code == 403


def test_another_patients_conversation_is_not_found(client: TestClient, make_token: TokenFactory) -> None:
    first = client.post(
        "/v1/assistant/messages",
        json={"message": "Bonjour"},
        headers=_auth(make_token, roles=["patient"], patient_id=AHMED_ID),
    ).json()
    response = client.post(
        "/v1/assistant/messages",
        json={"message": "Bonjour", "conversationId": first["conversationId"]},
        headers=_auth(make_token, roles=["patient"], patient_id="0190a000-0000-7000-8000-000000000002"),
    )
    assert response.status_code == 404
    assert response.json()["code"] == "NOT_FOUND"


def test_patient_id_in_the_body_is_refused(client: TestClient, make_token: TokenFactory) -> None:
    response = client.post(
        "/v1/assistant/messages",
        json={"message": "Bonjour", "patientId": AHMED_ID},
        headers=_auth(make_token, roles=["patient"], patient_id=AHMED_ID),
    )
    assert response.status_code == 400
