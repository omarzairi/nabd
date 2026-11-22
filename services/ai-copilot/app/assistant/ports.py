"""Outbound ports of the assistant: token exchange (RFC 8693) and the MCP tool gateway."""

from __future__ import annotations

from collections.abc import Mapping
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from typing import Any, Protocol

from app.llm.port import ToolSpec


class TokenExchangeError(Exception):
    """The authorisation server refused or failed the token exchange."""


class McpUnavailableError(Exception):
    """The MCP server cannot be reached or rejected the session."""


@dataclass(frozen=True)
class ToolOutcome:
    is_error: bool
    text: str
    structured: Any = None


class TokenExchanger(Protocol):
    async def exchange(self, subject_token: str) -> str:
        """A token for the MCP server, delegated from the caller's token (never the caller's token itself)."""
        ...


class McpToolGateway(Protocol):
    async def list_tools(self) -> list[ToolSpec]: ...

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> ToolOutcome: ...


class McpSessionFactory(Protocol):
    def open(self, access_token: str) -> AbstractAsyncContextManager[McpToolGateway]: ...
