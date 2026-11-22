"""Composition root: wires ports to adapters from the settings (hexagonal architecture)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol

from fastapi import APIRouter

from app.api.health import HealthCheck, StaticCheck
from app.config import Settings
from app.security.jwt import HttpJwksProvider, JwtValidator


class BackgroundWorker(Protocol):
    def start(self) -> None: ...

    def stop(self) -> None: ...


@dataclass
class Container:
    settings: Settings
    jwt_validator: JwtValidator
    llm_label: str
    health_checks: list[HealthCheck] = field(default_factory=list)
    routers: list[APIRouter] = field(default_factory=list)
    background_workers: list[BackgroundWorker] = field(default_factory=list)

    async def aclose(self) -> None:
        """Release network clients."""


def build_container(settings: Settings) -> Container:
    validator = JwtValidator(
        issuer=settings.keycloak_issuer,
        audiences=[settings.keycloak_audience],
        jwks=HttpJwksProvider(settings.keycloak_jwks_url),
    )
    return Container(
        settings=settings,
        jwt_validator=validator,
        llm_label=settings.llm_provider,
        health_checks=[StaticCheck("llm", up=False)],
    )
