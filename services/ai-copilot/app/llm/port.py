"""Port `LlmProvider` (hexagonal architecture): what the use cases need from a language model.

Adapters: `anthropic_adapter` (Claude, default), `ollama_adapter` (local model, profile `ai-local`) and
`rules_adapter` (deterministic French output — the fallback that never fails).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.briefing.models import BriefingSheet


@dataclass(frozen=True)
class BriefingContext:
    """Pseudonymised briefing context: the only data an LLM adapter ever receives for a briefing."""

    payload: Mapping[str, Any]
    # Allowed `sourceRef` values → French label (traceability of every finding).
    source_refs: Mapping[str, str]


@dataclass(frozen=True)
class LlmBriefing:
    sheet: BriefingSheet
    model: str


@dataclass(frozen=True)
class ToolSpec:
    """A tool offered to the model (here: an MCP tool, schema as published by the MCP server)."""

    name: str
    description: str
    input_schema: Mapping[str, Any]


@dataclass(frozen=True)
class ToolCallRequest:
    call_id: str
    name: str
    arguments: Mapping[str, Any]


@dataclass(frozen=True)
class ToolResult:
    call_id: str
    content: str
    is_error: bool = False


@dataclass(frozen=True)
class AssistantStep:
    """One model turn: some text and/or tool calls. `finished` when the model wants no tool result back."""

    text: str
    tool_calls: Sequence[ToolCallRequest] = field(default_factory=tuple)
    finished: bool = True


class LlmError(Exception):
    """The model could not produce a usable answer (API error, overload, transport failure)."""

    reason = "error"

    def __init__(self, message: str, *, status: int | None = None, error_class: str | None = None) -> None:
        super().__init__(message)
        self.status = status  # HTTP status of the provider, when there was one
        self.error_class = error_class  # class of the underlying SDK/transport error, for the logs


class LlmUnavailable(LlmError):
    """No model is configured or reachable (e.g. missing API key)."""

    reason = "unavailable"


class LlmRefusal(LlmError):
    """The model (or its safety classifiers) declined: `stop_reason == "refusal"`."""

    reason = "refusal"

    def __init__(self, message: str, *, category: str | None = None) -> None:
        super().__init__(message)
        self.category = category


class LlmInvalidOutput(LlmError):
    """The output is truncated, not JSON, not schema-valid, or not traceable to the context."""

    reason = "invalid_output"


class LlmConversation(Protocol):
    """A tool-using conversation; the adapter keeps the provider-native transcript (e.g. Claude thinking blocks)."""

    @property
    def model(self) -> str | None: ...

    async def step(self) -> AssistantStep: ...

    def add_tool_results(self, results: Sequence[ToolResult]) -> None: ...


class LlmProvider(Protocol):
    name: str

    async def generate_briefing(self, context: BriefingContext) -> LlmBriefing: ...

    def start_conversation(
        self,
        *,
        system: str,
        history: Sequence[tuple[str, str]],
        user_message: str,
        tools: Sequence[ToolSpec],
    ) -> LlmConversation: ...
