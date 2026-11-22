"""Local JWT validation against the Keycloak JWKS (signature, `exp`, issuer, audience, realm roles)."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx2
import jwt
from jwt import PyJWK

ALLOWED_ALGORITHMS = ("RS256", "PS256", "ES256")


class InvalidTokenError(Exception):
    """The bearer token is missing, malformed, expired or not issued for this service."""


@dataclass(frozen=True)
class Principal:
    """The authenticated caller. `token` is kept only to be *exchanged* (RFC 8693), never forwarded or logged."""

    subject: str
    roles: frozenset[str]
    client_id: str | None
    patient_id: str | None
    username: str | None
    token: str = field(repr=False)

    def has_any_role(self, roles: Sequence[str]) -> bool:
        return any(role in self.roles for role in roles)


class JwksProvider(Protocol):
    async def key_for(self, kid: str | None) -> PyJWK: ...


class HttpJwksProvider:
    """Fetches and caches the JWKS; refreshes on an unknown `kid` at most every `min_refresh_seconds`."""

    def __init__(self, jwks_url: str, *, ttl_seconds: float = 300.0, min_refresh_seconds: float = 10.0) -> None:
        self._url = jwks_url
        self._ttl = ttl_seconds
        self._min_refresh = min_refresh_seconds
        self._keys: dict[str | None, PyJWK] = {}
        self._fetched_at = 0.0
        self._lock = asyncio.Lock()

    async def key_for(self, kid: str | None) -> PyJWK:
        now = time.monotonic()
        stale = now - self._fetched_at > self._ttl
        if stale or (kid not in self._keys and now - self._fetched_at > self._min_refresh):
            await self._refresh()
        key = self._keys.get(kid) or (self._keys.get(None) if len(self._keys) == 1 else None)
        if key is None:
            raise InvalidTokenError("clé de signature inconnue")
        return key

    async def _refresh(self) -> None:
        async with self._lock:
            try:
                async with httpx2.AsyncClient(timeout=5.0) as client:
                    response = await client.get(self._url)
                    response.raise_for_status()
                    document: dict[str, Any] = response.json()
            except (httpx2.HTTPError, ValueError) as error:
                if not self._keys:
                    raise InvalidTokenError("JWKS indisponible") from error
                return  # keep serving the cached keys
            keys: dict[str | None, PyJWK] = {}
            for entry in document.get("keys", []):
                if entry.get("use", "sig") != "sig":
                    continue
                try:
                    keys[entry.get("kid")] = PyJWK(entry)
                except jwt.PyJWTError:
                    continue
            if keys:
                self._keys = keys
            self._fetched_at = time.monotonic()


class StaticJwksProvider:
    """Fixed key set (tests, or a pinned key)."""

    def __init__(self, keys: dict[str | None, PyJWK]) -> None:
        self._keys = keys

    async def key_for(self, kid: str | None) -> PyJWK:
        key = self._keys.get(kid)
        if key is None:
            raise InvalidTokenError("clé de signature inconnue")
        return key


class JwtValidator:
    """Validates Keycloak access tokens for this service."""

    def __init__(
        self,
        *,
        issuer: str,
        audiences: Sequence[str],
        jwks: JwksProvider,
        leeway_seconds: int = 30,
    ) -> None:
        self._issuer = issuer
        self._audiences = list(audiences)
        self._jwks = jwks
        self._leeway = leeway_seconds

    async def validate(self, token: str) -> Principal:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError as error:
            raise InvalidTokenError("jeton mal formé") from error
        algorithm = header.get("alg")
        if algorithm not in ALLOWED_ALGORITHMS:
            raise InvalidTokenError("algorithme de signature refusé")
        key = await self._jwks.key_for(header.get("kid"))
        try:
            claims: dict[str, Any] = jwt.decode(
                token,
                key=key,
                algorithms=[algorithm],
                issuer=self._issuer,
                audience=self._audiences,
                leeway=self._leeway,
                options={"require": ["exp", "iat", "iss", "sub"]},
            )
        except jwt.PyJWTError as error:
            raise InvalidTokenError(str(error)) from error
        return principal_from_claims(claims, token)


def principal_from_claims(claims: dict[str, Any], token: str) -> Principal:
    realm_access = claims.get("realm_access") or {}
    roles = realm_access.get("roles") if isinstance(realm_access, dict) else None
    patient_id = claims.get("patient_id")
    return Principal(
        subject=str(claims["sub"]),
        roles=frozenset(str(role) for role in roles or []),
        client_id=claims.get("azp") or claims.get("client_id"),
        patient_id=str(patient_id) if patient_id else None,
        username=claims.get("preferred_username"),
        token=token,
    )
