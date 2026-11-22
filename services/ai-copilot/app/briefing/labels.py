"""French labels of the contract enumerations (user-facing strings are French)."""

from __future__ import annotations

VITAL_LABELS = {
    "HEART_RATE": "fréquence cardiaque",
    "RESPIRATORY_RATE": "fréquence respiratoire",
    "SPO2": "SpO2",
    "SYSTOLIC_BP": "pression systolique",
    "DIASTOLIC_BP": "pression diastolique",
    "TEMPERATURE": "température",
    "BLOOD_GLUCOSE": "glycémie",
}

NEWS2_LABELS = {
    "RESPIRATORY_RATE": "fréquence respiratoire",
    "SPO2": "SpO2",
    "SUPPLEMENTAL_OXYGEN": "oxygène d'appoint",
    "SYSTOLIC_BP": "pression systolique",
    "PULSE": "fréquence cardiaque",
    "CONSCIOUSNESS": "niveau de conscience",
    "TEMPERATURE": "température",
}

RISK_LABELS = {
    "LOW": "faible",
    "LOW_MEDIUM": "faible à moyen (paramètre isolé à 3 points)",
    "MEDIUM": "moyen",
    "HIGH": "élevé",
}

ROUTING_LABELS = {"AMBULANCE": "ambulance", "EMERGENCY_APPOINTMENT": "téléconsultation d'urgence"}

SEVERITY_LABELS = {"MILD": "légère", "MODERATE": "modérée", "SEVERE": "sévère"}

UNIT_LABELS = {"/min": "/min", "%": " %", "mm[Hg]": " mmHg", "Cel": " °C", "mg/dL": " mg/dL"}


def format_number(value: float) -> str:
    """French decimal notation without a useless `.0` (132 → "132", 37.2 → "37,2")."""
    text = f"{value:.1f}".rstrip("0").rstrip(".")
    return text.replace(".", ",")
