"""FastAPI application factory and process entry point (`python -m app.main`)."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI

from app.api import health
from app.api.problems import install_problem_handlers
from app.config import Settings
from app.container import Container, build_container
from app.observability.logging import configure_logging
from app.observability.tracing import configure_tracing

_log = logging.getLogger(__name__)


def create_app(container: Container) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        for worker in container.background_workers:
            worker.start()
        _log.info("ai-copilot démarré", extra={"llm_provider": container.llm_label})
        try:
            yield
        finally:
            for worker in reversed(container.background_workers):
                worker.stop()
            await container.aclose()
            _log.info("ai-copilot arrêté")

    app = FastAPI(
        title="Nabd — API du copilote IA",
        version="1.0.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
    )
    app.state.container = container
    install_problem_handlers(app)
    app.include_router(health.router)
    for router in container.routers:
        app.include_router(router)
    return app


def create_default_app() -> FastAPI:
    settings = Settings()
    configure_logging(settings.service_name)
    provider = configure_tracing(settings.service_name)
    app = create_app(build_container(settings))
    if provider is not None:
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

        FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, excluded_urls="health/live,health/ready")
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
