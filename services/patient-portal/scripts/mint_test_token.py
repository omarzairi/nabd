"""Mints a Testing-only HS256 access token for the contract tests (ruling R4).

The key below exists only for the `Testing` environment: the service refuses to start with
Auth__TestSigningKey in any other environment. Roles admin + service with azp svc-orchestrator reach every operation.
Usage: uv run --no-project --with pyjwt python -I scripts/mint_test_token.py
"""

import time

import jwt

TESTING_KEY = "nabd-portal-testing-only-signing-key-0123456789"

now = int(time.time())
claims = {
    "iss": "http://localhost:8000/auth/realms/nabd",
    "aud": "nabd-api",
    "sub": "schemathesis",
    "iat": now - 60,
    "nbf": now - 60,
    "exp": now + 4 * 3600,
    "azp": "svc-orchestrator",
    "preferred_username": "service-account-svc-orchestrator",
    "realm_access": {"roles": ["admin", "service"]},
}
print(jwt.encode(claims, TESTING_KEY, algorithm="HS256"))
