"""Ollama adapter against a fake `/api/chat` (structured output via `format`, function tools)."""

from __future__ import annotations

import json
from datetime import date
from typing import Any

import httpx2
import pytest

from app.briefing.context import build_context
from app.briefing.models import BriefingRequest
from app.llm.ollama_adapter import OllamaAdapter
from app.llm.port import BriefingContext, LlmError, LlmInvalidOutput, ToolResult, ToolSpec
from app.privacy.pseudonymize import Pseudonymizer
from tests.conftest import SEED_PATH
from tests.fixtures import briefing_request_payload
from tests.test_anthropic_adapter import SHEET


@pytest.fixture(scope="module")
def context() -> BriefingContext:
    pseudonymizer = Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17))
    return build_context(BriefingRequest.model_validate(briefing_request_payload()), pseudonymizer)


def _adapter(replies: list[dict[str, Any] | int], seen: list[dict[str, Any]]) -> OllamaAdapter:
    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(json.loads(request.content))
        reply = replies.pop(0)
        return httpx2.Response(reply) if isinstance(reply, int) else httpx2.Response(200, json=reply)

    client = httpx2.AsyncClient(base_url="http://ollama.test", transport=httpx2.MockTransport(handler))
    return OllamaAdapter(client=client, model="qwen3.5:4b")


async def test_briefing_requests_json_schema_format(context: BriefingContext) -> None:
    seen: list[dict[str, Any]] = []
    reply = {"model": "qwen3.5:4b", "message": {"role": "assistant", "content": json.dumps(SHEET)}, "done": True}
    result = await _adapter([reply], seen).generate_briefing(context)
    assert result.model == "ollama/qwen3.5:4b"
    assert seen[0]["format"]["type"] == "object"
    assert seen[0]["stream"] is False


@pytest.mark.parametrize(
    ("reply", "error"),
    [
        (500, LlmError),
        ({"message": {"content": "pas du JSON"}, "done": True}, LlmInvalidOutput),
        ({"message": {"content": "{"}, "done": True, "done_reason": "length"}, LlmInvalidOutput),
    ],
    ids=["http-error", "not-json", "truncated"],
)
async def test_briefing_failures_are_reported(
    context: BriefingContext, reply: dict[str, Any] | int, error: type[Exception]
) -> None:
    with pytest.raises(error):
        await _adapter([reply], []).generate_briefing(context)


async def test_conversation_maps_function_tool_calls() -> None:
    seen: list[dict[str, Any]] = []
    replies: list[dict[str, Any] | int] = [
        {
            "model": "qwen3.5:4b",
            "message": {
                "role": "assistant",
                "content": "",
                "tool_calls": [{"function": {"name": "find_available_slots", "arguments": {"specialty": "X"}}}],
            },
        },
        {"model": "qwen3.5:4b", "message": {"role": "assistant", "content": "Voici les créneaux."}},
    ]
    tools = [ToolSpec("find_available_slots", "Créneaux", {"type": "object", "properties": {}})]
    conversation = _adapter(replies, seen).start_conversation(
        system="Assistant",
        history=[("user", "Bonjour"), ("assistant", "Bonjour !")],
        user_message="Créneaux ?",
        tools=tools,
    )
    first = await conversation.step()
    assert first.tool_calls[0].name == "find_available_slots"
    assert first.tool_calls[0].arguments == {"specialty": "X"}
    conversation.add_tool_results([ToolResult(first.tool_calls[0].call_id, '{"slots": []}')])
    second = await conversation.step()
    assert second.finished
    assert second.text == "Voici les créneaux."
    assert seen[1]["messages"][-1] == {"role": "tool", "content": '{"slots": []}', "tool_name": "find_available_slots"}
    assert seen[0]["tools"][0]["function"]["name"] == "find_available_slots"
