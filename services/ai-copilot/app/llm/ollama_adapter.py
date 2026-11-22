"""Ollama adapter of the `LlmProvider` port (compose profile `ai-local`): a local model, no data leaves the host.

Uses Ollama's native `/api/chat` endpoint: structured output through `format` (a JSON schema) for the briefing,
function tools for the assistant. Local models are slower: the same deadline and rules fallback apply.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from typing import Any

import httpx2
from pydantic import ValidationError

from app.briefing.models import BriefingSheet
from app.briefing.prompt import BRIEFING_SYSTEM_PROMPT, SHEET_JSON_SCHEMA, render_briefing_request
from app.llm.port import (
    AssistantStep,
    BriefingContext,
    LlmBriefing,
    LlmError,
    LlmInvalidOutput,
    ToolCallRequest,
    ToolResult,
    ToolSpec,
)


class OllamaAdapter:
    name = "ollama"

    def __init__(self, *, client: httpx2.AsyncClient, model: str) -> None:
        self._client = client
        self._model = model

    @classmethod
    def create(cls, *, base_url: str, model: str) -> OllamaAdapter:
        return cls(
            client=httpx2.AsyncClient(base_url=base_url, timeout=httpx2.Timeout(120.0, connect=5.0)), model=model
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def chat(self, messages: list[dict[str, Any]], **extra: Any) -> dict[str, Any]:
        body = {"model": self._model, "messages": messages, "stream": False, "options": {"temperature": 0}, **extra}
        try:
            response = await self._client.post("/api/chat", json=body)
            response.raise_for_status()
            payload: dict[str, Any] = response.json()
        except httpx2.HTTPError as error:
            raise LlmError("Ollama injoignable ou en erreur") from error
        except ValueError as error:
            raise LlmInvalidOutput("réponse Ollama illisible") from error
        if payload.get("done_reason") == "length":
            raise LlmInvalidOutput("réponse tronquée")
        return payload

    async def generate_briefing(self, context: BriefingContext) -> LlmBriefing:
        payload = await self.chat(
            [
                {"role": "system", "content": BRIEFING_SYSTEM_PROMPT},
                {"role": "user", "content": render_briefing_request(context)},
            ],
            format=SHEET_JSON_SCHEMA,
        )
        try:
            sheet = BriefingSheet.model_validate_json(payload["message"]["content"])
        except (KeyError, TypeError, ValidationError) as error:
            raise LlmInvalidOutput("sortie non conforme au schéma de la fiche") from error
        return LlmBriefing(sheet=sheet, model=f"ollama/{payload.get('model', self._model)}")

    def start_conversation(
        self,
        *,
        system: str,
        history: Sequence[tuple[str, str]],
        user_message: str,
        tools: Sequence[ToolSpec],
    ) -> OllamaConversation:
        return OllamaConversation(self, system=system, history=history, user_message=user_message, tools=tools)


class OllamaConversation:
    def __init__(
        self,
        adapter: OllamaAdapter,
        *,
        system: str,
        history: Sequence[tuple[str, str]],
        user_message: str,
        tools: Sequence[ToolSpec],
    ) -> None:
        self._adapter = adapter
        self._messages: list[dict[str, Any]] = [{"role": "system", "content": system}]
        self._messages += [{"role": role, "content": text} for role, text in history if role in {"user", "assistant"}]
        self._messages.append({"role": "user", "content": user_message})
        self._tools = [
            {
                "type": "function",
                "function": {"name": t.name, "description": t.description, "parameters": dict(t.input_schema)},
            }
            for t in tools
        ]
        self._names_by_call: dict[str, str] = {}
        self._model: str | None = None

    @property
    def model(self) -> str | None:
        return self._model

    async def step(self) -> AssistantStep:
        payload = await self._adapter.chat(self._messages, tools=self._tools)
        self._model = f"ollama/{payload.get('model', '')}"
        message: dict[str, Any] = payload.get("message") or {}
        self._messages.append(message)
        calls: list[ToolCallRequest] = []
        for raw in message.get("tool_calls") or []:
            function = raw.get("function") or {}
            arguments = function.get("arguments")
            if isinstance(arguments, str):
                try:
                    arguments = json.loads(arguments)
                except ValueError:
                    arguments = {}
            call_id = f"call_{uuid.uuid4().hex[:12]}"
            self._names_by_call[call_id] = str(function.get("name", ""))
            calls.append(
                ToolCallRequest(
                    call_id=call_id,
                    name=str(function.get("name", "")),
                    arguments=arguments if isinstance(arguments, dict) else {},
                )
            )
        return AssistantStep(text=str(message.get("content") or "").strip(), tool_calls=calls, finished=not calls)

    def add_tool_results(self, results: Sequence[ToolResult]) -> None:
        for result in results:
            self._messages.append(
                {"role": "tool", "content": result.content, "tool_name": self._names_by_call.get(result.call_id, "")}
            )
