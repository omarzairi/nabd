"""A fake Messages API speaking the real SSE wire format, plugged into the official SDK via an HTTP transport."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import httpx2
from anthropic import AsyncAnthropic, DefaultAsyncHttpxClient

Event = dict[str, Any]


def message_start(model: str = "claude-opus-5-5") -> Event:
    return {
        "type": "message_start",
        "message": {
            "id": "msg_test",
            "type": "message",
            "role": "assistant",
            "model": model,
            "content": [],
            "stop_reason": None,
            "stop_sequence": None,
            "usage": {"input_tokens": 100, "output_tokens": 1},
        },
    }


def text_block(index: int, text: str) -> list[Event]:
    return [
        {"type": "content_block_start", "index": index, "content_block": {"type": "text", "text": ""}},
        {"type": "content_block_delta", "index": index, "delta": {"type": "text_delta", "text": text}},
        {"type": "content_block_stop", "index": index},
    ]


def thinking_block(index: int, signature: str = "sig-1") -> list[Event]:
    return [
        {
            "type": "content_block_start",
            "index": index,
            "content_block": {"type": "thinking", "thinking": "", "signature": ""},
        },
        {"type": "content_block_delta", "index": index, "delta": {"type": "signature_delta", "signature": signature}},
        {"type": "content_block_stop", "index": index},
    ]


def tool_use_block(index: int, call_id: str, name: str, arguments: dict[str, Any]) -> list[Event]:
    return [
        {
            "type": "content_block_start",
            "index": index,
            "content_block": {"type": "tool_use", "id": call_id, "name": name, "input": {}},
        },
        {
            "type": "content_block_delta",
            "index": index,
            "delta": {"type": "input_json_delta", "partial_json": json.dumps(arguments)},
        },
        {"type": "content_block_stop", "index": index},
    ]


def message_end(stop_reason: str, stop_details: dict[str, Any] | None = None) -> list[Event]:
    return [
        {
            "type": "message_delta",
            "delta": {"stop_reason": stop_reason, "stop_sequence": None, "stop_details": stop_details},
            "usage": {"output_tokens": 42},
        },
        {"type": "message_stop"},
    ]


def sse(events: list[Event]) -> bytes:
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


class FakeMessagesApi:
    """Records each request (headers + JSON body) and answers with scripted SSE streams or HTTP errors."""

    def __init__(self, responses: list[list[Event] | int]) -> None:
        self._responses = list(responses)
        self.requests: list[tuple[httpx2.Headers, dict[str, Any]]] = []

    def handler(self, request: httpx2.Request) -> httpx2.Response:
        self.requests.append((request.headers, json.loads(request.content)))
        response = self._responses.pop(0)
        if isinstance(response, int):
            return httpx2.Response(response, json={"type": "error", "error": {"type": "api_error", "message": "x"}})
        return httpx2.Response(200, content=sse(response), headers={"content-type": "text/event-stream"})

    def client(self) -> AsyncAnthropic:
        transport: Callable[[httpx2.Request], httpx2.Response] = self.handler
        return AsyncAnthropic(
            api_key="test-key",
            base_url="http://anthropic.test",
            max_retries=0,
            http_client=DefaultAsyncHttpxClient(transport=httpx2.MockTransport(transport)),
        )
