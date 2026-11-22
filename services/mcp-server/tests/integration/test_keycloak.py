"""Container phase: real Keycloak (JWKS + RFC 8693 exchange as `svc-mcp`) and the running MCP server.

Run with the compose stack up: `uv run pytest -m integration` (`SVC_MCP_CLIENT_SECRET` from deploy/compose/.env).
"""

from __future__ import annotations

import os

import httpx2
import pytest
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

from app.auth.jwks import HttpJwksProvider
from app.auth.token_exchange import KeycloakTokenExchanger
from app.auth.token_verifier import KeycloakTokenVerifier

pytestmark = pytest.mark.integration
BASE = os.environ.get("NABD_BASE_URL", "http://localhost:8000")
TOKEN_URL = f"{BASE}/auth/realms/nabd/protocol/openid-connect/token"


async def _patient_token(scope: str) -> str:
    async with httpx2.AsyncClient() as http:
        response = await http.post(
            TOKEN_URL,
            data={
                "grant_type": "password",
                "client_id": "nabd-e2e",
                "username": "ahmed.bensalah",
                "password": os.environ.get("NABD_PATIENT_PASSWORD", "nabd-patient-2026"),
                "scope": scope,
            },
        )
    response.raise_for_status()
    return str(response.json()["access_token"])


async def test_delegated_patient_token_is_accepted_and_exchanged() -> None:
    token = await _patient_token("openid delegate-mcp")
    verifier = KeycloakTokenVerifier(
        issuer=f"{BASE}/auth/realms/nabd",
        accepted_audiences=["svc-mcp", f"{BASE}/mcp"],
        resource_url=f"{BASE}/mcp",
        jwks=HttpJwksProvider(f"{BASE}/auth/realms/nabd/protocol/openid-connect/certs"),
    )
    assert await verifier.verify_token(token) is not None
    exchanger = KeycloakTokenExchanger(
        token_url=TOKEN_URL,
        client_id="svc-mcp",
        client_secret=os.environ["SVC_MCP_CLIENT_SECRET"],
        audience="nabd-api",
    )
    assert await exchanger.exchange(token) != token
    await exchanger.aclose()


async def test_mcp_endpoint_through_the_gateway_lists_nine_tools() -> None:
    token = await _patient_token("openid delegate-mcp")
    async with (
        httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}) as http,
        Client(streamable_http_client(f"{BASE}/mcp", http_client=http)) as client,
    ):
        tools = await client.list_tools()
        summary = await client.call_tool("get_patient_summary", {})
    assert len(tools.tools) == 9
    assert not summary.is_error
