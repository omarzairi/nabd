"""Pseudonymiser applied to every payload sent to a language model (design spec §8.1, OWASP LLM02/LLM06).

Three layers, from strongest to weakest:
1. **Allow-list projection** of the briefing context: only clinical fields reach the model (no `patientRef`, no
   `interventionId`, no free identifier field exists in the projection).
2. **Deny-keys** for structured tool results: identity fields are dropped (`cnamIdentifier`, names, contact data,
   address); `birthDate` becomes an age; the current patient's id becomes an opaque alias.
3. **Text scrubbing** of every remaining string: CNAM identifiers, e-mails, phone numbers, UUIDs, dates (free text
   only) and the names of the reference data set (patients and their emergency contacts).
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

import yaml

from app.briefing.models import BriefingRequest

NAME_PLACEHOLDER = "[nom]"
ID_PLACEHOLDER = "[identifiant]"
DATE_PLACEHOLDER = "[date]"
CONTACT_PLACEHOLDER = "[coordonnées]"

# Keys whose value identifies a person: dropped wherever they appear in a structured payload.
_DENY_KEYS = frozenset(
    {
        "cnamidentifier",
        "identifiantunique",
        "givenname",
        "familyname",
        "fullname",
        "patientname",
        "name",
        "phone",
        "email",
        "address",
        "emergencycontact",
        "telecom",
        "identifier",
        "username",
        "preferredusername",
    }
)
_BIRTH_DATE_KEYS = frozenset({"birthdate", "datenaissance"})

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# International form (+216 …) or a bare Tunisian 8-digit number; '-' is not a bare separator (ISO dates stay intact).
_PHONE = re.compile(r"(?:\+|\b00)\d{1,3}(?:[\s.-]?\d){7,12}\b|\b\d{2}(?:[\s.]?\d){6}\b")
_UUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
# CNAM unique identifier: 10 characters [0-9A-Z] containing at least one digit (seed hypothesis).
_CNAM_ID = re.compile(r"\b(?=[0-9A-Z]*\d)[0-9A-Z]{10}\b")
_DATE = re.compile(
    r"\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}\s+(?:janv|févr|mars|avr|mai|juin|juil|août|"
    r"sept|oct|nov|déc)\w*\.?\s+\d{4})\b",
    re.IGNORECASE,
)
_YEAR = re.compile(r"\b(?:19|20)\d{2}\b")
_HONORIFIC = re.compile(r"\b(?:M\.|Mme|Mlle|Monsieur|Madame|Mademoiselle)\s+(?:[A-ZÀ-Ý][\w'-]+\s?){1,3}")


@dataclass(frozen=True)
class ScrubResult:
    text: str
    redactions: int


def _fold(value: str) -> str:
    """Lower-case, accent-free form used for key comparison."""
    decomposed = unicodedata.normalize("NFKD", value)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower().replace("_", "")


def _age_on(birth: date, today: date) -> int:
    return today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))


class Pseudonymizer:
    """Stateless (thread-safe) pseudonymiser built from the reference data set."""

    def __init__(self, known_names: Iterable[str] = (), *, today: date | None = None) -> None:
        names = sorted({n.strip() for n in known_names if n and len(n.strip()) >= 3}, key=len, reverse=True)
        self._names = (
            re.compile(r"\b(?:" + "|".join(re.escape(n) for n in names) + r")\b", re.IGNORECASE) if names else None
        )
        self._today = today

    @classmethod
    def from_seed(cls, path: Path, *, today: date | None = None) -> Pseudonymizer:
        """Load the names of the reference patients and their emergency contacts (contracts/seed/seed-data.yaml)."""
        document = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        names: list[str] = []
        for patient in document.get("patients", []):
            given, family = patient.get("givenName", ""), patient.get("familyName", "")
            names += [f"{given} {family}", given, family]
            contact = patient.get("emergencyContact") or {}
            contact_name = contact.get("name", "")
            names += [contact_name, *contact_name.split()]
        return cls(names, today=today)

    # ------------------------------------------------------------------------------------------------- text
    def scrub_text_with_count(self, text: str, *, dates: bool = True) -> ScrubResult:
        count = 0

        def sub(pattern: re.Pattern[str], token: str, value: str) -> str:
            nonlocal count
            value, n = pattern.subn(token, value)
            count += n
            return value

        value = sub(_EMAIL, CONTACT_PLACEHOLDER, text)
        value = sub(_UUID, ID_PLACEHOLDER, value)
        if dates:
            value = sub(_DATE, DATE_PLACEHOLDER, value)
            value = sub(_YEAR, DATE_PLACEHOLDER, value)
        value = sub(_PHONE, CONTACT_PLACEHOLDER, value)
        value = sub(_CNAM_ID, ID_PLACEHOLDER, value)
        value = sub(_HONORIFIC, NAME_PLACEHOLDER + " ", value)
        if self._names is not None:
            value = sub(self._names, NAME_PLACEHOLDER, value)
        return ScrubResult(re.sub(r"\s{2,}", " ", value).strip(), count)

    def scrub_text(self, text: str, *, dates: bool = True) -> str:
        return self.scrub_text_with_count(text, dates=dates).text

    # ------------------------------------------------------------------------------------------------- briefing
    def project_briefing(self, request: BriefingRequest) -> dict[str, Any]:
        """Allow-list projection of a briefing request: what the model may see, and nothing else."""

        def text(value: str | None) -> str | None:
            return self.scrub_text(value) if value else value

        projected: dict[str, Any] = {
            "patient": request.patient.model_dump(by_alias=True, exclude_none=True),
            "alert": {
                "type": request.alert.type,
                "risk": request.alert.risk,
                "message": text(request.alert.message),
                "raisedAt": request.alert.raised_at.isoformat(),
            },
            "news2": request.news2.model_dump(by_alias=True, exclude_none=True),
            "conditions": [
                {"icd10Code": c.icd10_code, "label": text(c.label), "apci": bool(c.apci)} for c in request.conditions
            ],
            "allergies": [
                {"substance": text(a.substance), "severity": a.severity, "reaction": text(a.reaction)}
                for a in request.allergies
            ],
            "treatments": [{"dci": text(t.dci), "dosage": text(t.dosage)} for t in request.treatments],
            "coverageStatus": request.coverage_status,
            "routingDecision": request.routing_decision,
        }
        if request.vitals_window is not None:
            projected["vitalsWindow"] = request.vitals_window.model_dump(mode="json", by_alias=True, exclude_none=True)
        cleaned: dict[str, Any] = _drop_none(projected)
        return cleaned

    # ------------------------------------------------------------------------------------------------- tool results
    def scrub_payload(self, value: Any, *, aliases: Mapping[str, str] | None = None) -> Any:
        """Deep copy of a structured payload without identity fields; known ids replaced by their alias."""
        alias_map = dict(aliases or {})

        def walk(node: Any) -> Any:
            if isinstance(node, Mapping):
                result: dict[str, Any] = {}
                for key, item in node.items():
                    folded = _fold(str(key))
                    if folded in _BIRTH_DATE_KEYS:
                        age = self._age_from(item)
                        if age is not None:
                            result["age"] = age
                        continue
                    if folded in _DENY_KEYS:
                        continue
                    result[str(key)] = walk(item)
                return result
            if isinstance(node, list | tuple):
                return [walk(item) for item in node]
            if isinstance(node, str):
                if node in alias_map:
                    return alias_map[node]
                for original, alias in alias_map.items():
                    node = node.replace(original, alias)
                return self.scrub_text(node, dates=False)
            return node

        return walk(value)

    def _age_from(self, value: Any) -> int | None:
        try:
            birth = date.fromisoformat(str(value)[:10])
        except ValueError:
            return None
        return _age_on(birth, self._today or date.today())


def _drop_none(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _drop_none(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_drop_none(v) for v in value]
    return value
