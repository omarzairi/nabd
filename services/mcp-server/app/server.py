"""Composition of the MCP server: tools/resources/prompts, OAuth 2.1 resource server, health, Streamable HTTP.

Transport: Streamable HTTP **stateless** at `/mcp` (spec 2026-07-28: no `Mcp-Session-Id`, every request carries
its protocol version in `_meta`), JSON responses. Authorization: RFC 9728 metadata at
`/.well-known/oauth-protected-resource` (and the path-suffixed form), `401 + WWW-Authenticate` with
`resource_metadata` when the bearer token is missing or not issued for this server.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import AnyHttpUrl
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.audit import ToolAuditMiddleware
from app.auth.jwks import JwksProvider
from app.auth.token_verifier import KeycloakTokenVerifier
from app.config import Settings
from app.downstream.gateway import PlatformGateway
from app.prompts import register_prompts
from app.reference import ReferenceData
from app.resources import register_resources
from app.tools import register_tools
from app.tools.common import TokenExchanger, ToolDeps

INSTRUCTIONS = """\
Serveur MCP de Nabd, plateforme tunisienne de télésurveillance médicale à domicile. Les outils agissent au nom de \
l'utilisateur authentifié et avec ses droits : un patient n'accède qu'à son propre dossier, les outils cliniques \
sont réservés aux soignants. Les heures sont en UTC (heure de Tunis = UTC+1). Aucune réponse ne doit constituer un \
diagnostic ou une prescription : les décisions d'urgence sont prises par des règles déterministes et validées par \
un médecin.
"""


@dataclass
class Dependencies:
    jwks: JwksProvider
    exchanger: TokenExchanger
    gateway: PlatformGateway
    reference: ReferenceData
    closers: list[Callable[[], object]] = field(default_factory=list)


def build_mcp_server(settings: Settings, deps: Dependencies) -> MCPServer:
    verifier = KeycloakTokenVerifier(
        issuer=settings.keycloak_issuer,
        accepted_audiences=settings.accepted_audiences(),
        resource_url=settings.mcp_resource_url,
        jwks=deps.jwks,
    )
    server = MCPServer(
        "nabd-mcp",
        title="Nabd — plateforme de télésurveillance",
        version="1.0.0",
        instructions=INSTRUCTIONS,
        website_url="https://nabd.tn",
        token_verifier=verifier,
        middleware=[ToolAuditMiddleware()],
        auth=AuthSettings(
            issuer_url=AnyHttpUrl(settings.mcp_authorization_server),
            resource_server_url=AnyHttpUrl(settings.mcp_resource_url),
            required_scopes=[settings.mcp_required_scope] if settings.mcp_required_scope else None,
            # The verifier checks the audience itself (svc-mcp or the resource URL): Keycloak does not bind `resource`.
            validate_token_resource=False,
        ),
    )
    tool_deps = ToolDeps(gateway=deps.gateway, exchanger=deps.exchanger, reference=deps.reference)
    register_tools(server, tool_deps)
    register_resources(server, tool_deps)
    register_prompts(server)

    metadata = {
        "resource": settings.mcp_resource_url,
        "authorization_servers": [settings.mcp_authorization_server],
        "scopes_supported": [settings.mcp_required_scope] if settings.mcp_required_scope else [],
        "bearer_methods_supported": ["header"],
        "resource_name": "Nabd — serveur MCP",
    }

    @server.custom_route("/.well-known/oauth-protected-resource", methods=["GET"])
    async def protected_resource_metadata(_: Request) -> JSONResponse:
        return JSONResponse(metadata, headers={"Cache-Control": "public, max-age=3600"})

    @server.custom_route("/health/live", methods=["GET"])
    async def liveness(_: Request) -> JSONResponse:
        return JSONResponse({"status": "UP"})

    @server.custom_route("/health/ready", methods=["GET"])
    async def readiness(_: Request) -> JSONResponse:
        reference_ok = bool(deps.reference.news2) and bool(deps.reference.cnam_tables)
        status = "UP" if reference_ok else "DOWN"
        return JSONResponse(
            {"status": status, "checks": {"referenceData": status}}, status_code=200 if reference_ok else 503
        )

    return server


def build_app(settings: Settings, deps: Dependencies) -> Starlette:
    server = build_mcp_server(settings, deps)
    return server.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=settings.allowed_hosts(),
            allowed_origins=["http://localhost:*", "http://127.0.0.1:*"],
        ),
    )
