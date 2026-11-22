"""MCP resources: `nabd://patients/{id}/fhir`, `nabd://protocols/news2`, `nabd://cnam/tarifs`."""

from __future__ import annotations

import json
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ResourceError, ToolError

from app.auth.caller import STAFF, current_caller, require_roles, resolve_patient
from app.auth.token_exchange import TokenExchangeError
from app.downstream.gateway import DownstreamError
from app.tools.common import ToolDeps


def register_resources(server: MCPServer, deps: ToolDeps) -> None:
    @server.resource(
        "nabd://patients/{patient_id}/fhir",
        name="patient-fhir",
        title="Patient (FHIR R5)",
        description=(
            "Ressource FHIR R5 `Patient` du modèle canonique (service de médiation). Un patient ne lit que la sienne."
        ),
        mime_type="application/fhir+json",
    )
    async def patient_fhir(patient_id: str) -> str:
        try:
            patient_id = str(UUID(patient_id))  # an identifier, never a path fragment
        except ValueError as error:
            raise ResourceError("Identifiant de patient invalide.") from error
        try:
            caller = current_caller()
            require_roles(caller, ("patient", *STAFF, "service"))
            own = resolve_patient(caller, patient_id)
            token = await deps.exchanger.exchange(caller.token)
            resource = await deps.gateway.hub("GET", f"/fhir/Patient/{own}", token)
        except ToolError as error:
            raise ResourceError(str(error)) from error
        except TokenExchangeError as error:
            raise ResourceError("Délégation refusée par le serveur d'autorisation.") from error
        except DownstreamError as error:
            raise ResourceError(f"Lecture du patient impossible : {error.message}.") from error
        return json.dumps(resource, ensure_ascii=False)

    @server.resource(
        "nabd://protocols/news2",
        name="protocole-news2",
        title="Protocole NEWS2",
        description="Barème officiel NEWS2 (RCP 2017), échelles SpO2 1 et 2, bandes de risque et surveillance.",
        mime_type="text/markdown",
    )
    def news2_protocol() -> str:
        return deps.reference.news2_markdown()

    @server.resource(
        "nabd://cnam/tarifs",
        name="tarifs-cnam",
        title="Tarifs et taux CNAM",
        description=(
            "Tables de référence CNAM du jeu de démonstration : taux de prise en charge, plafonds annuels, "
            "lettres-clés et actes (montants en millimes, 1 TND = 1 000 millimes)."
        ),
        mime_type="application/json",
    )
    def cnam_tariffs() -> str:
        tables = deps.reference.cnam_tables
        selected = {
            key: tables.get(key) for key in ("rates", "annualCeilings", "deadlines", "keyLetters", "actCatalogue")
        }
        return json.dumps({"currency": "TND", "amountUnit": "millimes", **selected}, ensure_ascii=False)
