"""MCP client adapter (official `mcp` SDK v2, Streamable HTTP, spec 2026-07-28) of the `McpToolGateway` port."""

from __future__ import annotations

from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from typing import Any

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from mcp.shared.exceptions import MCPError

from app.assistant.ports import McpToolGateway, McpUnavailableError, ToolOutcome
from app.llm.port import ToolSpec
from app.observability.tracing import current_traceparent


class McpClientGateway:
    """Tools of one MCP session."""

    def __init__(self, client: Client) -> None:
        self._client = client

    async def list_tools(self) -> list[ToolSpec]:
        try:
            result = await self._client.list_tools()
        except (MCPError, httpx2.HTTPError) as error:
            raise McpUnavailableError("liste des outils MCP indisponible") from error
        return [ToolSpec(tool.name, tool.description or "", tool.input_schema) for tool in result.tools]

    async def call_tool(self, name: str, arguments: Mapping[str, Any]) -> ToolOutcome:
        try:
            result = await self._client.call_tool(name, dict(arguments))
        except (MCPError, httpx2.HTTPError) as error:
            return ToolOutcome(is_error=True, text=f"Appel de l'outil {name} impossible : {type(error).__name__}.")
        text = "\n".join(block.text for block in result.content if block.type == "text")
        return ToolOutcome(is_error=result.is_error, text=text, structured=result.structured_content)


class HttpMcpSessionFactory:
    """Opens a Streamable HTTP session to `MCP_SERVER_URL` authenticated with the *exchanged* token."""

    def __init__(
        self,
        url: str,
        *,
        timeout_seconds: float = 15.0,
        transport: httpx2.AsyncBaseTransport | None = None,
    ) -> None:
        self._url = url
        self._timeout = timeout_seconds
        self._transport = transport

    @asynccontextmanager
    async def open(self, access_token: str) -> AsyncIterator[McpToolGateway]:
        headers = {"Authorization": f"Bearer {access_token}", "traceparent": current_traceparent()}
        async with httpx2.AsyncClient(
            headers=headers, timeout=httpx2.Timeout(self._timeout), transport=self._transport
        ) as http:
            try:
                async with Client(streamable_http_client(self._url, http_client=http)) as client:
                    yield McpClientGateway(client)
            except BaseException as error:
                # The SDK runs on anyio task groups: failures arrive wrapped in (nested) exception groups.
                leaf = _single_leaf(error)
                if isinstance(leaf, _TRANSPORT_ERRORS):
                    raise McpUnavailableError("serveur MCP injoignable ou session refusée") from error
                if leaf is not error and isinstance(leaf, Exception):
                    raise leaf from error
                raise


_TRANSPORT_ERRORS = (MCPError, httpx2.HTTPError, OSError)


def _single_leaf(error: BaseException) -> BaseException:
    while isinstance(error, BaseExceptionGroup) and len(error.exceptions) == 1:
        error = error.exceptions[0]
    return error
