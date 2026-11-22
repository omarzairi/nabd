"""Clinical tools (staff only, GraphQL read model of clinical-dashboard): vitals, active alerts, interventions."""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp_types import CallToolResult
from pydantic import Field

from app.auth.caller import STAFF, current_caller, require_roles
from app.tools.common import ToolDeps, delegated_token, downstream, french_datetime, result
from app.tools.patients import READ_ONLY, RISK_FR

LATEST_VITALS = """
query LatestVitals($id: ID!) {
  patient(id: $id) {
    id
    latestVitals { type loincCode value unit effectiveAt deviceId news2Points }
    news2 { total risk redParameter complete monitoringFrequency computedAt }
  }
}"""

PATIENT_ALERTS = """
query PatientAlerts($id: ID!) {
  patient(id: $id) { id fullName alerts(status: ACTIVE, first: 20) { id type risk status message raisedAt } }
}"""

ALL_ALERTS = """
query ActiveAlerts($first: Int) {
  patients(first: $first) {
    edges { node { id fullName alerts(status: ACTIVE, first: 5) { id type risk status message raisedAt } } }
  }
}"""

INTERVENTION = """
query InterventionStatus($id: ID!) {
  intervention(id: $id) {
    id alertId status currentStep routingDecision coverageStatus billingStatus escalated
    acknowledgedBy acknowledgedAt falseAlarmReason careSheetNumber startedAt completedAt
    steps { step status startedAt completedAt detail }
    sheet { source model generatedAt }
  }
}"""

VITAL_FR = {
    "HEART_RATE": "FC",
    "RESPIRATORY_RATE": "FR",
    "SPO2": "SpO2",
    "SYSTOLIC_BP": "PAS",
    "DIASTOLIC_BP": "PAD",
    "TEMPERATURE": "T°",
    "BLOOD_GLUCOSE": "glycémie",
}
UNIT_FR = {"/min": "/min", "%": " %", "mm[Hg]": " mmHg", "Cel": " °C", "mg/dL": " mg/dL"}
STATUS_FR = {
    "IN_PROGRESS": "en cours",
    "AWAITING_ACK": "en attente d'acquittement médical",
    "ESCALATED": "escaladée",
    "COMPLETED": "clôturée",
    "FALSE_ALARM": "fausse alerte",
    "FAILED": "en échec",
}


def _unit(unit: str | None) -> str:
    return UNIT_FR.get(unit or "", f" {unit}" if unit else "")


PatientId = Annotated[UUID, Field(description="Identifiant plateforme du patient (UUID).")]


def register(server: MCPServer, deps: ToolDeps) -> None:
    @server.tool(
        title="Dernières constantes",
        description="Dernière valeur de chaque constante vitale d'un patient et score NEWS2 courant (soignants).",
        annotations=READ_ONLY,
    )
    async def get_latest_vitals(patientId: PatientId) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, STAFF)
        token = await delegated_token(deps, caller)
        with downstream("La lecture des constantes"):
            data = await deps.gateway.graphql(LATEST_VITALS, {"id": str(patientId)}, token)
        patient = data.get("patient")
        if not patient:
            return result("Aucun patient ne porte cet identifiant.", {"patient": None})
        vitals: list[dict[str, Any]] = patient.get("latestVitals") or []
        news2 = patient.get("news2") or {}
        parts = [f"{VITAL_FR.get(v['type'], v['type'])} {v['value']:g}{_unit(v.get('unit'))}" for v in vitals]
        text = "Dernières constantes : " + (", ".join(parts) if parts else "aucune mesure récente") + "."
        if news2:
            text += f" NEWS2 = {news2.get('total')} (risque {RISK_FR.get(str(news2.get('risk')), 'inconnu')})."
        return result(text, {"patientId": str(patientId), "latestVitals": vitals, "news2": news2 or None})

    @server.tool(
        title="Alertes actives",
        description=(
            "Alertes cliniques actives (non acquittées) d'un patient, ou de tous les patients suivis si "
            "`patientId` est omis (soignants)."
        ),
        annotations=READ_ONLY,
    )
    async def list_active_alerts(
        patientId: Annotated[UUID | None, Field(description="Identifiant du patient (facultatif).")] = None,
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, STAFF)
        token = await delegated_token(deps, caller)
        alerts: list[dict[str, Any]] = []
        with downstream("La lecture des alertes"):
            if patientId:
                data = await deps.gateway.graphql(PATIENT_ALERTS, {"id": str(patientId)}, token)
                patients = [data["patient"]] if data.get("patient") else []
            else:
                data = await deps.gateway.graphql(ALL_ALERTS, {"first": 100}, token)
                patients = [e["node"] for e in (data.get("patients") or {}).get("edges") or [] if e.get("node")]
        for patient in patients:
            for alert in patient.get("alerts") or []:
                alerts.append({**alert, "patientId": patient.get("id"), "patient": patient.get("fullName")})
        alerts.sort(key=lambda a: str(a.get("raisedAt")), reverse=True)
        lines = [
            f"- {a.get('patient')} : {a.get('message')} (risque {RISK_FR.get(str(a.get('risk')), '?')}, "
            f"{french_datetime(a.get('raisedAt'))})"
            for a in alerts
        ]
        text = f"{len(alerts)} alerte(s) active(s)." + ("\n" + "\n".join(lines) if lines else "")
        return result(text, {"alerts": alerts})

    @server.tool(
        title="État d'une intervention",
        description=(
            "État d'une intervention d'urgence (processus de prise en charge) : étape courante, historique des "
            "étapes, orientation, couverture, facturation, acquittement (soignants)."
        ),
        annotations=READ_ONLY,
    )
    async def get_intervention_status(
        interventionId: Annotated[UUID, Field(description="Identifiant de l'intervention (UUID).")],
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, STAFF)
        token = await delegated_token(deps, caller)
        with downstream("La lecture de l'intervention"):
            data = await deps.gateway.graphql(INTERVENTION, {"id": str(interventionId)}, token)
        intervention = data.get("intervention")
        if not intervention:
            return result("Aucune intervention ne porte cet identifiant.", {"intervention": None})
        text = (
            f"Intervention {STATUS_FR.get(str(intervention.get('status')), intervention.get('status'))}, "
            f"étape courante : {intervention.get('currentStep')}"
            + (f", orientation : {intervention['routingDecision']}" if intervention.get("routingDecision") else "")
            + (" — escaladée vers un second médecin" if intervention.get("escalated") else "")
            + "."
        )
        return result(text, {"intervention": intervention})
