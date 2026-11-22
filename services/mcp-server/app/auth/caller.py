"""The authenticated caller of the current MCP request, and the authorisation rules applied by the tools."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from uuid import UUID

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.mcpserver.exceptions import ToolError

PATIENT = "patient"
STAFF = ("medecin", "infirmier", "admin")


@dataclass(frozen=True)
class Caller:
    """Who is calling. `token` is only ever *exchanged* (RFC 8693) — never sent downstream."""

    subject: str
    roles: frozenset[str]
    patient_id: str | None
    client_id: str
    token: str = field(repr=False)

    @property
    def is_patient(self) -> bool:
        return PATIENT in self.roles and not self.roles.intersection(STAFF)


def current_caller() -> Caller:
    access = get_access_token()
    if access is None:
        raise ToolError("Authentification requise.")
    claims = access.claims or {}
    realm_access = claims.get("realm_access") or {}
    roles = realm_access.get("roles", []) if isinstance(realm_access, dict) else []
    patient_id = claims.get("patient_id")
    return Caller(
        subject=access.subject or "",
        roles=frozenset(str(role) for role in roles),
        patient_id=str(patient_id) if patient_id else None,
        client_id=access.client_id,
        token=access.token,
    )


def require_roles(caller: Caller, roles: Iterable[str]) -> None:
    """Same roles as the downstream operation (`x-required-roles` / GraphQL `@auth`), checked before any call."""
    allowed = tuple(roles)
    if not caller.roles.intersection(allowed):
        raise ToolError(f"Accès refusé : cet outil est réservé aux rôles {', '.join(allowed)}.")


def resolve_patient(caller: Caller, patient_id: UUID | str | None) -> str:
    """A patient only ever acts on their own record (OWASP API1 BOLA); staff must name the patient."""
    requested = _canonical(patient_id)
    if caller.is_patient:
        own = _canonical(caller.patient_id)
        if own is None:
            raise ToolError("Accès refusé : le jeton ne désigne aucun patient.")
        if requested not in (None, own):  # both sides canonical: case or braces cannot bypass or block the check
            raise ToolError("Accès refusé : un patient ne peut consulter ou réserver que pour lui-même.")
        return own
    if requested is None:
        raise ToolError("Le paramètre patientId est obligatoire.")
    return requested


def _canonical(value: UUID | str | None) -> str | None:
    """Canonical lower-case UUID text, or None when absent; anything else is refused."""
    if value is None or value == "":
        return None
    try:
        return str(value if isinstance(value, UUID) else UUID(str(value)))
    except ValueError as error:
        raise ToolError("Identifiant de patient invalide.") from error
