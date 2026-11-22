"""Deterministic assistant used without a language model: keyword intents → one MCP tool → templated French reply.

It answers the simple requests the contract promises in RULES mode (next appointments, current treatments, free
slots); it never books (booking needs an explicit choice the rules cannot negotiate).
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from enum import StrEnum
from typing import Any

from app.assistant.formatting import french_datetime
from app.assistant.prompt import fold
from app.llm.port import AssistantStep, ToolCallRequest, ToolResult, ToolSpec

HELP_REPLY = (
    "Je peux vous indiquer vos prochains rendez-vous, vos traitements en cours ou les créneaux libres "
    "(par exemple : « Quels créneaux en cardiologie ? »). Pour toute question médicale, contactez votre médecin."
)
ERROR_REPLY = "Je n'ai pas pu consulter ces informations pour le moment. Réessayez plus tard."

_SPECIALTIES = {
    "cardio": "CARDIOLOGY",
    "pneumo": "PNEUMOLOGY",
    "famille": "FAMILY_MEDICINE",
    "generaliste": "FAMILY_MEDICINE",
    "infirm": "NURSING",
}


class Intent(StrEnum):
    SLOTS = "SLOTS"
    APPOINTMENTS = "APPOINTMENTS"
    TREATMENTS = "TREATMENTS"
    HELP = "HELP"


def classify(message: str) -> Intent:
    text = fold(message)
    if any(k in text for k in ("creneau", "disponib", "reserver", "prendre rendez", "prendre un rendez")):
        return Intent.SLOTS
    if any(k in text for k in ("ordonnance", "medicament", "traitement")):
        return Intent.TREATMENTS
    if any(k in text for k in ("rendez-vous", "rendez vous", "rdv", "consultation")):
        return Intent.APPOINTMENTS
    return Intent.HELP


def _specialty(message: str) -> str | None:
    text = fold(message)
    return next((code for key, code in _SPECIALTIES.items() if key in text), None)


class RulesConversation:
    """`LlmConversation` with deterministic behaviour (at most one tool call, then a templated answer)."""

    def __init__(self, user_message: str, tools: Sequence[ToolSpec]) -> None:
        self._intent = classify(user_message)
        self._specialty = _specialty(user_message)
        self._tools = {tool.name for tool in tools}
        self._results: list[ToolResult] = []
        self._asked = False

    @property
    def model(self) -> str | None:
        return None

    async def step(self) -> AssistantStep:
        if not self._asked:
            self._asked = True
            call = self._tool_call()
            if call is not None:
                return AssistantStep(text="", tool_calls=[call], finished=False)
            return AssistantStep(text=HELP_REPLY)
        return AssistantStep(text=self._compose())

    def add_tool_results(self, results: Sequence[ToolResult]) -> None:
        self._results = list(results)

    def _tool_call(self) -> ToolCallRequest | None:
        match self._intent:
            case Intent.APPOINTMENTS | Intent.TREATMENTS if "get_patient_summary" in self._tools:
                return ToolCallRequest("rules-1", "get_patient_summary", {})
            case Intent.SLOTS if "find_available_slots" in self._tools:
                arguments = {"specialty": self._specialty} if self._specialty else {}
                return ToolCallRequest("rules-1", "find_available_slots", arguments)
            case _:
                return None

    def _compose(self) -> str:
        if not self._results or self._results[0].is_error:
            return ERROR_REPLY
        try:
            data: Mapping[str, Any] = json.loads(self._results[0].content)
        except ValueError:
            return ERROR_REPLY
        if not isinstance(data, Mapping):
            return ERROR_REPLY
        match self._intent:
            case Intent.APPOINTMENTS:
                return _appointments(data.get("upcomingAppointments") or [])
            case Intent.TREATMENTS:
                return _treatments(data.get("currentTreatment") or [])
            case Intent.SLOTS:
                return _slots(data.get("slots") or [])
            case _:
                return HELP_REPLY


def _appointments(items: list[Mapping[str, Any]]) -> str:
    if not items:
        return "Vous n'avez aucun rendez-vous à venir."
    first = items[0]
    with_whom = f" avec {first['practitioner']}" if first.get("practitioner") else ""
    text = (
        f"Votre prochain rendez-vous est le {french_datetime(str(first.get('start', '')))} (heure de Tunis){with_whom}."
    )
    if len(items) > 1:
        text += f" Vous avez {len(items)} rendez-vous à venir au total."
    return text


def _treatments(items: list[Mapping[str, Any]]) -> str:
    if not items:
        return "Aucun traitement en cours n'est enregistré dans votre dossier."
    lines = [
        f"- {item.get('dci', '')}"
        + (f" ({item['brandName']})" if item.get("brandName") else "")
        + (f" : {item['dosage']}" if item.get("dosage") else "")
        for item in items
    ]
    return "Vos traitements en cours :\n" + "\n".join(lines) + "\nPour toute modification, parlez-en à votre médecin."


def _slots(items: list[Mapping[str, Any]]) -> str:
    if not items:
        return "Aucun créneau libre n'a été trouvé sur la période. Essayez une autre spécialité ou une autre semaine."
    lines = [
        f"- {french_datetime(str(slot.get('start', '')))}"
        + (f" avec {slot['practitioner']}" if slot.get("practitioner") else "")
        + (" (téléconsultation)" if slot.get("mode") == "TELECONSULTATION" else "")
        for slot in items[:5]
    ]
    return (
        "Créneaux libres (heure de Tunis) :\n"
        + "\n".join(lines)
        + "\nPour réserver, choisissez un créneau dans la page Rendez-vous du portail."
    )
