"""MCP client over Streamable HTTP (spec 2026-07-28) to an in-process MCP server protected by a token verifier."""

from __future__ import annotations

import httpx2
import pytest
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from mcp_types import CallToolResult, TextContent

from app.assistant.mcp_client import HttpMcpSessionFactory
from app.assistant.ports import McpUnavailableError

MCP_URL = "http://mcp.test/mcp"


class RecordingVerifier:
    def __init__(self) -> None:
        self.tokens: list[str] = []

    async def verify_token(self, token: str) -> AccessToken | None:
        self.tokens.append(token)
        if token != "exchanged-token":
            return None
        return AccessToken(token=token, client_id="svc-ai", scopes=[], subject="patient-1")


def protected_server(verifier: RecordingVerifier) -> MCPServer:
    server = MCPServer(
        "nabd-mcp-test",
        token_verifier=verifier,
        auth=AuthSettings(
            issuer_url="http://keycloak.test/auth/realms/nabd",
            resource_server_url=MCP_URL,
            validate_token_resource=False,
        ),
    )

    @server.tool(description="Résumé du patient.")
    def get_patient_summary(patientId: str) -> CallToolResult:
        return CallToolResult(
            content=[TextContent(type="text", text="Résumé lu.")], structured_content={"patientId": patientId}
        )

    return server


async def test_tools_are_called_over_streamable_http_with_the_exchanged_token() -> None:
    verifier = RecordingVerifier()
    server = protected_server(verifier)
    app = server.streamable_http_app(
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    factory = HttpMcpSessionFactory(MCP_URL, transport=httpx2.ASGITransport(app=app))
    async with server.session_manager.run(), factory.open("exchanged-token") as gateway:
        tools = await gateway.list_tools()
        outcome = await gateway.call_tool("get_patient_summary", {"patientId": "p-1"})
    assert [t.name for t in tools] == ["get_patient_summary"]
    assert not outcome.is_error
    assert outcome.structured == {"patientId": "p-1"}
    assert set(verifier.tokens) == {"exchanged-token"}


async def test_a_rejected_token_surfaces_as_unavailable() -> None:
    verifier = RecordingVerifier()
    server = protected_server(verifier)
    app = server.streamable_http_app(
        stateless_http=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    factory = HttpMcpSessionFactory(MCP_URL, transport=httpx2.ASGITransport(app=app))
    async with server.session_manager.run():
        with pytest.raises(McpUnavailableError):
            async with factory.open("raw-patient-token") as gateway:
                await gateway.list_tools()
