"""OAuth 2.0 Token Exchange (RFC 8693) as the confidential client `svc-mcp`, towards the audience `nabd-api`.

The incoming token (audience `svc-mcp`) is never relayed: every downstream call carries a token issued by Keycloak
for the platform APIs, on behalf of the same user (same subject, roles and `patient_id`) — design spec §8.3.
`DelegatedToken` makes the rule a type: the gateway client only accepts tokens produced here.
"""

from __future__ import annotations

import hashlib
import time
from collections import OrderedDict
from collections.abc import Callable
from typing import NewType

import httpx2

GRANT_TYPE = "urn:ietf:params:oauth:grant-type:token-exchange"
ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token"  # noqa: S105 — a URN, not a secret

DelegatedToken = NewType("DelegatedToken", str)


class TokenExchangeError(Exception):
    """Keycloak refused or failed the exchange."""


class KeycloakTokenExchanger:
    def __init__(
        self,
        *,
        token_url: str,
        client_id: str,
        client_secret: str,
        audience: str,
        http: httpx2.AsyncClient | None = None,
        clock: Callable[[], float] = time.monotonic,
        cache_size: int = 500,
    ) -> None:
        self._token_url = token_url
        self._client_id = client_id
        self._client_secret = client_secret
        self._audience = audience
        self._http = http or httpx2.AsyncClient(timeout=httpx2.Timeout(5.0))
        self._clock = clock
        self._cache: OrderedDict[str, tuple[DelegatedToken, float]] = OrderedDict()
        self._cache_size = cache_size

    async def aclose(self) -> None:
        await self._http.aclose()

    async def exchange(self, subject_token: str) -> DelegatedToken:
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
        try:
            response = await self._http.post(self._token_url, data=form, auth=(self._client_id, self._client_secret))
        except httpx2.HTTPError as error:
            raise TokenExchangeError("serveur d'autorisation injoignable") from error
        if response.status_code != 200:
            raise TokenExchangeError(f"échange de jeton refusé (HTTP {response.status_code})")
        try:
            body = response.json()
            token = DelegatedToken(str(body["access_token"]))
            expires_in = float(body.get("expires_in", 60))
        except (ValueError, KeyError, TypeError) as error:
            raise TokenExchangeError("réponse d'échange de jeton illisible") from error
        if token == subject_token:
            raise TokenExchangeError("le serveur d'autorisation a renvoyé le jeton entrant")
        self._cache[key] = (token, self._clock() + max(expires_in - 15.0, 0.0))
        if len(self._cache) > self._cache_size:
            self._cache.popitem(last=False)
        return token
