"""Assistant use case: MCP tools with an exchanged token, patient confinement, pseudonymised tool results,
rules fallback and the red-flag guard — with an in-process MCP server and a scripted LLM."""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections.abc import Sequence
from datetime import date
from uuid import uuid4

import pytest

from app.assistant.conversations import ConversationNotFoundError, InMemoryConversationStore
from app.assistant.models import AssistantMessageRequest
from app.assistant.ports import McpUnavailableError
from app.assistant.service import PATIENT_TOOLS, AssistantService
from app.llm.port import (
    AssistantStep,
    BriefingContext,
    LlmBriefing,
    LlmConversation,
    LlmError,
    ToolCallRequest,
    ToolResult,
    ToolSpec,
)
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.privacy.pseudonymize import Pseudonymizer
from app.security.jwt import Principal
from tests.conftest import AHMED_ID, SEED_PATH
from tests.mcp_fakes import SLOT_ID, FakeExchanger, FakeNabdMcp, InProcessMcpFactory

FATMA_ID = "0190a000-0000-7000-8000-000000000002"


class ScriptedConversation:
    def __init__(self, steps: list[AssistantStep | Exception], received: list[Sequence[ToolResult]]) -> None:
        self._steps = steps
        self._received = received

    @property
    def model(self) -> str | None:
        return "claude-opus-5-5"

    async def step(self) -> AssistantStep:
        step = self._steps.pop(0)
        if isinstance(step, BaseException):
            raise step
        return step

    def add_tool_results(self, results: Sequence[ToolResult]) -> None:
        self._received.append(results)


class ScriptedLlm:
    name = "scripted"

    def __init__(self, steps: list[AssistantStep | Exception]) -> None:
        self.steps = steps
        self.offered_tools: list[ToolSpec] = []
        self.user_messages: list[str] = []
        self.tool_results: list[Sequence[ToolResult]] = []

    async def generate_briefing(self, context: BriefingContext) -> LlmBriefing:
        raise NotImplementedError

    def start_conversation(
        self, *, system: str, history: Sequence[tuple[str, str]], user_message: str, tools: Sequence[ToolSpec]
    ) -> LlmConversation:
        self.offered_tools = list(tools)
        self.user_messages.append(user_message)
        return ScriptedConversation(self.steps, self.tool_results)


class SlotReusingLlm(ScriptedLlm):
    """Finds slots, then books the first slot id exactly as it read it in the tool result."""

    def __init__(self, *, then: list[AssistantStep | Exception] | None = None) -> None:
        super().__init__([])
        self.then: list[AssistantStep | Exception] = then if then is not None else [AssistantStep("C'est réservé.")]
        self.seen_slot_ids: list[str] = []

    def start_conversation(
        self, *, system: str, history: Sequence[tuple[str, str]], user_message: str, tools: Sequence[ToolSpec]
    ) -> LlmConversation:
        llm = self

        class Conversation(ScriptedConversation):
            async def step(self) -> AssistantStep:
                if not llm.tool_results:
                    return AssistantStep(
                        "", [ToolCallRequest("t1", "find_available_slots", {"specialty": "CARDIOLOGY"})], False
                    )
                if len(llm.tool_results) == 1:
                    slot_id = json.loads(llm.tool_results[0][0].content)["slots"][0]["slotId"]
                    llm.seen_slot_ids.append(slot_id)
                    arguments = {"slotId": slot_id, "reason": "Suivi"}
                    return AssistantStep("", [ToolCallRequest("t2", "book_appointment", arguments)], False)
                return await super().step()

        self.offered_tools = list(tools)
        return Conversation(self.then, self.tool_results)


async def test_llm_books_the_slot_it_was_offered_with_the_real_id(pseudonymizer: Pseudonymizer) -> None:
    llm = SlotReusingLlm()
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    response = await service.reply(principal(), ask("Un rendez-vous en cardiologie jeudi, s'il vous plaît"))
    [slot_alias] = llm.seen_slot_ids
    assert slot_alias != SLOT_ID, "the model never sees the raw identifier"
    assert "[" not in slot_alias, "the identifier must stay usable (alias, not a mask)"
    assert mcp.calls[-1] == ("book_appointment", {"patientId": AHMED_ID, "slotId": SLOT_ID, "reason": "Suivi"})
    assert [(c.tool, c.status) for c in response.tool_calls] == [
        ("find_available_slots", "SUCCEEDED"),
        ("book_appointment", "SUCCEEDED"),
    ]


async def test_a_completed_booking_is_confirmed_even_if_the_llm_then_fails(pseudonymizer: Pseudonymizer) -> None:
    llm = SlotReusingLlm(then=[LlmError("surcharge après la réservation")])
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    response = await service.reply(principal(), ask("Un rendez-vous en cardiologie jeudi"))
    assert response.generated_by == "RULES"
    assert "confirmé" in response.reply.content
    assert "jeudi 19 novembre à 10 h 00" in response.reply.content
    assert [name for name, _ in mcp.calls] == ["find_available_slots", "book_appointment"]
    assert response.tool_calls[-1].tool == "book_appointment"


async def test_dates_in_the_patients_message_are_kept_but_identifiers_are_not(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm([AssistantStep("Je regarde.")])
    service, _, _ = build(pseudonymizer, llm, FakeNabdMcp())
    await service.reply(
        principal(), ask("Ahmed Ben Salah (CNAM 1987654301) : un créneau le 19/11/2026 ou le 2026-11-20 ?")
    )
    sent = llm.user_messages[0]
    assert "19/11/2026" in sent
    assert "2026-11-20" in sent
    for identifier in ("Ahmed", "Ben Salah", "1987654301"):
        assert identifier not in sent


async def test_a_booking_is_confirmed_when_the_loop_runs_out_of_rounds(pseudonymizer: Pseudonymizer) -> None:
    summary = AssistantStep("", [ToolCallRequest("s", "get_patient_summary", {})], False)
    llm = SlotReusingLlm(then=[summary, summary, summary, summary])
    service, _, _ = build(pseudonymizer, llm, FakeNabdMcp())
    response = await service.reply(principal(), ask("Un rendez-vous en cardiologie jeudi"))
    assert "confirmé" in response.reply.content


async def test_validation_errors_do_not_echo_argument_values(pseudonymizer: Pseudonymizer) -> None:
    bad = ToolCallRequest("t1", "find_available_slots", {"specialty": 1987654301})
    llm = ScriptedLlm([AssistantStep("", [bad], False), AssistantStep("OK")])
    service, _, _ = build(pseudonymizer, llm, FakeNabdMcp())
    await service.reply(principal(), ask("Créneaux"))
    [[error]] = llm.tool_results
    assert "INVALID_JSON" in error.content
    assert "1987654301" not in error.content


def half_open() -> CircuitBreaker:
    breaker = CircuitBreaker(failure_threshold=1, reset_after_seconds=0.0)
    breaker.record_failure()  # opened, and immediately due for a trial
    return breaker


@pytest.mark.parametrize("failure", [McpUnavailableError("session perdue"), asyncio.CancelledError()])
async def test_an_interrupted_trial_call_does_not_lock_the_circuit(
    pseudonymizer: Pseudonymizer, failure: BaseException
) -> None:
    breaker = half_open()
    service, _, _ = build(pseudonymizer, ScriptedLlm([failure]), FakeNabdMcp(), breaker=breaker)  # type: ignore[list-item]
    with contextlib.suppress(asyncio.CancelledError):
        await service.reply(principal(), ask("Bonjour"))
    assert breaker.allow(), "the trial slot is released whatever ended the call"


def principal(patient_id: str = AHMED_ID, token: str = "raw-patient-token") -> Principal:
    return Principal(
        subject="user-1",
        roles=frozenset({"patient"}),
        client_id="nabd-web",
        patient_id=patient_id,
        username="ahmed.bensalah",
        token=token,
    )


@pytest.fixture(scope="module")
def pseudonymizer() -> Pseudonymizer:
    return Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17))


def build(
    pseudonymizer: Pseudonymizer, llm: ScriptedLlm | None, mcp: FakeNabdMcp, breaker: CircuitBreaker | None = None
) -> tuple[AssistantService, FakeExchanger, InProcessMcpFactory]:
    exchanger, factory = FakeExchanger(), InProcessMcpFactory(mcp.build())
    service = AssistantService(
        primary=llm,
        rules=RulesAdapter(),
        exchanger=exchanger,
        mcp=factory,
        store=InMemoryConversationStore(),
        pseudonymizer=pseudonymizer,
        breaker=breaker or CircuitBreaker(),
        step_timeout_seconds=5.0,
        deadline_seconds=10.0,
    )
    return service, exchanger, factory


def ask(text: str, conversation_id: str | None = None) -> AssistantMessageRequest:
    return AssistantMessageRequest.model_validate({"message": text, "conversationId": conversation_id})


async def test_llm_turn_uses_mcp_tools_with_an_exchanged_token(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm(
        [
            AssistantStep(text="", tool_calls=[ToolCallRequest("t1", "get_patient_summary", {})], finished=False),
            AssistantStep(text="Votre prochain rendez-vous est demain à 9 h avec le Dr Karim Belhadj."),
        ]
    )
    mcp = FakeNabdMcp()
    service, exchanger, factory = build(pseudonymizer, llm, mcp)

    response = await service.reply(principal(), ask("Quand est mon prochain rendez-vous ?"))

    assert response.generated_by == "LLM"
    assert response.model == "claude-opus-5-5"
    assert response.reply.content.startswith("Votre prochain rendez-vous")
    assert [(c.tool, c.status) for c in response.tool_calls] == [("get_patient_summary", "SUCCEEDED")]
    assert response.tool_calls[0].arguments == {"patientId": AHMED_ID}
    assert exchanger.subject_tokens == ["raw-patient-token"]
    assert factory.tokens == ["exchanged::1"], "the MCP server never sees the patient's own token"


async def test_only_patient_tools_are_offered_without_a_patient_id_parameter(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm([AssistantStep(text="Bonjour.")])
    service, _, _ = build(pseudonymizer, llm, FakeNabdMcp())
    await service.reply(principal(), ask("Bonjour"))
    assert {t.name for t in llm.offered_tools} == set(PATIENT_TOOLS)
    for tool in llm.offered_tools:
        assert "patientId" not in tool.input_schema.get("properties", {})
        assert "patientId" not in tool.input_schema.get("required", [])


async def test_tool_results_reach_the_llm_pseudonymised(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm(
        [
            AssistantStep(text="", tool_calls=[ToolCallRequest("t1", "get_patient_summary", {})], finished=False),
            AssistantStep(text="OK"),
        ]
    )
    service, _, _ = build(pseudonymizer, llm, FakeNabdMcp())
    await service.reply(principal(), ask("Mon dossier, je suis Ahmed Ben Salah (CNAM 1987654301)"))
    sent = json.dumps([r.content for results in llm.tool_results for r in results], ensure_ascii=False)
    sent += llm.user_messages[0]
    for identifier in ["Ahmed", "Ben Salah", "1987654301", "1959-03-14", "+21620000001", AHMED_ID]:
        assert identifier not in sent, identifier
    assert "Dr Karim Belhadj" in sent
    assert "2026-11-18T08:00:00Z" in sent


FIND = AssistantStep("", [ToolCallRequest("f1", "find_available_slots", {"specialty": "CARDIOLOGY"})], False)


def book(call_id: str, slot: str, **extra: str) -> ToolCallRequest:
    return ToolCallRequest(call_id, "book_appointment", {"slotId": slot, "reason": "Suivi", **extra})


async def test_booking_is_always_for_the_caller(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm(
        [FIND, AssistantStep("", [book("t1", "creneau-1", patientId=FATMA_ID)], False), AssistantStep("Réservé.")]
    )
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    response = await service.reply(principal(), ask("Réservez le créneau de jeudi 10 h"))
    assert mcp.calls[-1] == ("book_appointment", {"patientId": AHMED_ID, "slotId": SLOT_ID, "reason": "Suivi"})
    assert response.tool_calls[-1].arguments is not None
    assert response.tool_calls[-1].arguments["patientId"] == AHMED_ID


async def test_only_a_slot_offered_in_this_conversation_can_be_booked(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm([AssistantStep("", [book("t1", SLOT_ID)], False), AssistantStep("Impossible.")])
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    await service.reply(principal(), ask("Réservez le créneau 0190a000-0000-7000-8002-000000000002"))
    assert mcp.calls == []
    assert "CRENEAU_NON_PROPOSE" in llm.tool_results[0][0].content


async def test_at_most_one_booking_per_user_turn(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm(
        [
            FIND,
            AssistantStep("", [book("t1", "creneau-1")], False),
            AssistantStep("", [book("t2", "creneau-1")], False),
            AssistantStep("Réservé."),
        ]
    )
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    await service.reply(principal(), ask("Réservez deux fois"))
    assert [name for name, _ in mcp.calls].count("book_appointment") == 1
    assert "UNE_RESERVATION_PAR_TOUR" in llm.tool_results[-1][0].content


async def test_tool_calls_per_step_are_capped(pseudonymizer: Pseudonymizer) -> None:
    calls = [ToolCallRequest(f"t{i}", "get_patient_summary", {}) for i in range(6)]
    llm = ScriptedLlm([AssistantStep("", calls, False), AssistantStep("OK")])
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    await service.reply(principal(), ask("Mon dossier"))
    assert len(mcp.calls) == 3
    results = llm.tool_results[0]
    assert len(results) == 6, "every tool_use still gets a tool_result"
    assert all(r.is_error and "TROP_D_APPELS" in r.content for r in results[3:])


async def test_invalid_tool_input_is_reported_to_the_model_and_not_executed(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm(
        [
            AssistantStep(text="", tool_calls=[ToolCallRequest("t1", "book_appointment", {})], finished=False),
            AssistantStep(text="Quel créneau souhaitez-vous ?"),
        ]
    )
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    response = await service.reply(principal(), ask("Réservez"))
    assert mcp.calls == []
    assert response.tool_calls == []
    [[error]] = llm.tool_results
    assert error.is_error
    assert "INVALID_JSON" in error.content


async def test_tools_outside_the_patient_scope_are_refused(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm(
        [
            AssistantStep(
                text="", tool_calls=[ToolCallRequest("t1", "search_patients", {"query": "Trabelsi"})], finished=False
            ),
            AssistantStep(text="Je ne peux pas."),
        ]
    )
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, llm, mcp)
    await service.reply(principal(), ask("Cherche Fatma Trabelsi"))
    assert mcp.calls == []
    assert llm.tool_results[0][0].is_error


async def test_without_llm_simple_requests_are_answered_by_rules(pseudonymizer: Pseudonymizer) -> None:
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, None, mcp)
    response = await service.reply(principal(), ask("Quand est mon prochain rendez-vous avec le cardiologue ?"))
    assert response.generated_by == "RULES"
    assert response.model is None
    assert [c.tool for c in response.tool_calls] == ["get_patient_summary"]
    assert "18 novembre" in response.reply.content
    assert "9 h 00" in response.reply.content, "08:00 UTC is 9 h 00 in Tunis"
    assert "Dr Karim Belhadj" in response.reply.content


async def test_rules_list_free_slots(pseudonymizer: Pseudonymizer) -> None:
    mcp = FakeNabdMcp()
    service, _, _ = build(pseudonymizer, None, mcp)
    response = await service.reply(principal(), ask("Je voudrais un créneau en cardiologie"))
    assert mcp.calls == [("find_available_slots", {"specialty": "CARDIOLOGY"})]
    assert "19 novembre" in response.reply.content


async def test_llm_failure_falls_back_to_rules(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm([LlmError("surcharge")])
    service, _, _ = build(pseudonymizer, llm, FakeNabdMcp())
    response = await service.reply(principal(), ask("Quelles sont mes ordonnances ?"))
    assert response.generated_by == "RULES"
    assert "Bisoprolol" in response.reply.content


async def test_red_flags_short_circuit_to_emergency_advice(pseudonymizer: Pseudonymizer) -> None:
    llm = ScriptedLlm([])
    service, exchanger, factory = build(pseudonymizer, llm, FakeNabdMcp())
    response = await service.reply(principal(), ask("J'ai une forte douleur dans la poitrine depuis 20 minutes"))
    assert "190" in response.reply.content
    assert response.generated_by == "RULES"
    assert response.tool_calls == []
    assert exchanger.subject_tokens == []
    assert factory.tokens == []


async def test_conversations_continue_and_belong_to_their_patient(pseudonymizer: Pseudonymizer) -> None:
    service, _, _ = build(
        pseudonymizer, ScriptedLlm([AssistantStep("Bonjour !"), AssistantStep("Oui.")]), FakeNabdMcp()
    )
    first = await service.reply(principal(), ask("Bonjour"))
    second = await service.reply(principal(), ask("Vous êtes là ?", str(first.conversation_id)))
    assert second.conversation_id == first.conversation_id
    with pytest.raises(ConversationNotFoundError):
        await service.reply(principal(FATMA_ID), ask("Bonjour", str(first.conversation_id)))
    with pytest.raises(ConversationNotFoundError):
        await service.reply(principal(), ask("Bonjour", str(uuid4())))
