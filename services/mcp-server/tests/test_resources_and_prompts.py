"""Resources (`nabd://…`) and prompts (`briefing_urgence`, `resume_patient`) of design spec §8.3."""

from __future__ import annotations

import json

import httpx2
import pytest
from mcp.shared.exceptions import MCPError
from starlette.applications import Starlette

from tests.conftest import AHMED_ID, FATMA_ID, FakePlatform, TokenFactory, mcp_client


def _text(result: object) -> str:
    return "".join(getattr(content, "text", "") for content in getattr(result, "contents", []))


async def test_resources_and_template_are_listed(app: Starlette, make_token: TokenFactory) -> None:
    async with mcp_client(app, make_token(roles=["medecin"])) as client:
        resources = await client.list_resources()
        templates = await client.list_resource_templates()
    assert {str(r.uri) for r in resources.resources} == {"nabd://protocols/news2", "nabd://cnam/tarifs"}
    assert [t.uri_template for t in templates.resource_templates] == ["nabd://patients/{patient_id}/fhir"]


async def test_news2_protocol_is_the_official_table(app: Starlette, make_token: TokenFactory) -> None:
    async with mcp_client(app, make_token(roles=["medecin"])) as client:
        protocol = _text(await client.read_resource("nabd://protocols/news2"))
    assert protocol.startswith("# Protocole NEWS2")
    assert "SpO2 — échelle 2" in protocol
    assert "| HIGH | score agrégé supérieur ou égal à 7 | continue |" in protocol


async def test_cnam_tariffs_are_in_millimes(app: Starlette, make_token: TokenFactory) -> None:
    async with mcp_client(app, make_token(roles=["patient"], patient_id=AHMED_ID)) as client:
        tariffs = json.loads(_text(await client.read_resource("nabd://cnam/tarifs")))
    assert tariffs["amountUnit"] == "millimes"
    assert tariffs["rates"]["percentByPrestationType"]["CONSULTATION"] == 70
    assert {"code": "C", "label": "Consultation du médecin généraliste", "valueMillimes": 30000} in tariffs[
        "keyLetters"
    ]["letters"]


async def test_patient_reads_their_own_fhir_record(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    platform.routes[("GET", f"/api/hub/fhir/Patient/{AHMED_ID}")] = lambda _: httpx2.Response(
        200, json={"resourceType": "Patient", "id": AHMED_ID}
    )
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        record = json.loads(_text(await client.read_resource(f"nabd://patients/{AHMED_ID}/fhir")))
    assert record == {"resourceType": "Patient", "id": AHMED_ID}
    assert platform.gateway_requests[0].headers["authorization"] == "Bearer delegated::1"


async def test_patient_cannot_read_another_fhir_record(
    app: Starlette, make_token: TokenFactory, platform: FakePlatform
) -> None:
    token = make_token(roles=["patient"], patient_id=AHMED_ID)
    async with mcp_client(app, token) as client:
        with pytest.raises(MCPError):
            await client.read_resource(f"nabd://patients/{FATMA_ID}/fhir")
    assert platform.gateway_requests == []


async def test_prompts_are_listed_and_rendered_in_french(app: Starlette, make_token: TokenFactory) -> None:
    async with mcp_client(app, make_token(roles=["medecin"])) as client:
        prompts = await client.list_prompts()
        briefing = await client.get_prompt(
            "briefing_urgence", {"interventionId": "0190a000-0000-7000-8005-000000000001"}
        )
        summary = await client.get_prompt("resume_patient", {"patientId": AHMED_ID})
    assert {p.name for p in prompts.prompts} == {"briefing_urgence", "resume_patient"}
    briefing_text = briefing.messages[0].content.text  # type: ignore[union-attr]
    assert "0190a000-0000-7000-8005-000000000001" in briefing_text
    assert "get_intervention_status" in briefing_text
    assert "Aucune prescription" in briefing_text
    assert AHMED_ID in summary.messages[0].content.text  # type: ignore[union-attr]
