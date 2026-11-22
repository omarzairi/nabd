"""RFC 8693 token exchange as `svc-ai` (Keycloak faked at the HTTP level)."""

from __future__ import annotations

import base64
from urllib.parse import parse_qs

import httpx2
import pytest

from app.assistant.ports import TokenExchangeError
from app.assistant.token_exchange import KeycloakTokenExchanger

TOKEN_URL = "http://keycloak.test/auth/realms/nabd/protocol/openid-connect/token"


def _exchanger(handler: httpx2.MockTransport, clock: list[float]) -> KeycloakTokenExchanger:
    return KeycloakTokenExchanger(
        token_url=TOKEN_URL,
        client_id="svc-ai",
        client_secret="s3cret",
        audience="svc-mcp",
        scope="delegate-mcp",
        http=httpx2.AsyncClient(transport=handler),
        clock=lambda: clock[0],
    )


async def test_exchange_request_follows_rfc_8693_and_is_cached() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return httpx2.Response(200, json={"access_token": "delegated", "expires_in": 300, "token_type": "Bearer"})

    clock = [0.0]
    exchanger = _exchanger(httpx2.MockTransport(handler), clock)
    assert await exchanger.exchange("patient-token") == "delegated"
    assert await exchanger.exchange("patient-token") == "delegated"
    assert len(seen) == 1, "cached until shortly before expiry"

    form = {k: v[0] for k, v in parse_qs(seen[0].content.decode()).items()}
    assert form == {
        "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
        "subject_token": "patient-token",
        "subject_token_type": "urn:ietf:params:oauth:token-type:access_token",
        "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
        "audience": "svc-mcp",
        "scope": "delegate-mcp",
    }
    assert seen[0].headers["authorization"] == "Basic " + base64.b64encode(b"svc-ai:s3cret").decode()

    clock[0] = 290.0
    await exchanger.exchange("patient-token")
    assert len(seen) == 2, "renewed near expiry"


@pytest.mark.parametrize("status", [400, 401, 403, 503])
async def test_refused_exchange_raises(status: int) -> None:
    exchanger = _exchanger(httpx2.MockTransport(lambda _: httpx2.Response(status, json={})), [0.0])
    with pytest.raises(TokenExchangeError):
        await exchanger.exchange("patient-token")


async def test_an_echoed_patient_token_is_never_used_towards_mcp() -> None:
    echo = httpx2.MockTransport(
        lambda _: httpx2.Response(200, json={"access_token": "patient-token", "expires_in": 60})
    )
    with pytest.raises(TokenExchangeError):
        await _exchanger(echo, [0.0]).exchange("patient-token")
