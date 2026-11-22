"""MCP prompts (French): `briefing_urgence` and `resume_patient`."""

from __future__ import annotations

from typing import Annotated

from mcp.server.mcpserver import MCPServer, UserMessage
from pydantic import Field


def register_prompts(server: MCPServer) -> None:
    @server.prompt(
        name="briefing_urgence",
        title="Fiche d'intervention d'urgence",
        description="Rédige la fiche d'intervention d'une urgence en cours, à partir des outils de la plateforme.",
    )
    def briefing_urgence(
        interventionId: Annotated[str, Field(description="Identifiant de l'intervention (UUID).")],
    ) -> list[UserMessage]:
        return [
            UserMessage(
                "Prépare la fiche d'intervention d'urgence pour l'intervention "
                f"{interventionId}.\n\n"
                "1. Lis l'état de l'intervention avec `get_intervention_status` (étape, orientation, couverture).\n"
                "2. Lis le dossier du patient avec `get_patient_summary`, puis ses dernières constantes avec "
                "`get_latest_vitals` ; consulte au besoin la ressource `nabd://protocols/news2`.\n"
                "3. Si la couverture n'est pas connue, vérifie-la avec `check_cnam_coverage`.\n\n"
                "Rédige en français : une synthèse (âge, sexe, anomalies et leurs valeurs, NEWS2 et bande de "
                "risque, orientation), les constats chacun suivi de sa source entre crochets (outil et champ), "
                "les allergies, les traitements en cours et une note de couverture CNAM. Aucune prescription ni "
                "diagnostic : la fiche est une aide, validée par le médecin. Ne mentionne aucun identifiant CNAM."
            )
        ]

    @server.prompt(
        name="resume_patient",
        title="Résumé d'un patient",
        description="Résumé clinique et administratif d'un patient suivi, pour un soignant.",
    )
    def resume_patient(
        patientId: Annotated[str, Field(description="Identifiant plateforme du patient (UUID).")],
    ) -> list[UserMessage]:
        return [
            UserMessage(
                f"Résume le dossier du patient {patientId} pour un soignant.\n\n"
                "Utilise `get_patient_summary`, `get_latest_vitals` et `list_active_alerts` (avec ce patientId). "
                "Présente en français, en quelques lignes : profil et pathologies suivies (APCI), dernières "
                "constantes et NEWS2, alertes actives, traitements en cours, prochains rendez-vous, couverture CNAM. "
                "Signale les éléments qui demandent une attention, sans poser de diagnostic."
            )
        ]
