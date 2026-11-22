"""Reversible per-conversation aliases for resource identifiers (pseudonymisation that keeps tools usable).

UUIDs never reach the model: a slot becomes `creneau-1`, a practitioner `praticien-1`, … The model calls tools with
the alias; the service translates it back before the MCP call. Aliases live with the conversation, so a slot
proposed in one turn can be booked in the next one.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

UUID_PATTERN = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_KINDS = {
    "slotId": "creneau",
    "practitionerId": "praticien",
    "appointmentId": "rendez-vous",
    "interventionId": "intervention",
}


class ResourceAliases:
    def __init__(self) -> None:
        self._alias_by_id: dict[str, str] = {}
        self._id_by_alias: dict[str, str] = {}
        self._counters: dict[str, int] = {}

    def alias_for(self, resource_id: str, kind: str = "ref") -> str:
        alias = self._alias_by_id.get(resource_id)
        if alias is None:
            self._counters[kind] = self._counters.get(kind, 0) + 1
            alias = f"{kind}-{self._counters[kind]}"
            self._alias_by_id[resource_id] = alias
            self._id_by_alias[alias] = resource_id
        return alias

    def resolve(self, value: Any) -> Any:
        """The identifier behind an alias (other values unchanged)."""
        return self._id_by_alias.get(value, value) if isinstance(value, str) else value

    def register(self, payload: Any, *, reserved: Mapping[str, str]) -> dict[str, str]:
        """Alias every UUID of a tool result (kind from its key); `reserved` maps ids to fixed aliases."""
        mapping = dict(reserved)

        def walk(node: Any, key: str | None) -> None:
            if isinstance(node, Mapping):
                for child_key, child in node.items():
                    walk(child, str(child_key))
            elif isinstance(node, list | tuple):
                for child in node:
                    walk(child, key)
            elif isinstance(node, str) and UUID_PATTERN.match(node) and node not in mapping:
                mapping[node] = self.alias_for(node, _KINDS.get(key or "", "ref"))

        walk(payload, None)
        return mapping
