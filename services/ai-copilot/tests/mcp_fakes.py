"""In-process fake of the Nabd MCP server (official SDK) and test doubles of the assistant ports."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

from mcp import Client
from mcp.server.mcpserver import MCPServer
from mcp_types import CallToolResult, TextContent

from app.assistant.mcp_client import McpClientGateway, _single_leaf
from app.assistant.ports import McpToolGateway
from tests.conftest import AHMED_ID

BELHADJ = "0190a000-0000-7000-8001-000000000001"
SLOT_ID = "0190a000-0000-7000-8002-000000000002"

SUMMARY: dict[str, Any] = {
    "patient": {
        "id": AHMED_ID,
        "cnamIdentifier": "1987654301",
        "givenName": "Ahmed",
        "familyName": "Ben Salah",
        "birthDate": "1959-03-14",
        "phone": "+21620000001",
        "service": "CARDIOLOGY",
    },
    "upcomingAppointments": [
        {
            "appointmentId": "0190a000-0000-7000-8003-000000000001",
            "start": "2026-11-18T08:00:00Z",
            "end": "2026-11-18T08:30:00Z",
            "mode": "IN_PERSON",
            "reason": "Consultation de suivi — insuffisance cardiaque",
            "practitioner": "Dr Karim Belhadj",
        }
    ],
    "currentTreatment": [{"dci": "Bisoprolol", "brandName": "BISONABD 5 mg", "dosage": "1 comprimé le matin"}],
}


@dataclass
class FakeNabdMcp:
    """Records every tool call (name, arguments) made through the in-process MCP server."""

    calls: list[tuple[str, dict[str, Any]]] = field(default_factory=list)

    def build(self) -> MCPServer:
        server = MCPServer("nabd-mcp-fake")

        @server.tool(description="Résumé du dossier d'un patient : rendez-vous à venir, traitements en cours.")
        def get_patient_summary(patientId: str) -> CallToolResult:
            self.calls.append(("get_patient_summary", {"patientId": patientId}))
            return CallToolResult(
                content=[TextContent(type="text", text="Résumé du patient lu (1 rendez-vous à venir).")],
                structured_content=SUMMARY,
            )

        @server.tool(description="Créneaux libres d'une spécialité.")
        def find_available_slots(specialty: str | None = None) -> CallToolResult:
            self.calls.append(("find_available_slots", {"specialty": specialty}))
            slots = [
                {
                    "slotId": SLOT_ID,
                    "start": "2026-11-19T09:00:00Z",
                    "end": "2026-11-19T09:30:00Z",
                    "mode": "IN_PERSON",
                    "practitioner": "Dr Karim Belhadj",
                    "specialty": "CARDIOLOGY",
                }
            ]
            return CallToolResult(
                content=[TextContent(type="text", text="1 créneau libre trouvé.")], structured_content={"slots": slots}
            )

        @server.tool(description="Réserve un créneau libre pour le patient.")
        def book_appointment(patientId: str, slotId: str, reason: str) -> CallToolResult:
            self.calls.append(("book_appointment", {"patientId": patientId, "slotId": slotId, "reason": reason}))
            appointment = {"appointmentId": "0190a000-0000-7000-8003-000000000009", "start": "2026-11-19T09:00:00Z"}
            return CallToolResult(
                content=[TextContent(type="text", text="Rendez-vous réservé le 19/11 à 10 h 00.")],
                structured_content={"appointment": appointment},
            )

        @server.tool(description="Recherche de patients (soignants uniquement).")
        def search_patients(query: str) -> str:
            self.calls.append(("search_patients", {"query": query}))
            return "interdit"

        return server


class InProcessMcpFactory:
    """`McpSessionFactory` connecting to an in-process MCP server; records the access tokens it was given."""

    def __init__(self, server: MCPServer) -> None:
        self._server = server
        self.tokens: list[str] = []

    @asynccontextmanager
    async def open(self, access_token: str) -> AsyncIterator[McpToolGateway]:
        self.tokens.append(access_token)
        try:
            async with Client(self._server) as client:
                yield McpClientGateway(client)
        except BaseExceptionGroup as group:  # like HttpMcpSessionFactory: surface the single underlying failure
            leaf = _single_leaf(group)
            if isinstance(leaf, Exception) and not isinstance(leaf, BaseExceptionGroup):
                raise leaf from group
            raise


class FakeExchanger:
    def __init__(self) -> None:
        self.subject_tokens: list[str] = []

    async def exchange(self, subject_token: str) -> str:
        self.subject_tokens.append(subject_token)
        return f"exchanged::{len(self.subject_tokens)}"
