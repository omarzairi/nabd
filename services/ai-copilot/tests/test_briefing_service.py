"""Briefing use case: the LLM is optional; a deterministic French fiche is always produced within the deadline."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Sequence
from datetime import date

import pytest

from app.briefing.context import BriefingContext, build_context
from app.briefing.models import BriefingRequest, BriefingSheet, Finding
from app.briefing.service import BriefingService
from app.llm.port import LlmBriefing, LlmConversation, LlmError, LlmRefusal, LlmUnavailable, ToolSpec
from app.llm.resilience import CircuitBreaker
from app.llm.rules_adapter import RulesAdapter
from app.privacy.pseudonymize import Pseudonymizer
from tests.conftest import SEED_PATH
from tests.contract import assert_valid
from tests.fixtures import briefing_request_payload

DEADLINE = 0.3


def _request() -> BriefingRequest:
    return BriefingRequest.model_validate(briefing_request_payload())


def _valid_sheet() -> BriefingSheet:
    return BriefingSheet(
        summary="Homme de 67 ans, tachycarde à 132/min, NEWS2 = 9 (risque élevé). Ambulance dépêchée.",
        findings=[
            Finding(statement="Fréquence cardiaque à 132/min, en hausse.", source_ref="vitals.HEART_RATE"),
            Finding(statement="Score NEWS2 de 9, bande de risque élevé.", source_ref="news2.total"),
        ],
        recommendations=["Évaluation médicale immédiate ; ECG dès l'arrivée de l'équipe."],
        allergies=["Pénicilline (sévère) — éruption cutanée généralisée."],
        current_treatments=["Bisoprolol — 1 comprimé le matin"],
        coverage_note="Droits CNAM ouverts ; prise en charge habituelle.",
    )


class FakeProvider:
    """Scripted stand-in for an LLM adapter; records what it was sent."""

    name = "fake"

    def __init__(self, *, sheet: BriefingSheet | None = None, error: Exception | None = None, delay: float = 0.0):
        self.sheet = sheet
        self.error = error
        self.delay = delay
        self.calls: list[BriefingContext] = []

    async def generate_briefing(self, context: BriefingContext) -> LlmBriefing:
        self.calls.append(context)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.error is not None:
            raise self.error
        assert self.sheet is not None
        return LlmBriefing(sheet=self.sheet, model="claude-opus-5-5")

    def start_conversation(
        self, *, system: str, history: Sequence[tuple[str, str]], user_message: str, tools: Sequence[ToolSpec]
    ) -> LlmConversation:
        raise LlmUnavailable("not used")


@pytest.fixture(scope="module")
def pseudonymizer() -> Pseudonymizer:
    return Pseudonymizer.from_seed(SEED_PATH, today=date(2026, 11, 17))


def _service(
    pseudonymizer: Pseudonymizer, primary: FakeProvider | None, breaker: CircuitBreaker | None = None
) -> BriefingService:
    return BriefingService(
        pseudonymizer=pseudonymizer,
        primary=primary,
        rules=RulesAdapter(),
        deadline_seconds=DEADLINE,
        breaker=breaker or CircuitBreaker(failure_threshold=3, reset_after_seconds=60),
    )


async def test_without_any_llm_the_rules_fiche_is_returned(pseudonymizer: Pseudonymizer) -> None:
    response = await _service(pseudonymizer, primary=None).create(_request())
    assert response.generated_by == "RULES"
    assert response.model is None
    assert "NEWS2 = 9" in response.sheet.summary


@pytest.mark.parametrize(
    "provider",
    [
        FakeProvider(delay=5.0, sheet=_valid_sheet()),
        FakeProvider(error=LlmRefusal("refus du modèle", category="bio")),
        FakeProvider(error=LlmError("erreur 529 : surcharge")),
    ],
    ids=["timeout", "refusal", "api-error"],
)
async def test_llm_failures_fall_back_to_rules_within_the_deadline(
    pseudonymizer: Pseudonymizer, provider: FakeProvider
) -> None:
    started = time.perf_counter()
    response = await _service(pseudonymizer, primary=provider).create(_request())
    elapsed = time.perf_counter() - started
    assert response.generated_by == "RULES"
    assert response.model is None
    assert elapsed < DEADLINE + 0.25
    assert response.latency_ms is not None


async def test_untraceable_llm_output_is_rejected(pseudonymizer: Pseudonymizer) -> None:
    sheet = _valid_sheet().model_copy(
        update={"findings": [Finding(statement="Troponine élevée.", source_ref="labs.troponin")]}
    )
    response = await _service(pseudonymizer, primary=FakeProvider(sheet=sheet)).create(_request())
    assert response.generated_by == "RULES"


async def test_valid_llm_output_is_returned_with_its_sources(pseudonymizer: Pseudonymizer) -> None:
    response = await _service(pseudonymizer, primary=FakeProvider(sheet=_valid_sheet())).create(_request())
    assert response.generated_by == "LLM"
    assert response.model == "claude-opus-5-5"
    assert [s.ref for s in response.sources] == ["vitals.HEART_RATE", "news2.total"]
    assert response.sources[0].label.startswith("Fenêtre de fréquence cardiaque")


async def test_the_llm_only_receives_the_pseudonymised_context(pseudonymizer: Pseudonymizer) -> None:
    provider = FakeProvider(sheet=_valid_sheet())
    await _service(pseudonymizer, primary=provider).create(_request())
    sent = json.dumps(provider.calls[0].payload, ensure_ascii=False)
    assert "patient-7f3a91c2" not in sent
    assert "0190a000-0000-7000-8005-000000000001" not in sent


async def test_an_open_circuit_skips_the_llm(pseudonymizer: Pseudonymizer) -> None:
    breaker = CircuitBreaker(failure_threshold=2, reset_after_seconds=60)
    failing = FakeProvider(error=LlmError("panne"))
    service = _service(pseudonymizer, primary=failing, breaker=breaker)
    for _ in range(2):
        await service.create(_request())
    assert len(failing.calls) == 2
    response = await service.create(_request())
    assert response.generated_by == "RULES"
    assert len(failing.calls) == 2, "the open circuit must not call the LLM again"


async def test_rules_fiche_matches_the_contract_example(pseudonymizer: Pseudonymizer) -> None:
    response = await _service(pseudonymizer, primary=None).create(_request())
    sheet = response.sheet
    assert sheet.summary.startswith("Alerte SUSPECTED_CARDIAC_EVENT, risque élevé. NEWS2 = 9")
    assert "fréquence cardiaque" in sheet.summary
    assert "Orientation : ambulance" in sheet.summary
    assert sheet.findings[0].statement == "Fréquence cardiaque 132/min (3 points NEWS2)."
    assert sheet.findings[0].source_ref == "news2.components.PULSE"
    assert {f.source_ref for f in sheet.findings} >= {
        "news2.components.RESPIRATORY_RATE",
        "news2.components.SPO2",
        "news2.components.SYSTOLIC_BP",
    }
    assert sheet.recommendations[0] == "Réponse d'urgence (NEWS2 ≥ 7) ; surveillance continue."
    assert sheet.allergies == ["Pénicilline (sévère)"]
    assert sheet.current_treatments == [
        "Bisoprolol — 1 comprimé le matin",
        "Furosémide — 1 comprimé le matin",
        "Ramipril — 1 comprimé le soir",
    ]
    assert sheet.coverage_note == "Droits CNAM ouverts."


@pytest.mark.parametrize("coverage", ["CLOSED", "UNKNOWN"])
async def test_rules_fiche_flags_billing_to_regularise(pseudonymizer: Pseudonymizer, coverage: str) -> None:
    payload = briefing_request_payload()
    payload["coverageStatus"] = coverage
    response = await _service(pseudonymizer, primary=None).create(BriefingRequest.model_validate(payload))
    assert response.sheet.coverage_note is not None
    assert "à régulariser" in response.sheet.coverage_note


@pytest.mark.parametrize("primary", [None, "llm"])
async def test_responses_validate_against_the_openapi_schema(pseudonymizer: Pseudonymizer, primary: str | None) -> None:
    provider = FakeProvider(sheet=_valid_sheet()) if primary else None
    response = await _service(pseudonymizer, primary=provider).create(_request())
    assert_valid("BriefingResponse", response.model_dump(mode="json", by_alias=True, exclude_none=True))


def test_every_rules_source_ref_resolves_in_the_context(pseudonymizer: Pseudonymizer) -> None:
    context = build_context(_request(), pseudonymizer)
    sheet = asyncio.run(RulesAdapter().generate_briefing(context)).sheet
    assert all(f.source_ref in context.source_refs for f in sheet.findings)


async def test_llm_failures_are_logged_with_status_and_error_class(
    pseudonymizer: Pseudonymizer, caplog: pytest.LogCaptureFixture
) -> None:
    error = LlmError("surcharge", status=529, error_class="OverloadedError")
    with caplog.at_level("WARNING"):
        await _service(pseudonymizer, primary=FakeProvider(error=error)).create(_request())
    [record] = [r for r in caplog.records if getattr(r, "http_status", None) == 529]
    assert getattr(record, "error_class", None) == "OverloadedError"


async def test_an_unexpected_adapter_crash_still_yields_the_rules_fiche(pseudonymizer: Pseudonymizer) -> None:
    response = await _service(pseudonymizer, primary=FakeProvider(error=RuntimeError("bug"))).create(_request())
    assert response.generated_by == "RULES"
