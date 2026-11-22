"""Tools of the CNAM mediation (integration-hub): coverage check (FHIR) and the protocol translation lab."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp_types import CallToolResult
from pydantic import Field

from app.auth.caller import STAFF, current_caller, require_roles
from app.tools.common import ToolDeps, delegated_token, downstream, result
from app.tools.patients import READ_ONLY

# `TypePrestation` of contracts/wsdl/cnam.xsd, i.e. the codes the integration hub accepts (domain/Vocabulary.kt).
PrestationType = Literal[
    "CONSULTATION",
    "ACTE_MEDICAL",
    "PARAMEDICAL",
    "RADIOLOGIE",
    "BIOLOGIE",
    "DENTAIRE",
    "MEDICAMENT_V",
    "MEDICAMENT_E",
    "MEDICAMENT_I",
    "TRANSPORT_SANITAIRE",
]
SourceContentType = Literal[
    "application/soap+xml", "application/xml", "application/json", "application/fhir+json", "application/x-protobuf"
]
MessageType = Literal[
    "CHECK_COVERAGE_REQUEST",
    "CHECK_COVERAGE_RESPONSE",
    "ISSUE_CARE_SHEET_REQUEST",
    "ISSUE_CARE_SHEET_RESPONSE",
    "GET_CERTIFIED_HISTORY_REQUEST",
    "GET_CERTIFIED_HISTORY_RESPONSE",
    "COMPARE_PRESTATIONS_REQUEST",
    "COMPARE_PRESTATIONS_RESPONSE",
    "GET_PATIENT_RECORD_REQUEST",
    "GET_PATIENT_RECORD_RESPONSE",
]
COVERAGE_ROLES = (*STAFF, "service")


def _tnd(money: Any) -> str | None:
    if not isinstance(money, dict) or money.get("value") is None:
        return None
    return f"{float(money['value']):.3f}".replace(".", ",") + " TND"


def summarize_coverage(response: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """French reading of a FHIR `CoverageEligibilityResponse` (see contracts/fhir/mapping-cnam.md)."""
    if response.get("outcome") == "error":
        code = next((e.get("code", {}).get("coding", [{}])[0].get("code") for e in response.get("error") or []), None)
        return "Assuré inconnu de la CNAM : une urgence reste prise en charge (facturation à régulariser).", {
            "status": "UNKNOWN",
            "errorCode": code,
        }
    insurance = (response.get("insurance") or [{}])[0]
    if not insurance.get("inforce", False):
        return (
            f"Droits CNAM fermés ({response.get('disposition', 'motif non précisé')}). Une urgence reste prise en "
            "charge ; la facturation sera à régulariser."
        ), {"status": "CLOSED", "disposition": response.get("disposition")}
    allowed = used = None
    copay: int | None = None
    for item in insurance.get("item") or []:
        for benefit in item.get("benefit") or []:
            code = ((benefit.get("type") or {}).get("coding") or [{}])[0].get("code")
            if code == "benefit":
                allowed, used = benefit.get("allowedMoney"), benefit.get("usedMoney")
            elif code == "copay-percent":
                copay = benefit.get("allowedUnsignedInt")
    text = "Droits CNAM ouverts."
    if copay is not None:
        text += f" Taux de prise en charge : {100 - int(copay)} % (reste à charge {copay} %)."
    if _tnd(allowed):
        text += f" Plafond annuel : {_tnd(allowed)}, consommé : {_tnd(used) or '0,000 TND'}."
    return text, {"status": "COVERED", "copayPercent": copay, "ceiling": allowed, "consumed": used}


def register(server: MCPServer, deps: ToolDeps) -> None:
    @server.tool(
        title="Vérifier la couverture CNAM",
        description=(
            "Vérifie les droits CNAM d'un patient pour un type de prestation (via le service de médiation, "
            "SOAP verifierDroitsCNAM) : droits ouverts ou fermés, taux de prise en charge, plafond et consommation."
        ),
        annotations=READ_ONLY,
    )
    async def check_cnam_coverage(
        patientId: Annotated[UUID, Field(description="Identifiant plateforme du patient (UUID).")],
        prestationType: Annotated[
            PrestationType,
            Field(
                description=(
                    "Type de prestation CNAM. Médicaments selon leur catégorie : MEDICAMENT_V (vitaux), "
                    "MEDICAMENT_E (essentiels), MEDICAMENT_I (intermédiaires)."
                )
            ),
        ] = "CONSULTATION",
        careDate: Annotated[
            date | None, Field(description="Date des soins (AAAA-MM-JJ) ; défaut : aujourd'hui.")
        ] = None,
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, COVERAGE_ROLES)
        token = await delegated_token(deps, caller)
        request = {
            "resourceType": "CoverageEligibilityRequest",
            "status": "active",
            "purpose": ["validation", "benefits"],
            "patient": {"reference": f"Patient/{patientId}"},
            "servicedDate": (careDate or datetime.now(UTC).date()).isoformat(),
            "created": datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "insurer": {"display": "CNAM"},
            "item": [
                {
                    "category": {
                        "coding": [
                            {"system": "https://nabd.tn/fhir/CodeSystem/cnam-type-prestation", "code": prestationType}
                        ]
                    }
                }
            ],
        }
        with downstream("La vérification de couverture"):
            response = await deps.gateway.hub(
                "POST",
                "/fhir/CoverageEligibilityRequest/$check",
                token,
                body=request,
                content_type="application/fhir+json",
            )
        text, summary = summarize_coverage(response if isinstance(response, dict) else {})
        return result(text, {"patientId": str(patientId), "prestationType": prestationType, **summary})

    @server.tool(
        title="Traduire un message entre protocoles",
        description=(
            "Laboratoire de protocoles : traduit un message CNAM entre SOAP, XML, JSON, FHIR R5 et Protobuf et "
            "renvoie toutes les représentations ainsi que les patterns d'intégration (EIP) appliqués."
        ),
        annotations=READ_ONLY,
    )
    async def translate_message(
        sourceContentType: Annotated[SourceContentType, Field(description="Représentation du message fourni.")],
        messageType: Annotated[MessageType, Field(description="Message métier traduit.")],
        payload: Annotated[
            str, Field(min_length=1, max_length=262144, description="Texte du message (base64 pour Protobuf).")
        ],
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, COVERAGE_ROLES)
        token = await delegated_token(deps, caller)
        with downstream("La traduction du message"):
            response = await deps.gateway.hub(
                "POST",
                "/translate",
                token,
                body={"sourceContentType": sourceContentType, "messageType": messageType, "payload": payload},
            )
        response = response if isinstance(response, dict) else {}
        patterns = [p.get("name") for p in response.get("patterns") or []]
        text = (
            f"Message {messageType} traduit en {len(response.get('representations') or {})} représentations. "
            f"Patterns appliqués : {', '.join(str(p) for p in patterns) or 'aucun'}."
        )
        return result(text, response)
