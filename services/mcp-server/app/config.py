"""Configuration from environment variables (names exactly as in deploy/compose/compose.yaml)."""

from __future__ import annotations

from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Service settings; defaults target a local run outside Docker."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False, populate_by_name=True)

    service_name: str = Field(default="mcp-server", validation_alias="OTEL_SERVICE_NAME")
    port: int = 8087

    # --- OAuth 2.1 protected resource (RFC 9728) ---
    mcp_resource_url: str = "http://localhost:8000/mcp"
    mcp_authorization_server: str = "http://localhost:8000/auth/realms/nabd"
    # Audiences that designate this server (token passthrough protection); default: KEYCLOAK_CLIENT_ID + resource URL.
    mcp_accepted_audiences: str | None = None
    mcp_required_scope: str = "delegate-mcp"
    mcp_allowed_hosts: str = "localhost:*,127.0.0.1:*,mcp-server:*,api-gateway:*"

    # --- Keycloak: incoming JWT validation + token exchange as svc-mcp (RFC 8693) ---
    keycloak_issuer: str = "http://localhost:8000/auth/realms/nabd"
    keycloak_jwks_url: str = "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs"
    keycloak_token_url: str = "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token"
    # Audience of the platform APIs; the MCP server itself accepts only tokens issued for it (see above).
    keycloak_audience: str = "nabd-api"
    keycloak_client_id: str = "svc-mcp"
    keycloak_client_secret: SecretStr | None = None
    token_exchange_audience: str = "nabd-api"

    # --- Downstream platform APIs, always through the gateway ---
    gateway_base_url: str = "http://localhost:8000"
    downstream_timeout_seconds: float = 5.0

    # --- Reference data (NEWS2 protocol, CNAM tariffs) ---
    seed_data_path: Path = Path("/app/seed/seed-data.yaml")

    def accepted_audiences(self) -> list[str]:
        if self.mcp_accepted_audiences:
            return [a.strip() for a in self.mcp_accepted_audiences.split(",") if a.strip()]
        return [self.keycloak_client_id, self.mcp_resource_url]

    def allowed_hosts(self) -> list[str]:
        return [h.strip() for h in self.mcp_allowed_hosts.split(",") if h.strip()]
