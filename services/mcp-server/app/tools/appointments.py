"""Tools `find_available_slots` and `book_appointment` (patient-portal REST)."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult, ToolAnnotations
from pydantic import Field

from app.auth.caller import STAFF, current_caller, require_roles, resolve_patient
from app.tools.common import ToolDeps, delegated_token, downstream, french_datetime, items, practitioner_label, result
from app.tools.patients import READ_ONLY

Specialty = Literal["CARDIOLOGY", "PNEUMOLOGY", "FAMILY_MEDICINE", "NURSING"]
Mode = Literal["IN_PERSON", "TELECONSULTATION"]
BOOKING_ROLES = ("patient", *STAFF)
# Namespace of the Idempotency-Key, derived from caller, patient, slot and request id (see book_appointment).
_IDEMPOTENCY_NAMESPACE = uuid.UUID("0190a000-0000-7000-800b-000000000000")


def _utc(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def register(server: MCPServer, deps: ToolDeps) -> None:
    @server.tool(
        title="Créneaux disponibles",
        description=(
            "Créneaux libres des praticiens d'une spécialité (ou d'un praticien) sur une période (7 jours par "
            "défaut, 31 au plus), triés par date. Les heures sont en UTC (heure de Tunis = UTC+1)."
        ),
        annotations=READ_ONLY,
    )
    async def find_available_slots(
        specialty: Annotated[Specialty | None, Field(description="Spécialité recherchée.")] = None,
        practitionerId: Annotated[UUID | None, Field(description="Praticien précis (UUID).")] = None,
        fromDate: Annotated[date | None, Field(description="Premier jour (AAAA-MM-JJ) ; défaut : maintenant.")] = None,
        toDate: Annotated[date | None, Field(description="Dernier jour inclus (AAAA-MM-JJ).")] = None,
        mode: Annotated[Mode | None, Field(description="Présentiel ou téléconsultation.")] = None,
        limit: Annotated[int, Field(ge=1, le=20, description="Nombre maximal de créneaux.")] = 10,
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, BOOKING_ROLES)
        start = datetime.combine(fromDate, time(0), tzinfo=UTC) if fromDate else datetime.now(UTC)
        end = datetime.combine(toDate + timedelta(days=1), time(0), tzinfo=UTC) if toDate else start + timedelta(days=7)
        if end <= start or end - start > timedelta(days=31):
            raise ToolError("Période invalide : la fin doit suivre le début, sur 31 jours au plus.")
        token = await delegated_token(deps, caller)
        with downstream("La recherche de créneaux"):
            params = {"limit": "50", **({"specialty": specialty} if specialty else {})}
            practitioners = items(await deps.gateway.portal("GET", "/practitioners", token, params=params))
            if practitionerId:
                practitioners = [p for p in practitioners if p.get("id") == str(practitionerId)] or [
                    {"id": str(practitionerId)}
                ]
            pages = await asyncio.gather(
                *(
                    deps.gateway.portal(
                        "GET",
                        f"/practitioners/{p['id']}/slots",
                        token,
                        params={"from": _utc(start), "to": _utc(end), "status": "FREE", "limit": "50"},
                    )
                    for p in practitioners[:10]
                )
            )
        slots: list[dict[str, Any]] = []
        for practitioner, page in zip(practitioners[:10], pages, strict=True):
            for slot in items(page):
                if slot.get("emergencyReserved") or (mode and slot.get("mode") != mode):
                    continue
                slots.append(
                    {
                        "slotId": slot.get("id"),
                        "start": slot.get("start"),
                        "end": slot.get("end"),
                        "mode": slot.get("mode"),
                        "practitionerId": practitioner.get("id"),
                        "practitioner": practitioner_label(practitioner) or "praticien",
                        "specialty": practitioner.get("specialty"),
                    }
                )
        slots.sort(key=lambda s: str(s.get("start")))
        slots = slots[:limit]
        lines = [
            f"- {french_datetime(s['start'])} avec {s['practitioner']} ({s['mode']}) — créneau {s['slotId']}"
            for s in slots
        ]
        text = f"{len(slots)} créneau(x) libre(s) (heure de Tunis)." + ("\n" + "\n".join(lines) if lines else "")
        return result(text, {"slots": slots})

    @server.tool(
        title="Réserver un rendez-vous",
        description=(
            "Réserve un créneau libre (identifiant obtenu par find_available_slots) avec un motif. Un patient "
            "connecté réserve toujours pour lui-même (`patientId` facultatif) ; un soignant indique le patient."
        ),
        annotations=ToolAnnotations(
            read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False
        ),
    )
    async def book_appointment(
        slotId: Annotated[UUID, Field(description="Identifiant du créneau libre (UUID).")],
        reason: Annotated[str, Field(min_length=1, max_length=500, description="Motif de la consultation.")],
        patientId: Annotated[
            UUID | None, Field(description="Patient concerné (UUID) ; implicite pour un patient.")
        ] = None,
        mode: Annotated[Mode | None, Field(description="Présentiel ou téléconsultation.")] = None,
        requestId: Annotated[
            str | None,
            Field(
                max_length=128,
                description="Identifiant de la demande (ex. tour de conversation) : une relance avec le même "
                "identifiant ne crée pas de second rendez-vous.",
            ),
        ] = None,
    ) -> CallToolResult:
        caller = current_caller()
        require_roles(caller, BOOKING_ROLES)
        patient_id = resolve_patient(caller, patientId)
        token = await delegated_token(deps, caller)
        # Same request id → same key (retry-safe); no request id → a fresh key, so booking the same slot again later
        # (e.g. after a cancellation) can never replay the earlier reservation.
        nonce = requestId or uuid.uuid4().hex
        idempotency_key = str(uuid.uuid5(_IDEMPOTENCY_NAMESPACE, f"{caller.subject}|{patient_id}|{slotId}|{nonce}"))
        body = {"slotId": str(slotId), "reason": reason, **({"mode": mode} if mode else {})}
        with downstream("La réservation"):
            appointment = await deps.gateway.portal(
                "POST",
                f"/patients/{patient_id}/appointments",
                token,
                body=body,
                headers={"Idempotency-Key": idempotency_key},
            )
        appointment = appointment if isinstance(appointment, dict) else {}
        text = f"Rendez-vous réservé le {french_datetime(appointment.get('start'))} (heure de Tunis)."
        return result(text, {"appointment": appointment})
