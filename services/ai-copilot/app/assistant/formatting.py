"""French date/time formatting in Tunis time (UTC+1, no daylight saving since 2009) — no locale dependency."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

TUNIS = timezone(timedelta(hours=1), "Africa/Tunis")
_DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
_MONTHS = [
    "janvier",
    "février",
    "mars",
    "avril",
    "mai",
    "juin",
    "juillet",
    "août",
    "septembre",
    "octobre",
    "novembre",
    "décembre",
]


def parse_instant(value: str) -> datetime | None:
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError, AttributeError:
        return None
    return moment if moment.tzinfo else None


def french_datetime(value: str) -> str:
    """`2026-11-18T08:00:00Z` → `mercredi 18 novembre à 9 h 00`."""
    moment = parse_instant(value)
    if moment is None:
        return value
    local = moment.astimezone(TUNIS)
    return f"{_DAYS[local.weekday()]} {local.day} {_MONTHS[local.month - 1]} à {local.hour} h {local.minute:02d}"
