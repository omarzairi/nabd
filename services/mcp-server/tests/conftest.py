"""Fixtures: a local RSA key standing in for Keycloak, a fake gateway + Keycloak token endpoint, an MCP client."""

from __future__ import annotations

import json
import time
import uuid
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import httpx2
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt import PyJWK
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from starlette.applications import Starlette

from app.auth.jwks import StaticJwksProvider
from app.auth.token_exchange import KeycloakTokenExchanger
from app.config import Settings
from app.downstream.gateway import PlatformGateway
from app.reference import ReferenceData
from app.server import Dependencies, build_app

REPO_ROOT = Path(__file__).resolve().parents[3]
SEED_PATH = REPO_ROOT / "contracts" / "seed" / "seed-data.yaml"
ISSUER = "http://localhost:8000/auth/realms/nabd"
RESOURCE = "http://localhost:8000/mcp"
KID = "test-key"
AHMED_ID = "0190a000-0000-7000-8000-000000000001"
FATMA_ID = "0190a000-0000-7000-8000-000000000002"
BELHADJ_ID = "0190a000-0000-7000-8001-000000000001"
SLOT_ID = "0190a000-0000-7000-8002-000000000002"


@pytest.fixture(scope="session")
def signing_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture(scope="session")
def public_jwk(signing_key: rsa.RSAPrivateKey) -> PyJWK:
    jwk_dict = jwt.algorithms.RSAAlgorithm.to_jwk(signing_key.public_key(), as_dict=True)
    jwk_dict.update({"kid": KID, "alg": "RS256", "use": "sig"})
    return PyJWK(jwk_dict)


TokenFactory = Callable[..., str]


@pytest.fixture(scope="session")
def make_token(signing_key: rsa.RSAPrivateKey) -> TokenFactory:
    def factory(
        *,
        roles: list[str],
        patient_id: str | None = None,
        audience: str | list[str] = ("nabd-api", "svc-mcp"),  # type: ignore[assignment]
        scope: str = "openid profile delegate-mcp",
        issuer: str = ISSUER,
        expires_in: int = 300,
        subject: str | None = None,
    ) -> str:
        now = int(time.time())
        claims: dict[str, Any] = {
            "iss": issuer,
            "sub": subject or str(uuid.uuid4()),
            "aud": list(audience) if not isinstance(audience, str) else audience,
            "azp": "nabd-web",
            "scope": scope,
            "iat": now,
            "exp": now + expires_in,
            "realm_access": {"roles": roles},
        }
        if patient_id:
            claims["patient_id"] = patient_id
        return jwt.encode(claims, signing_key, algorithm="RS256", headers={"kid": KID})

    return factory


@dataclass
class FakePlatform:
    """Keycloak token endpoint + APISIX gateway, recording every request."""

    gateway_requests: list[httpx2.Request] = field(default_factory=list)
    exchange_forms: list[dict[str, str]] = field(default_factory=list)
    graphql: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None
    routes: dict[tuple[str, str], Callable[[httpx2.Request], httpx2.Response]] = field(default_factory=dict)

    def keycloak(self, request: httpx2.Request) -> httpx2.Response:
        form = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        self.exchange_forms.append(form)
        return httpx2.Response(200, json={"access_token": f"delegated::{len(self.exchange_forms)}", "expires_in": 300})

    def gateway(self, request: httpx2.Request) -> httpx2.Response:
        self.gateway_requests.append(request)
        if request.url.path == "/api/graphql" and self.graphql is not None:
            body = json.loads(request.content)
            return httpx2.Response(200, json={"data": self.graphql(body["query"], body.get("variables") or {})})
        handler = self.routes.get((request.method, request.url.path))
        if handler is None:
            return httpx2.Response(404, json={"type": "about:blank", "title": "Not found", "status": 404})
        return handler(request)


@pytest.fixture
def platform() -> FakePlatform:
    return FakePlatform()


@pytest.fixture
def app(public_jwk: PyJWK, platform: FakePlatform) -> Starlette:
    settings = Settings(
        mcp_resource_url=RESOURCE,
        mcp_authorization_server=ISSUER,
        keycloak_issuer=ISSUER,
        gateway_base_url="http://api-gateway:9080",
        seed_data_path=SEED_PATH,
    )
    deps = Dependencies(
        jwks=StaticJwksProvider({KID: public_jwk}),
        exchanger=KeycloakTokenExchanger(
            token_url="http://keycloak:8080/token",
            client_id="svc-mcp",
            client_secret="s3cret",
            audience="nabd-api",
            http=httpx2.AsyncClient(transport=httpx2.MockTransport(platform.keycloak)),
        ),
        gateway=PlatformGateway(settings.gateway_base_url, transport=httpx2.MockTransport(platform.gateway)),
        reference=ReferenceData.load(SEED_PATH),
    )
    return build_app(settings, deps)


@asynccontextmanager
async def mcp_client(app: Starlette, token: str | None) -> AsyncIterator[Client]:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    async with (
        app.router.lifespan_context(app),
        httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), headers=headers) as http,
        Client(streamable_http_client("http://localhost:8000/mcp", http_client=http)) as client,
    ):
        yield client


@asynccontextmanager
async def http_client(app: Starlette) -> AsyncIterator[httpx2.AsyncClient]:
    async with (
        app.router.lifespan_context(app),
        httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url="http://localhost:8000") as http,
    ):
        yield http
