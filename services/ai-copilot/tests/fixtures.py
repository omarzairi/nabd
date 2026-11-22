"""Test data: the contract example `BriefingRequestInfarctus` (contracts/openapi/ai-copilot.v1.yaml)."""

from __future__ import annotations

import copy
from typing import Any

_INFARCTUS: dict[str, Any] = {
    "interventionId": "0190a000-0000-7000-8005-000000000001",
    "patientRef": "patient-7f3a91c2",
    "patient": {"age": 67, "sex": "MALE", "service": "CARDIOLOGY"},
    "alert": {
        "type": "SUSPECTED_CARDIAC_EVENT",
        "risk": "HIGH",
        "message": "Suspicion d'événement cardiaque — NEWS2 = 9 (risque élevé)",
        "raisedAt": "2026-11-17T10:20:30Z",
    },
    "vitalsWindow": {
        "windowStart": "2026-11-17T10:05:30Z",
        "windowEnd": "2026-11-17T10:20:30Z",
        "aggregates": [
            {
                "type": "HEART_RATE",
                "loincCode": "8867-4",
                "unit": "/min",
                "min": 74,
                "max": 132,
                "mean": 101.4,
                "last": 132,
                "trend": "RISING",
            },
            {
                "type": "SPO2",
                "loincCode": "59408-5",
                "unit": "%",
                "min": 93,
                "max": 97,
                "mean": 95.2,
                "last": 93,
                "trend": "FALLING",
            },
            {
                "type": "RESPIRATORY_RATE",
                "loincCode": "9279-1",
                "unit": "/min",
                "min": 16,
                "max": 24,
                "mean": 19.8,
                "last": 24,
                "trend": "RISING",
            },
            {
                "type": "SYSTOLIC_BP",
                "loincCode": "8480-6",
                "unit": "mm[Hg]",
                "min": 95,
                "max": 132,
                "mean": 112.5,
                "last": 95,
                "trend": "FALLING",
            },
        ],
    },
    "news2": {
        "total": 9,
        "risk": "HIGH",
        "spo2Scale": "SCALE_1",
        "components": [
            {"parameter": "RESPIRATORY_RATE", "value": 24, "points": 2},
            {"parameter": "SPO2", "value": 93, "points": 2},
            {"parameter": "SUPPLEMENTAL_OXYGEN", "value": 0, "points": 0},
            {"parameter": "SYSTOLIC_BP", "value": 95, "points": 2},
            {"parameter": "PULSE", "value": 132, "points": 3},
            {"parameter": "CONSCIOUSNESS", "value": 0, "points": 0},
            {"parameter": "TEMPERATURE", "value": 37.2, "points": 0},
        ],
        "redParameter": "PULSE",
        "complete": True,
    },
    "conditions": [
        {"icd10Code": "I50.9", "label": "Insuffisance cardiaque", "apci": True},
        {"icd10Code": "I10", "label": "Hypertension artérielle essentielle", "apci": False},
    ],
    "allergies": [{"substance": "Pénicilline", "severity": "SEVERE", "reaction": "Éruption cutanée généralisée"}],
    "treatments": [
        {"dci": "Bisoprolol", "atcCode": "C07AB07", "dosage": "1 comprimé le matin"},
        {"dci": "Furosémide", "atcCode": "C03CA01", "dosage": "1 comprimé le matin"},
        {"dci": "Ramipril", "atcCode": "C09AA05", "dosage": "1 comprimé le soir"},
    ],
    "coverageStatus": "COVERED",
    "routingDecision": "AMBULANCE",
    "locale": "fr",
}


def briefing_request_payload() -> dict[str, Any]:
    """A deep copy of the contract example, safe to mutate."""
    return copy.deepcopy(_INFARCTUS)
