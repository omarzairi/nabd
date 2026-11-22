"""Tools `search_patients` and `get_patient_summary`.

`get_patient_summary` is an *API Composition*: for clinicians it is the GraphQL 360° view of clinical-dashboard
(one query); for a patient — who has no access to the clinical dashboard — it composes the patient-portal REST
resources of their own record (profile, upcoming appointments, active prescriptions).
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp_types import CallToolResult, ToolAnnotations
from pydantic import Field

from app.auth.caller import STAFF, current_caller, require_roles, resolve_patient
from app.auth.token_exchange import DelegatedToken
from app.tools.common import ToolDeps, delegated_token, downstream, french_datetime, items, practitioner_label, result

SEARCH_PATIENTS = """
query SearchPatients($filter: PatientFilter, $first: Int) {
  patients(filter: $filter, first: $first) {
    totalCount
    edges { node { id fullName age sex service riskLevel news2 { total risk } conditions { icd10Code label apci } } }
  }
}"""

PATIENT_360 = """
query PatientSummary($id: ID!) {
  patient(id: $id) {
    id fullName age sex service riskLevel spo2Scale
    conditions { icd10Code label apci }
    news2 { total risk redParameter complete computedAt }
    alerts(status: ACTIVE, first: 5) { id type risk message raisedAt }
    currentTreatment { dci brandName dosage category }
    upcomingAppointments(first: 5) { id start end mode reason practitioner }
    coverage { status pathway closureReason }
  }
}"""

RISK_FR = {"LOW": "faible", "LOW_MEDIUM": "faible à moyen", "MEDIUM": "moyen", "HIGH": "élevé"}
Service = Literal["CARDIOLOGY", "PNEUMOLOGY", "ENDOCRINOLOGY", "GERIATRICS", "EMERGENCY"]
Risk = Literal["LOW", "LOW_MEDIUM", "MEDIUM", "HIGH"]

READ_ONLY = ToolAnnotations(read_only_hint=True, open_world_hint=False)


def register(server: MCPServer, deps: ToolDeps) -> None:
    @server.tool(
        title="Rechercher des patients",
        description=(
            "Recherche des patients suivis (soignants uniquement) par nom, service, pathologie (code CIM-10 ou "
            "libellé) ou niveau de risque NEWS2. Renvoie au plus `first` patients avec leur score NEWS2 courant."
        ),
        annotations=READ_ONLY,
    )
    async def search_patients(
        search: Annotated[str | None, Field(description="Texte cherché dans le nom et le prénom.")] = None,
        service: Annotated[Service | None, Field(description="Service hospitalier de suivi.")] = None,
        pathology: Annotated[str | None, Field(description="Code CIM-10 (préfixe) ou libellé de pathologie.")] = None,
        riskLevel: Annotated[Risk | None, Field(description="Bande de risque NEWS2.")] = None,
        first: Annotated[int, Field(ge=1, le=50, description="Nombre maximal de patients.")] = 20,
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, STAFF)
        token = await delegated_token(deps, caller)
        criteria = {"search": search, "service": service, "pathology": pathology, "riskLevel": riskLevel}
        with downstream("La recherche de patients"):
            data = await deps.gateway.graphql(
                SEARCH_PATIENTS, {"filter": {k: v for k, v in criteria.items() if v}, "first": first}, token
            )
        connection = data.get("patients") or {}
        patients = [edge["node"] for edge in connection.get("edges") or [] if edge.get("node")]
        lines = [
            f"- {p.get('fullName')} ({p.get('age')} ans, {p.get('service')}) — NEWS2 "
            f"{(p.get('news2') or {}).get('total', '?')}, risque {RISK_FR.get(str(p.get('riskLevel')), 'inconnu')}"
            for p in patients
        ]
        text = f"{connection.get('totalCount', len(patients))} patient(s) trouvé(s)."
        if lines:
            text += "\n" + "\n".join(lines)
        return result(text, {"totalCount": connection.get("totalCount", len(patients)), "patients": patients})

    @server.tool(
        title="Résumé du dossier patient",
        description=(
            "Résumé du dossier d'un patient : profil, pathologies, rendez-vous à venir, traitements en cours (et, "
            "pour les soignants, score NEWS2, alertes actives et couverture CNAM). Un patient connecté obtient "
            "uniquement son propre dossier : `patientId` est alors facultatif."
        ),
        annotations=READ_ONLY,
    )
    async def get_patient_summary(
        patientId: Annotated[UUID | None, Field(description="Identifiant plateforme du patient (UUID).")] = None,
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, ("patient", *STAFF))
        patient_id = resolve_patient(caller, patientId)
        token = await delegated_token(deps, caller)
        if caller.is_patient:
            return await _portal_summary(deps, token, patient_id)
        with downstream("La lecture du dossier patient"):
            data = await deps.gateway.graphql(PATIENT_360, {"id": patient_id}, token)
        patient = data.get("patient")
        if not patient:
            return result("Aucun patient ne porte cet identifiant.", {"patient": None})
        news2 = patient.get("news2") or {}
        text = (
            f"{patient.get('fullName')}, {patient.get('age')} ans, service {patient.get('service')}. "
            f"NEWS2 = {news2.get('total', '?')} (risque {RISK_FR.get(str(news2.get('risk')), 'inconnu')}), "
            f"{len(patient.get('alerts') or [])} alerte(s) active(s), "
            f"{len(patient.get('upcomingAppointments') or [])} rendez-vous à venir."
        )
        return result(
            text,
            {
                "patient": {k: patient.get(k) for k in ("id", "fullName", "age", "sex", "service", "riskLevel")},
                "conditions": patient.get("conditions") or [],
                "news2": news2 or None,
                "activeAlerts": patient.get("alerts") or [],
                "currentTreatment": patient.get("currentTreatment") or [],
                "upcomingAppointments": patient.get("upcomingAppointments") or [],
                "coverage": patient.get("coverage"),
            },
        )


async def _portal_summary(deps: ToolDeps, token: DelegatedToken, patient_id: str) -> CallToolResult:
    now = datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    with downstream("La lecture de votre dossier"):
        profile, appointments, prescriptions, practitioners = await asyncio.gather(
            deps.gateway.portal("GET", f"/patients/{patient_id}", token),
            deps.gateway.portal(
                "GET",
                f"/patients/{patient_id}/appointments",
                token,
                params={"status": "BOOKED", "from": now, "limit": "20"},
            ),
            deps.gateway.portal("GET", f"/patients/{patient_id}/prescriptions", token, params={"limit": "50"}),
            deps.gateway.portal("GET", "/practitioners", token, params={"limit": "100"}),
        )
    names = {p.get("id"): practitioner_label(p) for p in items(practitioners)}
    upcoming = sorted(
        (
            {
                "appointmentId": a.get("id"),
                "start": a.get("start"),
                "end": a.get("end"),
                "mode": a.get("mode"),
                "reason": a.get("reason"),
                "practitioner": names.get(a.get("practitionerId"), "praticien"),
            }
            for a in items(appointments)
        ),
        key=lambda a: str(a.get("start")),
    )
    treatment: list[dict[str, Any]] = [
        {
            "dci": line.get("dci"),
            "brandName": line.get("brandName"),
            "dosage": line.get("dosage"),
            "category": line.get("category"),
        }
        for prescription in items(prescriptions)
        if prescription.get("status") == "ACTIVE"
        for line in prescription.get("lines") or []
    ]
    profile = profile if isinstance(profile, dict) else {}
    text = f"Dossier lu : {len(upcoming)} rendez-vous à venir, {len(treatment)} traitement(s) en cours."
    if upcoming:
        first = upcoming[0]
        text += (
            f" Prochain rendez-vous : {french_datetime(first['start'])} (heure de Tunis) avec {first['practitioner']}."
        )
    patient = {
        k: profile.get(k) for k in ("id", "givenName", "familyName", "birthDate", "sex", "service") if k in profile
    }
    return result(text, {"patient": patient, "upcomingAppointments": upcoming, "currentTreatment": treatment})
