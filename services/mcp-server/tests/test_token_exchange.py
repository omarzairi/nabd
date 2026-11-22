"""RFC 8693 exchange as `svc-mcp` → audience `nabd-api` (Keycloak faked at the HTTP level)."""

from __future__ import annotations

import base64
from urllib.parse import parse_qs

import httpx2
import pytest

from app.auth.token_exchange import KeycloakTokenExchanger, TokenExchangeError


def _exchanger(handler: httpx2.MockTransport) -> KeycloakTokenExchanger:
    return KeycloakTokenExchanger(
        token_url="http://keycloak:8080/token",
        client_id="svc-mcp",
        client_secret="s3cret",
        audience="nabd-api",
        http=httpx2.AsyncClient(transport=handler),
    )


async def test_exchange_is_a_confidential_client_rfc_8693_request() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return httpx2.Response(200, json={"access_token": "platform-token", "expires_in": 300})

    exchanger = _exchanger(httpx2.MockTransport(handler))
    assert await exchanger.exchange("mcp-token") == "platform-token"
    assert await exchanger.exchange("mcp-token") == "platform-token"
    assert len(seen) == 1
    form = {k: v[0] for k, v in parse_qs(seen[0].content.decode()).items()}
    assert form["grant_type"] == "urn:ietf:params:oauth:grant-type:token-exchange"
    assert form["subject_token"] == "mcp-token"
    assert form["subject_token_type"] == "urn:ietf:params:oauth:token-type:access_token"
    assert form["audience"] == "nabd-api"
    assert seen[0].headers["authorization"] == "Basic " + base64.b64encode(b"svc-mcp:s3cret").decode()


async def test_an_echoed_incoming_token_is_never_used_downstream() -> None:
    exchanger = _exchanger(
        httpx2.MockTransport(lambda _: httpx2.Response(200, json={"access_token": "mcp-token", "expires_in": 300}))
    )
    with pytest.raises(TokenExchangeError):
        await exchanger.exchange("mcp-token")


@pytest.mark.parametrize("status", [400, 401, 403, 500])
async def test_refused_exchange_raises(status: int) -> None:
    exchanger = _exchanger(httpx2.MockTransport(lambda _: httpx2.Response(status, json={"error": "invalid_request"})))
    with pytest.raises(TokenExchangeError):
        await exchanger.exchange("mcp-token")
