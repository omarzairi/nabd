"""The MCP server is an OAuth 2.1 protected resource (RFC 9728, MCP authorization spec 2026-07-28)."""

from __future__ import annotations

import pytest
from starlette.applications import Starlette

from tests.conftest import AHMED_ID, ISSUER, RESOURCE, TokenFactory, http_client

INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list",
    "params": {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}},
}
MCP_HEADERS = {"Accept": "application/json, text/event-stream", "Mcp-Method": "tools/list"}


async def test_unauthenticated_call_gets_401_with_resource_metadata(app: Starlette) -> None:
    async with http_client(app) as http:
        response = await http.post("/mcp", json=INITIALIZE, headers=MCP_HEADERS)
    assert response.status_code == 401
    challenge = response.headers["www-authenticate"]
    assert challenge.startswith("Bearer ")
    assert 'resource_metadata="http://localhost:8000/.well-known/oauth-protected-resource/mcp"' in challenge


@pytest.mark.parametrize("path", ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"])
async def test_protected_resource_metadata_names_keycloak(app: Starlette, path: str) -> None:
    async with http_client(app) as http:
        response = await http.get(path)
    assert response.status_code == 200
    metadata = response.json()
    assert metadata["resource"] == RESOURCE
    assert metadata["authorization_servers"] == [ISSUER]
    assert "header" in metadata["bearer_methods_supported"]
    assert "delegate-mcp" in metadata["scopes_supported"]


@pytest.mark.parametrize(
    "claims",
    [
        {"audience": "nabd-api"},  # a platform token not issued for this server: no passthrough
        {"issuer": "http://evil.example/realms/nabd"},
        {"expires_in": -120},
    ],
    ids=["platform-audience-only", "foreign-issuer", "expired"],
)
async def test_tokens_not_issued_for_this_server_are_rejected(
    app: Starlette, make_token: TokenFactory, claims: dict[str, object]
) -> None:
    token = make_token(roles=["patient"], patient_id=AHMED_ID, **claims)
    async with http_client(app) as http:
        response = await http.post("/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert "resource_metadata=" in response.headers["www-authenticate"]


async def test_token_without_the_delegation_scope_is_403(app: Starlette, make_token: TokenFactory) -> None:
    token = make_token(roles=["patient"], patient_id=AHMED_ID, scope="openid profile")
    async with http_client(app) as http:
        response = await http.post("/mcp", json=INITIALIZE, headers={**MCP_HEADERS, "Authorization": f"Bearer {token}"})
    assert response.status_code == 403
    assert 'error="insufficient_scope"' in response.headers["www-authenticate"]


async def test_health_probes_are_public(app: Starlette) -> None:
    async with http_client(app) as http:
        live = await http.get("/health/live")
        ready = await http.get("/health/ready")
    assert live.json() == {"status": "UP"}
    assert ready.status_code == 200
    assert ready.json()["checks"]["referenceData"] == "UP"
