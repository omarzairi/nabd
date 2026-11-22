"""Access audit (Loi organique 2004-63, design spec §9): one structured log line per tool invocation.

Recorded: subject, client, tool, patient scope (an identifier), outcome. Never the arguments' free text, names or
tokens. Implemented as an MCP `ServerMiddleware`, so no tool can be added without being audited.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.context import CallNext, HandlerResult

_audit = logging.getLogger("nabd.audit")


class ToolAuditMiddleware:
    async def __call__(self, ctx: Any, call_next: CallNext) -> HandlerResult:
        if getattr(ctx, "method", None) != "tools/call":
            return await call_next(ctx)
        params = ctx.params if isinstance(ctx.params, Mapping) else {}
        raw_arguments = params.get("arguments")
        arguments: Mapping[str, Any] = raw_arguments if isinstance(raw_arguments, Mapping) else {}
        access = get_access_token()
        claims = (access.claims or {}) if access else {}
        outcome = "ERROR"
        try:
            result = await call_next(ctx)
            outcome = "FAILED" if _is_error(result) else "SUCCEEDED"
            return result
        finally:
            _audit.info(
                "appel d'outil MCP",
                extra={
                    "event": "mcp_tool_audit",
                    "tool": str(params.get("name")),
                    "subject": access.subject if access else None,
                    "client_id": access.client_id if access else None,
                    "patient_scope": str(arguments.get("patientId") or claims.get("patient_id") or "") or None,
                    "outcome": outcome,
                },
            )


def _is_error(result: HandlerResult) -> bool:
    if isinstance(result, Mapping):
        return bool(result.get("isError") or result.get("is_error"))
    return bool(getattr(result, "is_error", False))
