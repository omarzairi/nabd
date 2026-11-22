"""Container phase: live Claude API and real Keycloak token exchange.

- `ANTHROPIC_API_KEY` set → one real briefing (must be `LLM`, schema-valid, traceable);
- compose stack up → Keycloak exchange of a patient token (`nabd-e2e` dev client, scope `delegate-ai`) as `svc-ai`.
Run: `uv run pytest -m integration`.
"""

from __future__ import annotations

import os
from datetime import date

import httpx2
import pytest

from app.assistant.token_exchange import KeycloakTokenExchanger
from app.briefing.models import BriefingRequest
from app.briefing.service import BriefingService
from app.llm.anthropic_adapter import AnthropicAdapter
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.privacy.pseudonymize import Pseudonymizer
from tests.conftest import SEED_PATH
from tests.contract import assert_valid
from tests.fixtures import briefing_request_payload

pytestmark = pytest.mark.integration
TOKEN_URL = os.environ.get("KEYCLOAK_TOKEN_URL", "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token")


@pytest.mark.skipif(not os.environ.get("ANTHROPIC_API_KEY"), reason="ANTHROPIC_API_KEY absente")
async def test_live_claude_briefing_is_structured_and_traceable() -> None:
    adapter = AnthropicAdapter.create(
        api_key=os.environ["ANTHROPIC_API_KEY"], model=os.environ.get("LLM_MODEL", "claude-opus-5-5"), effort="low"
    )
    service = BriefingService(
        pseudonymizer=Pseudonymizer.from_seed(SEED_PATH, today=date.today()),
        primary=adapter,
        rules=RulesAdapter(),
        deadline_seconds=float(os.environ.get("LLM_TIMEOUT_SECONDS", "30")),
        breaker=CircuitBreaker(),
    )
    response = await service.create(BriefingRequest.model_validate(briefing_request_payload()))
    await adapter.aclose()
    assert response.generated_by == "LLM"
    assert_valid("BriefingResponse", response.model_dump(mode="json", by_alias=True, exclude_none=True))


async def test_keycloak_exchanges_a_patient_token_for_the_mcp_audience() -> None:
    async with httpx2.AsyncClient() as http:
        login = await http.post(
            TOKEN_URL,
            data={
                "grant_type": "password",
                "client_id": "nabd-e2e",
                "username": "ahmed.bensalah",
                "password": os.environ.get("NABD_PATIENT_PASSWORD", "nabd-patient-2026"),
                "scope": "openid delegate-ai",
            },
        )
    login.raise_for_status()
    exchanger = KeycloakTokenExchanger(
        token_url=TOKEN_URL,
        client_id="svc-ai",
        client_secret=os.environ["SVC_AI_CLIENT_SECRET"],
        audience="svc-mcp",
        scope="delegate-mcp",
    )
    delegated = await exchanger.exchange(login.json()["access_token"])
    await exchanger.aclose()
    assert delegated
    assert delegated != login.json()["access_token"]
