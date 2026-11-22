"""OAuth 2.0 Token Exchange (RFC 8693) against Keycloak, as the confidential client `svc-ai`.

The patient's access token (audience `nabd-api` + `svc-ai`, scope `delegate-ai`) is exchanged for a token whose
audience is the MCP server (`svc-mcp`, scope `delegate-mcp`): same subject and roles, narrower audience — the
MCP server never receives a token that the rest of the platform would accept from the patient directly.
"""

from __future__ import annotations

import hashlib
import time
from collections import OrderedDict
from collections.abc import Callable

import httpx2

from app.assistant.ports import TokenExchangeError

GRANT_TYPE = "urn:ietf:params:oauth:grant-type:token-exchange"
ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token"  # noqa: S105 — a URN, not a secret


class KeycloakTokenExchanger:
    def __init__(
        self,
        *,
        token_url: str,
        client_id: str,
        client_secret: str,
        audience: str,
        scope: str | None,
        http: httpx2.AsyncClient | None = None,
        clock: Callable[[], float] = time.monotonic,
        cache_size: int = 500,
    ) -> None:
        self._token_url = token_url
        self._client_id = client_id
        self._client_secret = client_secret
        self._audience = audience
        self._scope = scope
        self._http = http or httpx2.AsyncClient(timeout=httpx2.Timeout(5.0))
        self._clock = clock
        self._cache: OrderedDict[str, tuple[str, float]] = OrderedDict()
        self._cache_size = cache_size

    async def aclose(self) -> None:
        await self._http.aclose()

    async def exchange(self, subject_token: str) -> str:
        key = hashlib.sha256(subject_token.encode("utf-8")).hexdigest()
        cached = self._cache.get(key)
        if cached is not None and cached[1] > self._clock():
            return cached[0]
        form = {
            "grant_type": GRANT_TYPE,
            "subject_token": subject_token,
            "subject_token_type": ACCESS_TOKEN_TYPE,
            "requested_token_type": ACCESS_TOKEN_TYPE,
            "audience": self._audience,
        }
        if self._scope:
            form["scope"] = self._scope
        try:
            response = await self._http.post(self._token_url, data=form, auth=(self._client_id, self._client_secret))
        except httpx2.HTTPError as error:
            raise TokenExchangeError("serveur d'autorisation injoignable") from error
        if response.status_code != 200:
            raise TokenExchangeError(f"échange de jeton refusé (HTTP {response.status_code})")
        try:
            body = response.json()
            token = str(body["access_token"])
            expires_in = float(body.get("expires_in", 60))
        except (ValueError, KeyError, TypeError) as error:
            raise TokenExchangeError("réponse d'échange de jeton illisible") from error
        if token == subject_token:
            raise TokenExchangeError("le serveur d'autorisation a renvoyé le jeton du patient")
        self._cache[key] = (token, self._clock() + max(expires_in - 15.0, 0.0))
        if len(self._cache) > self._cache_size:
            self._cache.popitem(last=False)
        return token
