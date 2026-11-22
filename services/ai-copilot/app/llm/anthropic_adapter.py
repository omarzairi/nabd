"""Anthropic (Claude) adapter of the `LlmProvider` port — official `anthropic` SDK.

Choices (claude-api skill, Python):
- model from `LLM_MODEL` (default `claude-opus-5-5`), adaptive thinking with an explicit `output_config.effort`;
- streaming (`client.beta.messages.stream` + `get_final_message()`) so large `max_tokens` never hit HTTP timeouts;
- briefing: structured outputs (`output_config.format` = JSON schema), never an assistant prefill;
- server-side refusal fallbacks: `fallbacks="default"` with beta `server-side-fallback-2026-07-01` (a classifier
  decline is retried on Anthropic's recommended model inside the same call);
- `stop_reason` checked before reading `content`: `refusal` → `LlmRefusal`, `max_tokens` → `LlmInvalidOutput`;
- `max_retries=0`: the caller's deadline owns the time budget, the rules fallback owns recovery;
- assistant tools: `eager_input_streaming=True`; the caller validates every tool input against its schema.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import anthropic
from anthropic import AsyncAnthropic
from anthropic.types.beta import BetaContentBlock, BetaMessage, BetaMessageParam, BetaToolParam
from pydantic import ValidationError

from app.briefing.models import BriefingSheet
from app.briefing.prompt import BRIEFING_SYSTEM_PROMPT, SHEET_JSON_SCHEMA, render_briefing_request
from app.config import Effort
from app.llm.port import (
    AssistantStep,
    BriefingContext,
    LlmBriefing,
    LlmError,
    LlmInvalidOutput,
    LlmRefusal,
    ToolCallRequest,
    ToolResult,
    ToolSpec,
)

FALLBACK_BETA = "server-side-fallback-2026-07-01"
_ECHO_DROPPED_BEFORE_FALLBACK = {"thinking", "redacted_thinking", "tool_use", "server_tool_use"}


class AnthropicAdapter:
    name = "anthropic"

    def __init__(
        self,
        *,
        client: AsyncAnthropic,
        model: str,
        effort: Effort,
        briefing_max_tokens: int = 16000,
        chat_max_tokens: int = 16000,
    ) -> None:
        self._client = client
        self._model = model
        self._effort: Effort = effort
        self._briefing_max_tokens = briefing_max_tokens
        self._chat_max_tokens = chat_max_tokens

    @classmethod
    def create(cls, *, api_key: str, model: str, effort: Effort) -> AnthropicAdapter:
        client = AsyncAnthropic(
            api_key=api_key,
            max_retries=0,
            timeout=anthropic.Timeout(120.0, connect=5.0),
        )
        return cls(client=client, model=model, effort=effort)

    async def aclose(self) -> None:
        await self._client.close()

    # ------------------------------------------------------------------------------------------------- briefing
    async def generate_briefing(self, context: BriefingContext) -> LlmBriefing:
        message = await self._stream(
            max_tokens=self._briefing_max_tokens,
            system=BRIEFING_SYSTEM_PROMPT,
            messages=[{"role": "user", "content": render_briefing_request(context)}],
            output_config={"effort": self._effort, "format": {"type": "json_schema", "schema": SHEET_JSON_SCHEMA}},
        )
        text = "".join(block.text for block in message.content if block.type == "text")
        try:
            sheet = BriefingSheet.model_validate_json(text)
        except ValidationError as error:
            raise LlmInvalidOutput("sortie non conforme au schéma de la fiche") from error
        return LlmBriefing(sheet=sheet, model=message.model)

    # ------------------------------------------------------------------------------------------------- assistant
    def start_conversation(
        self,
        *,
        system: str,
        history: Sequence[tuple[str, str]],
        user_message: str,
        tools: Sequence[ToolSpec],
    ) -> AnthropicConversation:
        return AnthropicConversation(self, system=system, history=history, user_message=user_message, tools=tools)

    # ------------------------------------------------------------------------------------------------- transport
    async def _stream(self, **params: Any) -> BetaMessage:
        output_config = params.pop("output_config", {"effort": self._effort})
        try:
            async with self._client.beta.messages.stream(
                model=self._model,
                thinking={"type": "adaptive"},
                output_config=output_config,
                betas=[FALLBACK_BETA],
                fallbacks="default",
                **params,
            ) as stream:
                message = await stream.get_final_message()
        except anthropic.RateLimitError as error:
            raise LlmError(
                "limite de débit de l'API Claude atteinte", status=error.status_code, error_class=type(error).__name__
            ) from error
        except anthropic.APIStatusError as error:
            raise LlmError(
                f"erreur de l'API Claude (HTTP {error.status_code})",
                status=error.status_code,
                error_class=type(error).__name__,
            ) from error
        except anthropic.APIConnectionError as error:
            raise LlmError("API Claude injoignable", error_class=type(error).__name__) from error
        except anthropic.APIError as error:
            raise LlmError("réponse inattendue de l'API Claude", error_class=type(error).__name__) from error
        if message.stop_reason == "refusal":
            category = message.stop_details.category if message.stop_details else None
            raise LlmRefusal("le modèle a décliné la demande", category=category)
        if message.stop_reason == "max_tokens":
            raise LlmInvalidOutput("réponse tronquée (max_tokens)")
        return message


class AnthropicConversation:
    """Tool-use conversation; keeps the native transcript so thinking blocks go back unchanged."""

    def __init__(
        self,
        adapter: AnthropicAdapter,
        *,
        system: str,
        history: Sequence[tuple[str, str]],
        user_message: str,
        tools: Sequence[ToolSpec],
    ) -> None:
        self._adapter = adapter
        self._system = system
        self._messages: list[BetaMessageParam] = []
        for role, text in history:
            if role == "user":
                self._messages.append({"role": "user", "content": text})
            elif role == "assistant":
                self._messages.append({"role": "assistant", "content": text})
        self._messages.append({"role": "user", "content": user_message})
        self._tools: list[BetaToolParam] = [
            {
                "name": tool.name,
                "description": tool.description,
                "input_schema": dict(tool.input_schema),
                "eager_input_streaming": True,
            }
            for tool in tools
        ]
        self._model: str | None = None

    @property
    def model(self) -> str | None:
        return self._model

    async def step(self) -> AssistantStep:
        message = await self._adapter._stream(
            max_tokens=self._adapter._chat_max_tokens,
            system=self._system,
            messages=self._messages,
            tools=self._tools,
        )
        self._model = message.model
        echoed = _echo(message.content)
        self._messages.append({"role": "assistant", "content": echoed})
        # Only the tool uses kept in the transcript get executed: every tool_result must answer an echoed tool_use.
        calls = [
            ToolCallRequest(call_id=block.id, name=block.name, arguments=_as_arguments(block.input))
            for block in echoed
            if block.type == "tool_use"
        ]
        text = "".join(block.text for block in echoed if block.type == "text").strip()
        return AssistantStep(text=text, tool_calls=calls, finished=message.stop_reason != "tool_use")

    def add_tool_results(self, results: Sequence[ToolResult]) -> None:
        # All results of one turn go back in a single user message (keeps parallel tool use working).
        self._messages.append(
            {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": result.call_id,
                        "content": result.content,
                        "is_error": result.is_error,
                    }
                    for result in results
                ],
            }
        )


def _as_arguments(raw: object) -> dict[str, Any]:
    """Eager input streaming can yield a truncated input: anything but an object is passed on as empty
    (the caller's schema validation then reports it to the model as an INVALID_JSON tool error)."""
    return dict(raw) if isinstance(raw, dict) else {}


def _echo(content: list[BetaContentBlock]) -> list[BetaContentBlock]:
    """Content to send back: after a mid-output server-side fallback, the blocks the declined model produced before
    the last `fallback` block (thinking, tool use) are omitted; the `fallback` block itself stays in place."""
    boundary = max((i for i, block in enumerate(content) if block.type == "fallback"), default=-1)
    return [
        block for i, block in enumerate(content) if not (i < boundary and block.type in _ECHO_DROPPED_BEFORE_FALLBACK)
    ]
