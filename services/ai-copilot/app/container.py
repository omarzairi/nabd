"""Composition root: wires ports to adapters from the settings (hexagonal architecture)."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Protocol

from fastapi import APIRouter

from app.anomaly.detector import DetectorConfig
from app.anomaly.kafka_adapter import (
    KafkaAnomalyPublisher,
    VitalsConsumerWorker,
    consumer_config,
    producer_config,
)
from app.anomaly.service import AnomalyDetectionService
from app.api import assistant, briefings
from app.api.health import HealthCheck
from app.assistant.conversations import InMemoryConversationStore
from app.assistant.mcp_client import HttpMcpSessionFactory
from app.assistant.service import AssistantService
from app.assistant.token_exchange import KeycloakTokenExchanger
from app.briefing.service import BriefingService
from app.config import Settings
from app.llm.anthropic_adapter import AnthropicAdapter
from app.llm.ollama_adapter import OllamaAdapter
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.privacy.pseudonymize import Pseudonymizer
from app.security.jwt import HttpJwksProvider, JwtValidator

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

_log = logging.getLogger(__name__)


class BackgroundWorker(Protocol):
    def start(self) -> None: ...

    def stop(self) -> None: ...


@dataclass
class LlmCheck:
    """Readiness detail `checks.llm`: UP when a model is configured and its circuit is not open (non-critical)."""

    service: BriefingService
    name: str = "llm"
    critical: bool = False

    def is_up(self) -> bool:
        return self.service.llm_available


@dataclass
class Container:
    settings: Settings
    jwt_validator: JwtValidator
    llm_label: str
    health_checks: list[HealthCheck] = field(default_factory=list)
    routers: list[APIRouter] = field(default_factory=list)
    background_workers: list[BackgroundWorker] = field(default_factory=list)
    briefing_service: BriefingService | None = None
    assistant_service: AssistantService | None = None
    closers: list[Callable[[], Awaitable[None]]] = field(default_factory=list)

    async def aclose(self) -> None:
        """Release network clients."""
        for close in self.closers:
            await close()


def load_pseudonymizer(settings: Settings) -> Pseudonymizer:
    try:
        return Pseudonymizer.from_seed(settings.seed_data_path)
    except OSError:
        _log.warning("jeu de données de référence introuvable : dictionnaire de noms vide")
        return Pseudonymizer()


def build_primary_llm(settings: Settings) -> AnthropicAdapter | OllamaAdapter | None:
    """The configured LLM adapter, or None (rules only) when none is usable (e.g. no API key)."""
    match settings.llm_provider:
        case "anthropic":
            key = settings.anthropic_key()
            if key is None:
                _log.warning("ANTHROPIC_API_KEY absente : fiches et assistant produits par les règles")
                return None
            return AnthropicAdapter.create(api_key=key, model=settings.llm_model, effort=settings.llm_effort)
        case "ollama":
            return OllamaAdapter.create(base_url=settings.ollama_base_url, model=settings.ollama_model)
        case _:
            return None


def build_container(settings: Settings) -> Container:
    validator = JwtValidator(
        issuer=settings.keycloak_issuer,
        audiences=[settings.keycloak_audience],
        jwks=HttpJwksProvider(settings.keycloak_jwks_url),
    )
    primary = build_primary_llm(settings)
    pseudonymizer = load_pseudonymizer(settings)
    rules = RulesAdapter()
    briefing_service = BriefingService(
        pseudonymizer=pseudonymizer,
        primary=primary,
        rules=rules,
        deadline_seconds=settings.llm_timeout_seconds,
        breaker=CircuitBreaker(failure_threshold=3, reset_after_seconds=30.0),
    )
    exchanger = KeycloakTokenExchanger(
        token_url=settings.keycloak_token_url,
        client_id=settings.keycloak_client_id,
        client_secret=settings.keycloak_client_secret.get_secret_value() if settings.keycloak_client_secret else "",
        audience=settings.mcp_token_audience,
        scope=settings.mcp_token_scope or None,
    )
    assistant_service = AssistantService(
        primary=primary,
        rules=rules,
        exchanger=exchanger,
        mcp=HttpMcpSessionFactory(settings.mcp_server_url),
        store=InMemoryConversationStore(),
        pseudonymizer=pseudonymizer,
        # Own circuit: assistant failures (long tool loops) must not cut emergency briefings off the model.
        breaker=CircuitBreaker(failure_threshold=3, reset_after_seconds=30.0),
        step_timeout_seconds=settings.llm_timeout_seconds,
        deadline_seconds=settings.assistant_timeout_seconds,
    )
    closers: list[Callable[[], Awaitable[None]]] = [exchanger.aclose]
    if primary is not None:
        closers.append(primary.aclose)
    container = Container(
        settings=settings,
        jwt_validator=validator,
        llm_label=primary.name if primary else "rules",
        health_checks=[LlmCheck(briefing_service)],
        routers=[briefings.router, assistant.router],
        briefing_service=briefing_service,
        assistant_service=assistant_service,
        closers=closers,
    )
    if settings.anomaly_enabled:
        worker = build_anomaly_worker(settings)
        container.background_workers.append(worker)
        container.health_checks.insert(0, worker)
    return container


def build_anomaly_worker(settings: Settings) -> VitalsConsumerWorker:
    """Kafka wiring of the streaming anomaly detection (confluent-kafka, see docs/adr-001-kafka-client.md)."""
    from confluent_kafka import Consumer, Producer

    producer = Producer(producer_config(settings.kafka_bootstrap))
    service = AnomalyDetectionService(
        KafkaAnomalyPublisher(producer), DetectorConfig(), max_patients=settings.anomaly_max_patients
    )
    return VitalsConsumerWorker(
        consumer_factory=lambda on_error: Consumer(
            consumer_config(settings.kafka_bootstrap, settings.kafka_group_id, on_error)
        ),
        producer=producer,
        service=service,
    )
