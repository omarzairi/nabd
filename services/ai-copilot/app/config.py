"""Configuration from environment variables (names exactly as in deploy/compose/compose.yaml)."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

Effort = Literal["low", "medium", "high", "xhigh", "max"]


class Settings(BaseSettings):
    """Service settings; defaults target a local run outside Docker."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False, populate_by_name=True)

    service_name: str = Field(default="ai-copilot", validation_alias="OTEL_SERVICE_NAME")
    port: int = 8086

    # --- LLM (port LlmProvider) ---
    llm_provider: Literal["anthropic", "ollama", "rules"] = "anthropic"
    llm_model: str = "claude-opus-5-5"
    llm_timeout_seconds: float = 8.0
    llm_effort: Effort = "low"
    anthropic_api_key: SecretStr | None = None
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "qwen3.5:4b"

    # --- Kafka (streaming anomaly detection) ---
    kafka_bootstrap: str = "localhost:9094"
    kafka_group_id: str = "ai-copilot"
    anomaly_enabled: bool = True
    # Detectors kept in memory (LRU, ~0.25 MiB each) — sized for the 256 MiB container limit.
    anomaly_max_patients: int = 100

    # --- Assistant: MCP client + token exchange (RFC 8693) ---
    mcp_server_url: str = "http://localhost:8087/mcp"
    mcp_token_audience: str = "svc-mcp"
    mcp_token_scope: str = "delegate-mcp"
    assistant_timeout_seconds: float = 25.0
    # Declared by compose; ai-copilot reaches the platform only through the MCP server (kept for completeness).
    gateway_base_url: str = "http://localhost:8000"

    # --- Keycloak (JWT validation + client credentials of svc-ai) ---
    keycloak_issuer: str = "http://localhost:8000/auth/realms/nabd"
    keycloak_jwks_url: str = "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/certs"
    keycloak_token_url: str = "http://localhost:8000/auth/realms/nabd/protocol/openid-connect/token"
    keycloak_audience: str = "nabd-api"
    keycloak_client_id: str = "svc-ai"
    keycloak_client_secret: SecretStr | None = None

    # --- Reference data (pseudonymisation dictionary) ---
    seed_data_path: Path = Path("/app/seed/seed-data.yaml")

    def anthropic_key(self) -> str | None:
        """The API key, or None when unset or empty (compose passes `${ANTHROPIC_API_KEY:-}`)."""
        if self.anthropic_api_key is None:
            return None
        value = self.anthropic_api_key.get_secret_value().strip()
        return value or None
