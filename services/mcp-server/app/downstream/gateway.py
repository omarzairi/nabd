"""Client of the platform APIs through APISIX (`GATEWAY_BASE_URL`): portal REST, hub REST/FHIR, dashboard GraphQL.

Every call carries a `DelegatedToken` obtained by token exchange — the type system keeps the incoming MCP token
out of this module. Errors become `DownstreamError` with a French message for the model / the user.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

import httpx2

from app.auth.token_exchange import DelegatedToken
from app.observability.tracing import current_traceparent

PORTAL = "/api/portal/v1"
HUB = "/api/hub"
GRAPHQL = "/api/graphql"

_MESSAGES = {
    400: "requête refusée par la plateforme (paramètres invalides)",
    401: "authentification refusée par la plateforme",
    403: "accès refusé par la plateforme pour ce compte",
    404: "ressource introuvable",
    409: "conflit : la ressource vient d'être modifiée ou le créneau n'est plus libre",
    422: "demande incohérente",
    429: "trop de requêtes, réessayez dans un instant",
}


class DownstreamError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


class PlatformGateway:
    def __init__(
        self,
        base_url: str,
        *,
        timeout_seconds: float = 5.0,
        transport: httpx2.AsyncBaseTransport | None = None,
    ) -> None:
        self._client = httpx2.AsyncClient(
            base_url=base_url.rstrip("/"), timeout=httpx2.Timeout(timeout_seconds), transport=transport
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def request(
        self,
        method: str,
        path: str,
        token: DelegatedToken,
        *,
        params: Mapping[str, str] | None = None,
        body: Any = None,
        content_type: str = "application/json",
        headers: Mapping[str, str] | None = None,
    ) -> Any:
        request_headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, application/fhir+json, application/problem+json",
            "Accept-Language": "fr",
            "traceparent": current_traceparent(),
            **(headers or {}),
        }
        content = None
        if body is not None:
            content = json.dumps(body, ensure_ascii=False).encode("utf-8")
            request_headers["Content-Type"] = content_type
        try:
            response = await self._client.request(
                method, path, params=dict(params or {}), content=content, headers=request_headers
            )
        except httpx2.TimeoutException as error:
            raise DownstreamError(504, "le service de la plateforme ne répond pas") from error
        except httpx2.HTTPError as error:
            raise DownstreamError(502, "service de la plateforme injoignable") from error
        if response.status_code >= 400:
            raise DownstreamError(
                response.status_code, _MESSAGES.get(response.status_code, "service de la plateforme indisponible")
            )
        if not response.content:
            return None
        try:
            return response.json()
        except ValueError as error:
            raise DownstreamError(502, "réponse illisible de la plateforme") from error

    async def portal(self, method: str, path: str, token: DelegatedToken, **kwargs: Any) -> Any:
        return await self.request(method, f"{PORTAL}{path}", token, **kwargs)

    async def hub(self, method: str, path: str, token: DelegatedToken, **kwargs: Any) -> Any:
        return await self.request(method, f"{HUB}{path}", token, **kwargs)

    async def graphql(self, query: str, variables: Mapping[str, Any], token: DelegatedToken) -> dict[str, Any]:
        answer = await self.request("POST", GRAPHQL, token, body={"query": query, "variables": dict(variables)})
        if not isinstance(answer, dict):
            raise DownstreamError(502, "réponse GraphQL illisible")
        errors = answer.get("errors") or []
        if errors and not answer.get("data"):
            code = ((errors[0].get("extensions") or {}).get("code")) if isinstance(errors[0], dict) else None
            status = {"FORBIDDEN": 403, "UNAUTHENTICATED": 401, "NOT_FOUND": 404}.get(str(code), 502)
            raise DownstreamError(status, _MESSAGES.get(status, "erreur du tableau de bord clinique"))
        data = answer.get("data") or {}
        return data if isinstance(data, dict) else {}
