"""Builds the pseudonymised briefing context and the vocabulary of traceable `sourceRef` paths."""

from __future__ import annotations

from app.briefing.labels import NEWS2_LABELS, VITAL_LABELS
from app.briefing.models import BriefingRequest, BriefingSheet
from app.llm.port import BriefingContext, LlmInvalidOutput
from app.privacy.pseudonymize import Pseudonymizer

__all__ = ["BriefingContext", "build_context", "check_traceability"]


def build_context(request: BriefingRequest, pseudonymizer: Pseudonymizer) -> BriefingContext:
    refs: dict[str, str] = {
        "patient": "Données démographiques (âge, sexe, service)",
        "patient.age": "Âge du patient",
        "patient.sex": "Sexe du patient",
        "alert": "Alerte à l'origine de l'intervention",
        "alert.type": "Type d'alerte",
        "alert.risk": "Niveau de risque de l'alerte",
        "news2": "Score NEWS2",
        "news2.total": "Décomposition du score NEWS2",
        "news2.components": "Décomposition du score NEWS2",
        "conditions": "Antécédents du dossier patient certifié",
        "allergies": "Allergies du dossier patient certifié",
        "treatments": "Traitements en cours",
        "coverageStatus": "Statut de couverture CNAM",
        "routingDecision": "Orientation décidée par l'orchestrateur",
    }
    if request.patient.service:
        refs["patient.service"] = "Service de suivi"
    if request.alert.message:
        refs["alert.message"] = "Message de l'alerte"
    if request.news2.red_parameter:
        refs["news2.redParameter"] = "Paramètre NEWS2 isolé à 3 points"
    for component in request.news2.components:
        refs[f"news2.components.{component.parameter}"] = f"Composante NEWS2 : {NEWS2_LABELS[component.parameter]}"
    if request.vitals_window is not None:
        minutes = round((request.vitals_window.window_end - request.vitals_window.window_start).total_seconds() / 60)
        refs["vitals"] = f"Fenêtre des constantes ({minutes} min)"
        for aggregate in request.vitals_window.aggregates:
            refs[f"vitals.{aggregate.type}"] = f"Fenêtre de {VITAL_LABELS[aggregate.type]} ({minutes} min)"
    for name, items in (
        ("conditions", request.conditions),
        ("allergies", request.allergies),
        ("treatments", request.treatments),
    ):
        for index in range(len(items)):
            refs[f"{name}[{index}]"] = f"{refs[name]} (élément {index + 1})"
    return BriefingContext(payload=pseudonymizer.project_briefing(request), source_refs=refs)


def check_traceability(sheet: BriefingSheet, context: BriefingContext) -> None:
    """Every finding must cite a data path of the context (design spec §8.2.1 traceability)."""
    if not sheet.findings:
        raise LlmInvalidOutput("la fiche ne contient aucun constat")
    unknown = [f.source_ref for f in sheet.findings if f.source_ref not in context.source_refs]
    if unknown:
        raise LlmInvalidOutput(f"sourceRef non traçables : {', '.join(unknown)}")
