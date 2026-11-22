"""Shared plumbing of the tools: dependencies, delegation, errors, French results."""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Protocol

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult, TextContent

from app.auth.caller import Caller
from app.auth.token_exchange import DelegatedToken, TokenExchangeError
from app.downstream.gateway import DownstreamError, PlatformGateway
from app.reference import ReferenceData

TUNIS = timezone(timedelta(hours=1), "Africa/Tunis")  # UTC+1, no daylight saving since 2009
_DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
_MONTHS = [
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
]


class TokenExchanger(Protocol):
    async def exchange(self, subject_token: str) -> DelegatedToken: ...


@dataclass(frozen=True)
class ToolDeps:
    gateway: PlatformGateway
    exchanger: TokenExchanger
    reference: ReferenceData


async def delegated_token(deps: ToolDeps, caller: Caller) -> DelegatedToken:
    """RFC 8693: a token for the platform APIs on behalf of the caller; the incoming token is never forwarded."""
    try:
        return await deps.exchanger.exchange(caller.token)
    except TokenExchangeError as error:
        raise ToolError("Délégation refusée par le serveur d'autorisation ; réessayez plus tard.") from error


@contextmanager
def downstream(action: str) -> Iterator[None]:
    try:
        yield
    except DownstreamError as error:
        raise ToolError(f"{action} impossible : {error.message}.") from error


def result(text: str, data: Mapping[str, Any]) -> CallToolResult:
    """A French summary for people and models, plus the structured content for programs."""
    return CallToolResult(content=[TextContent(type="text", text=text)], structured_content=dict(data))


def french_datetime(value: str | None) -> str:
    """`2026-11-18T08:00:00Z` → `mercredi 18 novembre à 9 h 00` (heure de Tunis)."""
    if not value:
        return "date inconnue"
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(TUNIS)
    except ValueError:
        return value
    return f"{_DAYS[moment.weekday()]} {moment.day} {_MONTHS[moment.month - 1]} à {moment.hour} h {moment.minute:02d}"


def items(page: Any) -> list[dict[str, Any]]:
    """Items of a cursor page (`{items, nextCursor}`) or of a plain list."""
    if isinstance(page, dict):
        page = page.get("items", [])
    return [item for item in page or [] if isinstance(item, dict)]


def practitioner_label(practitioner: Mapping[str, Any]) -> str:
    title = practitioner.get("title")
    name = f"{practitioner.get('givenName', '')} {practitioner.get('familyName', '')}".strip()
    return f"{title} {name}" if title else name
