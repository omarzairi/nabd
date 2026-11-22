"""Use case `createBriefing`: LLM fiche under a deadline, deterministic rules fiche otherwise.

An AI failure never fails an emergency (design spec §8.1, roadmap Review Focus 3): missing key, timeout, refusal,
API error, invalid or untraceable output and an open circuit all lead to `generatedBy = RULES`, answered `200`.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
from datetime import UTC, datetime
from typing import Literal

from pydantic import ValidationError

from app.briefing.context import BriefingContext, build_context, check_traceability
from app.briefing.models import DISCLAIMER, BriefingRequest, BriefingResponse, BriefingSheet, SourceRef
from app.llm.port import LlmBriefing, LlmError, LlmProvider, LlmUnavailable
from app.llm.resilience import CircuitBreaker, CircuitState
from app.llm.rules_adapter import RulesAdapter
from app.privacy.pseudonymize import Pseudonymizer

_log = logging.getLogger(__name__)
_audit = logging.getLogger("nabd.audit")


class BriefingService:
    def __init__(
        self,
        *,
        pseudonymizer: Pseudonymizer,
        primary: LlmProvider | None,
        rules: RulesAdapter,
        deadline_seconds: float,
        breaker: CircuitBreaker,
    ) -> None:
        self._pseudonymizer = pseudonymizer
        self._primary = primary
        self._rules = rules
        self._deadline = deadline_seconds
        self._breaker = breaker

    @property
    def breaker(self) -> CircuitBreaker:
        return self._breaker

    @property
    def llm_available(self) -> bool:
        return self._primary is not None and self._breaker.state is not CircuitState.OPEN

    async def create(self, request: BriefingRequest) -> BriefingResponse:
        started = time.perf_counter()
        context = build_context(request, self._pseudonymizer)
        outcome, reason = await self._try_llm(context)
        generated_by: Literal["LLM", "RULES"] = "LLM" if outcome is not None else "RULES"
        if outcome is None:
            outcome = await self._rules.generate_briefing(context)
        latency_ms = int((time.perf_counter() - started) * 1000)
        self._audit(request, context, generated_by, reason, latency_ms)
        return BriefingResponse(
            sheet=outcome.sheet,
            generated_by=generated_by,
            model=outcome.model if generated_by == "LLM" else None,
            sources=_sources(outcome.sheet, context),
            disclaimer=DISCLAIMER,
            generated_at=datetime.now(UTC),
            latency_ms=latency_ms,
        )

    async def _try_llm(self, context: BriefingContext) -> tuple[LlmBriefing | None, str]:
        if self._primary is None:
            return None, LlmUnavailable.reason
        if not self._breaker.allow():
            return None, "circuit_open"
        try:
            return await self._call_llm(self._primary, context)
        finally:
            self._breaker.release_trial()  # no-op once an outcome was recorded; frees it on cancellation

    async def _call_llm(self, primary: LlmProvider, context: BriefingContext) -> tuple[LlmBriefing | None, str]:
        try:
            async with asyncio.timeout(self._deadline):
                result = await primary.generate_briefing(context)
            check_traceability(result.sheet, context)
        except TimeoutError:
            self._breaker.record_failure()
            return None, "timeout"
        except LlmError as error:
            self._breaker.record_failure()
            _log.warning(
                "fiche LLM inutilisable, repli par règles",
                extra={
                    "reason": error.reason,
                    "error_class": error.error_class or type(error).__name__,
                    "http_status": error.status,
                },
            )
            return None, error.reason
        except ValidationError:
            self._breaker.record_failure()
            return None, "invalid_output"
        except Exception as error:  # an AI failure must never fail an emergency (spec §8.1)
            self._breaker.record_failure()
            _log.exception("échec inattendu du modèle, repli par règles", extra={"error_class": type(error).__name__})
            return None, "unexpected_error"
        self._breaker.record_success()
        return result, "ok"

    def _audit(
        self,
        request: BriefingRequest,
        context: BriefingContext,
        generated_by: str,
        reason: str,
        latency_ms: int,
    ) -> None:
        digest = hashlib.sha256(
            json.dumps(context.payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
        ).hexdigest()
        _audit.info(
            "fiche d'intervention générée",
            extra={
                "event": "llm_audit",
                "purpose": "briefing",
                "intervention_id": str(request.intervention_id),
                "provider": self._primary.name if self._primary else "none",
                "generated_by": generated_by,
                "reason": reason,
                "payload_sha256": digest,
                "latency_ms": latency_ms,
            },
        )


def _sources(sheet: BriefingSheet, context: BriefingContext) -> list[SourceRef]:
    seen: dict[str, None] = {}
    for finding in sheet.findings:
        seen.setdefault(finding.source_ref, None)
    return [SourceRef(ref=ref, label=context.source_refs.get(ref, ref)) for ref in seen]
