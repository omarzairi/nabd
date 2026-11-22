"""Deterministic adapter of the `LlmProvider` port: the French fiche built by explicit rules.

It never fails and needs no network: it is the fallback of every LLM call (missing key, timeout, refusal,
invalid output, open circuit). Every finding cites its source path in the context (traceability).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from app.briefing.labels import (
    NEWS2_LABELS,
    ROUTING_LABELS,
    SEVERITY_LABELS,
    UNIT_LABELS,
    VITAL_LABELS,
    format_number,
)
from app.briefing.models import BriefingSheet, Finding
from app.llm.port import BriefingContext, LlmBriefing, ToolSpec
from app.llm.rules_assistant import RulesConversation

RULES_MODEL = "rules"

_RISK_SHORT = {"LOW": "faible", "LOW_MEDIUM": "faible à moyen", "MEDIUM": "moyen", "HIGH": "élevé"}
_RECOMMENDATION_BY_RISK = {
    "HIGH": "Réponse d'urgence (NEWS2 ≥ 7) ; surveillance continue.",
    "MEDIUM": "Réponse urgente (NEWS2 5 ou 6) : évaluation médicale rapide ; surveillance au moins horaire.",
    "LOW_MEDIUM": "Paramètre isolé à 3 points : évaluation médicale urgente ; surveillance horaire.",
    "LOW": "Surveillance selon le protocole (toutes les 4 à 6 heures).",
}
_COVERAGE_NOTES = {
    "COVERED": "Droits CNAM ouverts.",
    "CLOSED": "Droits CNAM fermés : urgence prise en charge, facturation à régulariser.",
    "UNKNOWN": "Assuré inconnu ou CNAM injoignable : urgence prise en charge, facturation à régulariser.",
}
_TRENDS = {"RISING": "en hausse", "FALLING": "en baisse", "STABLE": "stable"}


def _points(points: int) -> str:
    return f"{points} point{'s' if points > 1 else ''} NEWS2"


def _component_statement(parameter: str, value: float, points: int) -> str:
    suffix = f"({_points(points)})."
    match parameter:
        case "PULSE":
            return f"Fréquence cardiaque {format_number(value)}/min {suffix}"
        case "RESPIRATORY_RATE":
            return f"Fréquence respiratoire {format_number(value)}/min {suffix}"
        case "SPO2":
            return f"SpO2 {format_number(value)} % {suffix}"
        case "SYSTOLIC_BP":
            return f"Pression systolique {format_number(value)} mmHg {suffix}"
        case "TEMPERATURE":
            return f"Température {format_number(value)} °C {suffix}"
        case "SUPPLEMENTAL_OXYGEN":
            return f"Sous oxygène d'appoint {suffix}"
        case "CONSCIOUSNESS":
            return f"Niveau de conscience altéré {suffix}"
        case _:
            return f"{NEWS2_LABELS.get(parameter, parameter)} {format_number(value)} {suffix}"


def write_rules_sheet(payload: Mapping[str, Any]) -> BriefingSheet:
    alert: Mapping[str, Any] = payload["alert"]
    news2: Mapping[str, Any] = payload["news2"]
    red = news2.get("redParameter")

    summary = f"Alerte {alert['type']}, risque {_RISK_SHORT[alert['risk']]}. NEWS2 = {news2['total']}"
    if red:
        summary += f" (paramètre à 3 points : {NEWS2_LABELS[red]})"
    if not news2.get("complete", True):
        summary += " — score partiel"
    summary += f". Orientation : {ROUTING_LABELS[payload['routingDecision']]}."

    findings: list[Finding] = []
    abnormal = sorted((c for c in news2["components"] if c["points"] > 0), key=lambda c: -int(c["points"]))
    for component in abnormal:
        findings.append(
            Finding(
                statement=_component_statement(component["parameter"], component["value"], component["points"]),
                source_ref=f"news2.components.{component['parameter']}",
            )
        )
    if not abnormal:
        findings.append(
            Finding(statement=f"Aucun paramètre NEWS2 anormal (score {news2['total']}).", source_ref="news2.total")
        )
    scored = {"HEART_RATE", "RESPIRATORY_RATE", "SPO2", "SYSTOLIC_BP", "TEMPERATURE"}
    for aggregate in (payload.get("vitalsWindow") or {}).get("aggregates", []):
        if aggregate["type"] in scored:
            continue
        trend = f", {_TRENDS[aggregate['trend']]}" if aggregate.get("trend") else ""
        findings.append(
            Finding(
                statement=(
                    f"{VITAL_LABELS[aggregate['type']].capitalize()} "
                    f"{format_number(aggregate['last'])}{UNIT_LABELS[aggregate['unit']]}{trend}."
                ),
                source_ref=f"vitals.{aggregate['type']}",
            )
        )
    if alert["type"] == "FALL":
        findings.append(Finding(statement="Chute détectée par le capteur.", source_ref="alert.type"))
    conditions = payload.get("conditions") or []
    if conditions:
        labels = ", ".join(f"{c['label']}{' (APCI)' if c.get('apci') else ''}" for c in conditions)
        findings.append(Finding(statement=f"Antécédents : {labels}.", source_ref="conditions"))

    recommendations = [_RECOMMENDATION_BY_RISK[news2["risk"]]]
    if alert["type"] == "FALL":
        recommendations.append("Chute : rechercher un traumatisme ; ne pas mobiliser sans évaluation.")
    if payload["routingDecision"] == "AMBULANCE":
        recommendations.append("Ambulance dépêchée : préparer l'accueil aux urgences.")
    severe = [a["substance"] for a in payload.get("allergies") or [] if a["severity"] == "SEVERE"]
    if severe:
        recommendations.append(f"Allergie sévère à signaler à l'équipe : {', '.join(severe)}.")

    allergies = [f"{a['substance']} ({SEVERITY_LABELS[a['severity']]})" for a in payload.get("allergies") or []]
    treatments = [
        f"{t['dci']} — {t['dosage']}" if t.get("dosage") else str(t["dci"]) for t in payload.get("treatments") or []
    ]
    return BriefingSheet(
        summary=summary,
        findings=findings,
        recommendations=recommendations,
        allergies=allergies,
        current_treatments=treatments,
        coverage_note=_COVERAGE_NOTES[payload["coverageStatus"]],
    )


class RulesAdapter:
    """`LlmProvider` adapter with deterministic rules (French)."""

    name = RULES_MODEL

    async def generate_briefing(self, context: BriefingContext) -> LlmBriefing:
        return LlmBriefing(sheet=write_rules_sheet(context.payload), model=RULES_MODEL)

    def start_conversation(
        self,
        *,
        system: str,
        history: Sequence[tuple[str, str]],
        user_message: str,
        tools: Sequence[ToolSpec],
    ) -> RulesConversation:
        return RulesConversation(user_message, tools)
