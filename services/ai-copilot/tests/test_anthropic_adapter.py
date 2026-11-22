"""Anthropic adapter against a fake Messages API (real SDK, real SSE wire format, no network)."""

from __future__ import annotations

import json
from datetime import date

import pytest

from app.briefing.context import build_context
from app.briefing.models import BriefingRequest
from app.llm.anthropic_adapter import FALLBACK_BETA, AnthropicAdapter
from app.llm.port import BriefingContext, LlmError, LlmInvalidOutput, LlmRefusal, ToolResult, ToolSpec
from app.privacy.pseudonymize import Pseudonymizer
from tests.anthropic_fakes import (
    FakeMessagesApi,
    message_end,
    message_start,
    text_block,
    thinking_block,
    tool_use_block,
)
from tests.conftest import SEED_PATH
from tests.fixtures import briefing_request_payload

SHEET = {
    "summary": "Homme de 67 ans, tachycarde à 132/min ; NEWS2 = 9 (risque élevé). Ambulance dépêchée.",
    "findings": [{"statement": "Fréquence cardiaque à 132/min, en hausse.", "sourceRef": "vitals.HEART_RATE"}],
    "recommendations": ["Évaluation médicale immédiate."],
    "allergies": ["Pénicilline (sévère)"],
    "currentTreatments": ["Bisoprolol — 1 comprimé le matin"],
    "coverageNote": "Droits CNAM ouverts.",
}


@pytest.fixture(scope="module")
def context() -> BriefingContext:
    pseudonymizer = Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17))
    return build_context(BriefingRequest.model_validate(briefing_request_payload()), pseudonymizer)


def _adapter(api: FakeMessagesApi) -> AnthropicAdapter:
    return AnthropicAdapter(client=api.client(), model="claude-opus-5-5", effort="low")


async def test_briefing_uses_structured_output_adaptive_thinking_and_server_side_fallbacks(
    context: BriefingContext,
) -> None:
    api = FakeMessagesApi(
        [[message_start(), *thinking_block(0), *text_block(1, json.dumps(SHEET)), *message_end("end_turn")]]
    )
    result = await _adapter(api).generate_briefing(context)

    assert result.model == "claude-opus-5-5"
    assert result.sheet.findings[0].source_ref == "vitals.HEART_RATE"
    headers, body = api.requests[0]
    assert FALLBACK_BETA in headers["anthropic-beta"]
    assert body["model"] == "claude-opus-5-5"
    assert body["stream"] is True
    assert body["fallbacks"] == "default"
    assert body["thinking"] == {"type": "adaptive"}
    assert body["output_config"]["effort"] == "low"
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["messages"][-1]["role"] == "user", "no assistant prefill"
    assert "patient-7f3a91c2" not in json.dumps(body, ensure_ascii=False)


async def test_refusal_is_detected_before_reading_content(context: BriefingContext) -> None:
    stop_details = {"type": "refusal", "category": "bio", "explanation": "declined"}
    api = FakeMessagesApi([[message_start(), *message_end("refusal", stop_details)]])
    with pytest.raises(LlmRefusal) as raised:
        await _adapter(api).generate_briefing(context)
    assert raised.value.category == "bio"


async def test_truncated_output_is_invalid(context: BriefingContext) -> None:
    api = FakeMessagesApi([[message_start(), *text_block(0, '{"summary": "Homme'), *message_end("max_tokens")]])
    with pytest.raises(LlmInvalidOutput):
        await _adapter(api).generate_briefing(context)


async def test_non_schema_output_is_invalid(context: BriefingContext) -> None:
    api = FakeMessagesApi([[message_start(), *text_block(0, '{"summary": "x"}'), *message_end("end_turn")]])
    with pytest.raises(LlmInvalidOutput):
        await _adapter(api).generate_briefing(context)


async def test_api_errors_are_not_retried_by_the_sdk(context: BriefingContext) -> None:
    api = FakeMessagesApi([529, 529])
    with pytest.raises(LlmError) as raised:
        await _adapter(api).generate_briefing(context)
    assert len(api.requests) == 1
    assert raised.value.status == 529
    assert raised.value.error_class  # SDK exception class, for the logs


async def test_conversation_round_trip_keeps_thinking_blocks_and_batches_tool_results() -> None:
    api = FakeMessagesApi(
        [
            [
                message_start(),
                *thinking_block(0, "sig-turn-1"),
                *tool_use_block(1, "toolu_1", "get_patient_summary", {}),
                *message_end("tool_use"),
            ],
            [message_start(), *text_block(0, "Votre prochain rendez-vous est demain à 9 h."), *message_end("end_turn")],
        ]
    )
    tools = [ToolSpec("get_patient_summary", "Résumé du patient", {"type": "object", "properties": {}})]
    conversation = _adapter(api).start_conversation(
        system="Assistant", history=[], user_message="Mon prochain rendez-vous ?", tools=tools
    )

    first = await conversation.step()
    assert not first.finished
    assert [(c.call_id, c.name) for c in first.tool_calls] == [("toolu_1", "get_patient_summary")]
    conversation.add_tool_results([ToolResult("toolu_1", '{"upcomingAppointments": []}')])
    second = await conversation.step()

    assert second.finished
    assert second.text.startswith("Votre prochain rendez-vous")
    assert conversation.model == "claude-opus-5-5"
    _, first_body = api.requests[0]
    assert first_body["tools"][0]["eager_input_streaming"] is True
    _, body = api.requests[1]
    assistant_turn, tool_turn = body["messages"][-2], body["messages"][-1]
    assert assistant_turn["role"] == "assistant"
    assert assistant_turn["content"][0] == {"type": "thinking", "thinking": "", "signature": "sig-turn-1"}
    assert tool_turn == {
        "role": "user",
        "content": [
            {
                "type": "tool_result",
                "tool_use_id": "toolu_1",
                "content": '{"upcomingAppointments": []}',
                "is_error": False,
            }
        ],
    }


async def test_tool_calls_before_a_mid_output_fallback_are_dropped() -> None:
    fallback = {
        "type": "content_block_start",
        "index": 1,
        "content_block": {"type": "fallback", "from": {"model": "claude-opus-5-5"}, "to": {"model": "claude-opus-4-8"}},
    }
    api = FakeMessagesApi(
        [
            [
                message_start(),
                *tool_use_block(0, "toolu_declined", "book_appointment", {"slotId": "x", "reason": "y"}),
                fallback,
                {"type": "content_block_stop", "index": 1},
                *tool_use_block(2, "toolu_kept", "get_patient_summary", {}),
                *message_end("tool_use"),
            ]
        ]
    )
    tools = [ToolSpec("get_patient_summary", "Résumé", {"type": "object", "properties": {}})]
    conversation = _adapter(api).start_conversation(system="s", history=[], user_message="m", tools=tools)
    step = await conversation.step()
    assert [call.call_id for call in step.tool_calls] == ["toolu_kept"]
