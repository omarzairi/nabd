"""Use case `sendAssistantMessage`: an agent loop whose tools are the MCP server's tools.

Security (OWASP LLM01/LLM06/LLM08, design spec §8.2.2):
- least privilege: the MCP session uses a token obtained by RFC 8693 exchange (client `svc-ai`), never the
  patient's own token; only the patient tools are offered, and `patientId` is forced to the token's `patient_id`;
- every tool input is validated against the tool's JSON schema before execution (eager input streaming may
  deliver a truncated input); tool results are pseudonymised before they reach the model;
- a red-flag message is answered deterministically (call 190) without any model or tool;
- any LLM failure falls back to the rules assistant (`generatedBy = RULES`).
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal, cast

from jsonschema import Draft202012Validator

from app.assistant.conversations import Conversation, InMemoryConversationStore
from app.assistant.formatting import french_datetime
from app.assistant.models import (
    AssistantMessageRequest,
    AssistantMessageResponse,
    AssistantReply,
    McpTool,
    ToolCallRecord,
)
from app.assistant.ports import (
    McpSessionFactory,
    McpToolGateway,
    McpUnavailableError,
    TokenExchangeError,
    TokenExchanger,
)
from app.assistant.prompt import ASSISTANT_SYSTEM_PROMPT, EMERGENCY_REPLY, UNAVAILABLE_REPLY, is_red_flag
from app.llm.port import LlmConversation, LlmError, LlmProvider, ToolCallRequest, ToolResult, ToolSpec
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.privacy.pseudonymize import Pseudonymizer
from app.security.jwt import Principal

_log = logging.getLogger(__name__)
_audit = logging.getLogger("nabd.audit")

PATIENT_TOOLS = ("get_patient_summary", "find_available_slots", "book_appointment")
PATIENT_ALIAS = "patient-courant"
# Code-level guardrails (OWASP LLM06 excessive agency), independent of what the model asks for.
MAX_TOOL_CALLS_PER_STEP = 3
MAX_BOOKINGS_PER_TURN = 1
INCOMPLETE_REPLY = "Je n'ai pas pu terminer votre demande. Pouvez-vous la reformuler plus simplement ?"


class PatientContextMissingError(Exception):
    """The token has the `patient` role but no `patient_id` claim."""


@dataclass
class _TurnContext:
    """Everything one user turn needs to run tools on the patient's behalf."""

    principal: Principal
    conversation: Conversation
    gateway: McpToolGateway | None = None
    tools: Mapping[str, ToolSpec] = field(default_factory=dict)
    records: list[ToolCallRecord] = field(default_factory=list)
    bookings: int = 0
    # The appointment booked during this turn, if any: a later failure must still confirm it.
    booked: Mapping[str, Any] | None = None


@dataclass
class _Turn:
    text: str
    generated_by: Literal["LLM", "RULES"]
    model: str | None = None
    tool_calls: list[ToolCallRecord] = field(default_factory=list)


class AssistantService:
    def __init__(
        self,
        *,
        primary: LlmProvider | None,
        rules: RulesAdapter,
        exchanger: TokenExchanger,
        mcp: McpSessionFactory,
        store: InMemoryConversationStore,
        pseudonymizer: Pseudonymizer,
        breaker: CircuitBreaker,
        step_timeout_seconds: float,
        deadline_seconds: float,
        max_tool_rounds: int = 5,
    ) -> None:
        self._primary = primary
        self._rules = rules
        self._exchanger = exchanger
        self._mcp = mcp
        self._store = store
        self._pseudonymizer = pseudonymizer
        self._breaker = breaker
        self._step_timeout = step_timeout_seconds
        self._deadline = deadline_seconds
        self._max_rounds = max_tool_rounds

    @property
    def breaker(self) -> CircuitBreaker:
        return self._breaker

    async def reply(self, principal: Principal, request: AssistantMessageRequest) -> AssistantMessageResponse:
        if principal.patient_id is None:
            raise PatientContextMissingError
        conversation = self._store.get_or_create(request.conversation_id, owner=principal.patient_id)
        # Names and CNAM ids are removed; dates stay (the patient needs them to ask for a slot).
        user_text = self._pseudonymizer.scrub_text(request.message, dates=False)
        if is_red_flag(request.message):
            turn = _Turn(text=EMERGENCY_REPLY, generated_by="RULES")
        else:
            context = _TurnContext(principal, conversation)
            try:
                async with asyncio.timeout(self._deadline):
                    turn = await self._converse(context, user_text)
            except (TimeoutError, TokenExchangeError, McpUnavailableError) as error:
                _log.warning("assistant indisponible, réponse de repli", extra={"reason": type(error).__name__})
                text = _booking_confirmation(context.booked) if context.booked is not None else UNAVAILABLE_REPLY
                turn = _Turn(text=text, generated_by="RULES", tool_calls=context.records)
        self._store.append(conversation, user_text, turn.text)
        _audit.info(
            "tour d'assistant",
            extra={
                "event": "llm_audit",
                "purpose": "assistant",
                "generated_by": turn.generated_by,
                "tool_calls": len(turn.tool_calls),
            },
        )
        return AssistantMessageResponse(
            conversation_id=conversation.id,
            reply=AssistantReply(content=turn.text, created_at=datetime.now(UTC)),
            tool_calls=turn.tool_calls,
            generated_by=turn.generated_by,
            model=turn.model,
        )

    async def _converse(self, turn: _TurnContext, user_text: str) -> _Turn:
        principal, conversation = turn.principal, turn.conversation
        token = await self._exchanger.exchange(principal.token)
        async with self._mcp.open(token) as gateway:
            available = {tool.name: tool for tool in await gateway.list_tools() if tool.name in PATIENT_TOOLS}
            offered = [_without_patient_id(tool) for tool in available.values()]
            turn.gateway, turn.tools = gateway, available
            records = turn.records
            if self._primary is not None and self._breaker.allow():
                try:
                    conversation_llm = self._primary.start_conversation(
                        system=ASSISTANT_SYSTEM_PROMPT,
                        history=conversation.turns,
                        user_message=user_text,
                        tools=offered,
                    )
                    text = await self._loop(conversation_llm, turn)
                except (LlmError, TimeoutError) as error:
                    self._breaker.record_failure()
                    _log.warning(
                        "assistant LLM inutilisable, repli par règles",
                        extra={
                            "reason": type(error).__name__,
                            "error_class": getattr(error, "error_class", None) or type(error).__name__,
                            "http_status": getattr(error, "status", None),
                        },
                    )
                    if turn.booked is not None:  # never leave a completed booking unconfirmed
                        return _Turn(text=_booking_confirmation(turn.booked), generated_by="RULES", tool_calls=records)
                else:
                    self._breaker.record_success()
                    return _Turn(text=text, generated_by="LLM", model=conversation_llm.model, tool_calls=records)
                finally:
                    self._breaker.release_trial()  # an interrupted trial (cancellation, MCP loss) must not lock it
            rules = self._rules.start_conversation(
                system="", history=conversation.turns, user_message=user_text, tools=offered
            )
            text = await self._loop(rules, turn)
            return _Turn(text=text, generated_by="RULES", tool_calls=records)

    async def _loop(self, conversation: LlmConversation, turn: _TurnContext) -> str:
        for _ in range(self._max_rounds):
            async with asyncio.timeout(self._step_timeout):
                step = await conversation.step()
            if step.finished or not step.tool_calls:
                return step.text or INCOMPLETE_REPLY
            allowed, excess = step.tool_calls[:MAX_TOOL_CALLS_PER_STEP], step.tool_calls[MAX_TOOL_CALLS_PER_STEP:]
            results = [await self._execute(call, turn) for call in allowed]
            results += [
                _error(call, "TROP_D_APPELS", f"Au plus {MAX_TOOL_CALLS_PER_STEP} outils par étape.") for call in excess
            ]
            conversation.add_tool_results(results)
        # Out of rounds: a booking already made is still confirmed deterministically.
        return _booking_confirmation(turn.booked) if turn.booked is not None else INCOMPLETE_REPLY

    async def _execute(self, call: ToolCallRequest, turn: _TurnContext) -> ToolResult:
        spec = turn.tools.get(call.name)
        if spec is None:
            return _error(call, "OUTIL_NON_AUTORISE", f"L'outil {call.name} n'est pas disponible pour un patient.")
        aliases = turn.conversation.aliases
        # The model only knows aliases (`creneau-1`…): translate them back to the real identifiers.
        arguments = {name: aliases.resolve(value) for name, value in call.arguments.items()}
        if "patientId" in (spec.input_schema.get("properties") or {}):
            arguments["patientId"] = turn.principal.patient_id  # confinement: always the caller (BOLA guard)
        problems = sorted(Draft202012Validator(dict(spec.input_schema)).iter_errors(arguments), key=str)
        if problems:
            # Never echo the raw values back to the model: only the violated rule and where.
            where = ".".join(str(part) for part in problems[0].absolute_path) or "arguments"
            return _error(call, "INVALID_JSON", f"Arguments invalides : règle « {problems[0].validator} » ({where}).")
        refusal = self._guard(call, arguments, turn)
        if refusal is not None:
            return refusal
        assert turn.gateway is not None
        outcome = await turn.gateway.call_tool(call.name, arguments)
        if call.name == "book_appointment" and not outcome.is_error and isinstance(outcome.structured, Mapping):
            appointment = outcome.structured.get("appointment")
            turn.booked = appointment if isinstance(appointment, Mapping) else {}
        if call.name == "find_available_slots" and not outcome.is_error:
            turn.conversation.offered_slots.update(_slot_ids(outcome.structured))
        turn.records.append(
            ToolCallRecord(
                tool=cast(McpTool, call.name),
                arguments=arguments,
                status="FAILED" if outcome.is_error else "SUCCEEDED",
                summary=self._pseudonymizer.scrub_text(outcome.text.split("\n", 1)[0][:200], dates=False) or None,
            )
        )
        payload: Any = outcome.structured if outcome.structured is not None else outcome.text
        reserved = {turn.principal.patient_id: PATIENT_ALIAS} if turn.principal.patient_id else {}
        mapping = aliases.register(payload, reserved=reserved)
        content = json.dumps(self._pseudonymizer.scrub_payload(payload, aliases=mapping), ensure_ascii=False)
        return ToolResult(call_id=call.call_id, content=content, is_error=outcome.is_error)

    @staticmethod
    def _guard(call: ToolCallRequest, arguments: Mapping[str, Any], turn: _TurnContext) -> ToolResult | None:
        """Refuse what the model may not do whatever it says: book twice in a turn, or book an unoffered slot."""
        if call.name != "book_appointment":
            return None
        if turn.bookings >= MAX_BOOKINGS_PER_TURN:
            return _error(call, "UNE_RESERVATION_PAR_TOUR", "Une seule réservation par message du patient.")
        if arguments.get("slotId") not in turn.conversation.offered_slots:
            return _error(
                call, "CRENEAU_NON_PROPOSE", "Réservez uniquement un créneau proposé par find_available_slots."
            )
        turn.bookings += 1
        return None


def _booking_confirmation(appointment: Mapping[str, Any]) -> str:
    start = appointment.get("start")
    when = f" pour le {french_datetime(str(start))} (heure de Tunis)" if start else ""
    return f"Votre rendez-vous est confirmé{when}. Vous le retrouverez dans la page Rendez-vous du portail."


def _slot_ids(structured: Any) -> set[str]:
    slots = structured.get("slots") if isinstance(structured, Mapping) else None
    return {str(s["slotId"]) for s in slots or [] if isinstance(s, Mapping) and s.get("slotId")}


def _without_patient_id(tool: ToolSpec) -> ToolSpec:
    """The model never handles the patient's identifier: the service injects it."""
    schema = dict(tool.input_schema)
    properties = {k: v for k, v in (schema.get("properties") or {}).items() if k != "patientId"}
    required: Sequence[str] = [name for name in schema.get("required") or [] if name != "patientId"]
    schema["properties"] = properties
    schema["required"] = list(required)
    return ToolSpec(tool.name, tool.description, schema)


def _error(call: ToolCallRequest, code: str, detail: str) -> ToolResult:
    return ToolResult(call.call_id, json.dumps({"error": code, "detail": detail}, ensure_ascii=False), is_error=True)
