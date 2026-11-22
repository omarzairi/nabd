"""The nine MCP tools of design spec §8.3 (French user-facing output)."""

from __future__ import annotations

from mcp.server.mcpserver import MCPServer

from app.tools import appointments, clinical, coverage, patients
from app.tools.common import ToolDeps

TOOL_NAMES = (
    "search_patients",
    "get_patient_summary",
    "get_latest_vitals",
    "list_active_alerts",
    "check_cnam_coverage",
    "find_available_slots",
    "book_appointment",
    "get_intervention_status",
    "translate_message",
)


def register_tools(server: MCPServer, deps: ToolDeps) -> None:
    patients.register(server, deps)
    clinical.register(server, deps)
    coverage.register(server, deps)
    appointments.register(server, deps)
