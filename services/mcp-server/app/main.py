"""Process entry point (`python -m app.main`): wiring from the environment, JSON logs, OTel, uvicorn."""

from __future__ import annotations

import logging

import uvicorn
from starlette.types import ASGIApp

from app.auth.jwks import HttpJwksProvider
from app.auth.token_exchange import KeycloakTokenExchanger
from app.config import Settings
from app.downstream.gateway import PlatformGateway
from app.observability.logging import configure_logging
from app.observability.tracing import configure_tracing
from app.reference import ReferenceData
from app.server import Dependencies, build_app

_log = logging.getLogger(__name__)


def build_dependencies(settings: Settings) -> Dependencies:
    if settings.keycloak_client_secret is None:
        _log.warning("KEYCLOAK_CLIENT_SECRET absent : l'échange de jeton échouera")
    return Dependencies(
        jwks=HttpJwksProvider(settings.keycloak_jwks_url),
        exchanger=KeycloakTokenExchanger(
            token_url=settings.keycloak_token_url,
            client_id=settings.keycloak_client_id,
            client_secret=settings.keycloak_client_secret.get_secret_value() if settings.keycloak_client_secret else "",
            audience=settings.token_exchange_audience,
        ),
        gateway=PlatformGateway(settings.gateway_base_url, timeout_seconds=settings.downstream_timeout_seconds),
        reference=ReferenceData.load(settings.seed_data_path),
    )


def create_default_app() -> ASGIApp:
    settings = Settings()
    configure_logging(settings.service_name)
    provider = configure_tracing(settings.service_name)
    app: ASGIApp = build_app(settings, build_dependencies(settings))
    if provider is not None:
        from opentelemetry.instrumentation.asgi import OpenTelemetryMiddleware

        app = OpenTelemetryMiddleware(app, excluded_urls="health/live,health/ready", tracer_provider=provider)
    _log.info("mcp-server démarré", extra={"resource": settings.mcp_resource_url})
    return app


def main() -> None:
    settings = Settings()
    uvicorn.run(
        "app.main:create_default_app",
        factory=True,
        host="0.0.0.0",  # noqa: S104 — container network interface
        port=settings.port,
        log_config=None,
        access_log=False,
        timeout_graceful_shutdown=10,
    )


if __name__ == "__main__":
    main()
