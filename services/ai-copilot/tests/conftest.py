"""Shared fixtures: a local RSA signing key standing in for Keycloak, token factory, generated protobuf."""

from __future__ import annotations

import importlib
import subprocess
import sys
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt import PyJWK

SERVICE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = SERVICE_DIR.parent.parent
SEED_PATH = REPO_ROOT / "contracts" / "seed" / "seed-data.yaml"
ISSUER = "http://localhost:8000/auth/realms/nabd"
AUDIENCE = "nabd-api"
KID = "test-key"
AHMED_ID = "0190a000-0000-7000-8000-000000000001"


def pytest_configure(config: pytest.Config) -> None:
    """Generate the protobuf modules from the contracts once, when missing (they are never committed)."""
    if not (SERVICE_DIR / "gen" / "nabd" / "events" / "v1" / "vitals_event_pb2.py").exists():
        subprocess.run([sys.executable, str(SERVICE_DIR / "tools" / "gen_proto.py")], check=True)  # noqa: S603
        # `gen/` did not exist when the import system first scanned `sys.path` (pythonpath = [".", "gen"]): drop the
        # cached negative lookup so that the freshly generated `nabd` package is importable (fresh clone, CI).
        importlib.invalidate_caches()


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
        audience: str | list[str] = AUDIENCE,
        issuer: str = ISSUER,
        expires_in: int = 300,
        azp: str = "nabd-web",
        subject: str | None = None,
    ) -> str:
        now = int(time.time())
        claims: dict[str, Any] = {
            "iss": issuer,
            "sub": subject or str(uuid.uuid4()),
            "aud": audience,
            "azp": azp,
            "iat": now,
            "exp": now + expires_in,
            "realm_access": {"roles": roles},
            "preferred_username": "test.user",
        }
        if patient_id:
            claims["patient_id"] = patient_id
        return jwt.encode(claims, signing_key, algorithm="RS256", headers={"kid": KID})

    return factory
