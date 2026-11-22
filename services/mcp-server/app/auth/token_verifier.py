"""`TokenVerifier` of the MCP SDK: local validation of Keycloak access tokens.

A token is accepted only if it was issued **for this MCP server** (audience `svc-mcp` — added by the
`delegate-mcp` client scope — or the resource URL): a token meant for the platform APIs alone is refused, which
prevents token passthrough and confused-deputy attacks (MCP authorization spec, "Token passthrough").
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from typing import Any

import jwt
from mcp.server.auth.provider import AccessToken

from app.auth.jwks import JwksProvider, KeyNotFoundError

ALLOWED_ALGORITHMS = ("RS256", "PS256", "ES256")
_log = logging.getLogger(__name__)


class KeycloakTokenVerifier:
    def __init__(
        self,
        *,
        issuer: str,
        accepted_audiences: Sequence[str],
        resource_url: str,
        jwks: JwksProvider,
        leeway_seconds: int = 30,
    ) -> None:
        self._issuer = issuer
        self._audiences = list(accepted_audiences)
        self._resource_url = resource_url
        self._jwks = jwks
        self._leeway = leeway_seconds

    async def verify_token(self, token: str) -> AccessToken | None:
        try:
            header = jwt.get_unverified_header(token)
            algorithm = header.get("alg")
            if algorithm not in ALLOWED_ALGORITHMS:
                return None
            key = await self._jwks.key_for(header.get("kid"))
            claims: dict[str, Any] = jwt.decode(
                token,
                key=key,
                algorithms=[algorithm],
                issuer=self._issuer,
                audience=self._audiences,
                leeway=self._leeway,
                options={"require": ["exp", "iat", "iss", "sub"]},
            )
        except (jwt.PyJWTError, KeyNotFoundError) as error:
            _log.info("jeton refusé", extra={"reason": type(error).__name__})
            return None
        audiences = claims.get("aud")
        audience_list = audiences if isinstance(audiences, list) else [audiences]
        return AccessToken(
            token=token,
            client_id=str(claims.get("azp") or claims.get("client_id") or ""),
            scopes=str(claims.get("scope", "")).split(),
            expires_at=int(claims["exp"]),
            resource=self._resource_url if self._resource_url in audience_list else None,
            subject=str(claims["sub"]),
            claims=claims,
        )
