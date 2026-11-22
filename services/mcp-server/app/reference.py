"""Reference data served as MCP resources, read from `contracts/seed/seed-data.yaml` (`SEED_DATA_PATH`)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

_PARAMETERS = {
    "RESPIRATORY_RATE": "Fréquence respiratoire (/min)",
    "SPO2_SCALE_1": "SpO2 — échelle 1 (%)",
    "SPO2_SCALE_2": "SpO2 — échelle 2, insuffisance respiratoire hypercapnique (%)",
    "SUPPLEMENTAL_OXYGEN": "Oxygène d'appoint",
    "SYSTOLIC_BP": "Pression artérielle systolique (mmHg)",
    "PULSE": "Fréquence cardiaque (/min)",
    "CONSCIOUSNESS": "Niveau de conscience (ACVPU)",
    "TEMPERATURE": "Température (°C)",
}


@dataclass(frozen=True)
class ReferenceData:
    news2: dict[str, Any]
    cnam_tables: dict[str, Any]

    @classmethod
    def load(cls, path: Path) -> ReferenceData:
        document = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        return cls(
            news2=(document.get("clinical") or {}).get("news2") or {},
            cnam_tables=(document.get("cnam") or {}).get("referenceTables") or {},
        )

    def news2_markdown(self) -> str:
        """The NEWS2 protocol (RCP 2017) as a French Markdown document."""
        lines = [
            "# Protocole NEWS2 (National Early Warning Score 2)",
            "",
            f"Source : {self.news2.get('source', 'Royal College of Physicians, 2017')}.",
            f"Limite : {self.news2.get('notApplicable', '')}",
            "",
            "## Barème par paramètre",
        ]
        for parameter, bands in (self.news2.get("scoring") or {}).items():
            lines += ["", f"### {_PARAMETERS.get(parameter, parameter)}", "", "| Plage | Points |", "|---|---|"]
            for band in bands:
                lines.append(f"| {_band_label(band)} | {band.get('points')} |")
        lines += ["", "## Bandes de risque", "", "| Risque | Règle | Surveillance |", "|---|---|---|"]
        for band in self.news2.get("riskBands") or []:
            lines.append(f"| {band.get('risk')} | {band.get('rule')} | {band.get('monitoring')} |")
        lines += [
            "",
            "Le score NEWS2 est calculé de façon déterministe par la télémétrie ; il n'est jamais "
            "décidé par un modèle de langage.",
        ]
        return "\n".join(lines) + "\n"


def _band_label(band: dict[str, Any]) -> str:
    parts = []
    if "level" in band:
        parts.append(f"niveau {band['level']}")
    if "onOxygen" in band:
        parts.append("sous oxygène" if band["onOxygen"] else "sous air")
    low, high = band.get("min"), band.get("max")
    if low is not None and high is not None:
        parts.append(f"{low} à {high}")
    elif low is not None:
        parts.append(f"≥ {low}")
    elif high is not None:
        parts.append(f"≤ {high}")
    return ", ".join(parts) or "—"
