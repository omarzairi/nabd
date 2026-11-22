"""JWKS key providers (Keycloak signing keys)."""

from __future__ import annotations

import asyncio
import time
from typing import Any, Protocol

import httpx2
import jwt
from jwt import PyJWK


class KeyNotFoundError(Exception):
    """No usable signing key for the token's `kid`."""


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
            raise KeyNotFoundError("clé de signature inconnue")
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
                    raise KeyNotFoundError("JWKS indisponible") from error
                return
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
    def __init__(self, keys: dict[str | None, PyJWK]) -> None:
        self._keys = keys

    async def key_for(self, kid: str | None) -> PyJWK:
        key = self._keys.get(kid)
        if key is None:
            raise KeyNotFoundError("clé de signature inconnue")
        return key
