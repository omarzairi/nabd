"""Briefing request/response models — a faithful copy of `contracts/openapi/ai-copilot.v1.yaml` schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

Sex = Literal["MALE", "FEMALE"]
ClinicalService = Literal["CARDIOLOGY", "PNEUMOLOGY", "ENDOCRINOLOGY", "GERIATRICS", "EMERGENCY"]
AlertType = Literal[
    "TACHYCARDIA",
    "BRADYCARDIA",
    "HYPOXEMIA",
    "RESPIRATORY_DISTRESS",
    "FALL",
    "SUSPECTED_CARDIAC_EVENT",
    "NEWS2_THRESHOLD",
]
RiskLevel = Literal["LOW", "LOW_MEDIUM", "MEDIUM", "HIGH"]
VitalType = Literal[
    "HEART_RATE", "RESPIRATORY_RATE", "SPO2", "SYSTOLIC_BP", "DIASTOLIC_BP", "TEMPERATURE", "BLOOD_GLUCOSE"
]
Spo2Scale = Literal["SCALE_1", "SCALE_2"]
News2Parameter = Literal[
    "RESPIRATORY_RATE", "SPO2", "SUPPLEMENTAL_OXYGEN", "SYSTOLIC_BP", "PULSE", "CONSCIOUSNESS", "TEMPERATURE"
]
CoverageStatus = Literal["COVERED", "CLOSED", "UNKNOWN"]
RoutingDecision = Literal["AMBULANCE", "EMERGENCY_APPOINTMENT"]
Trend = Literal["RISING", "FALLING", "STABLE"]
Unit = Literal["/min", "%", "mm[Hg]", "Cel", "mg/dL"]
GeneratedBy = Literal["LLM", "RULES"]


class _Strict(BaseModel):
    """`additionalProperties: false` in the contract: unknown properties are refused."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True, frozen=True)


class _Tolerant(BaseModel):
    """No `additionalProperties` constraint in the contract: unknown properties are dropped (tolerant reader)."""

    model_config = ConfigDict(extra="ignore", alias_generator=to_camel, populate_by_name=True, frozen=True)


class PatientInfo(_Strict):
    age: int = Field(ge=16, le=130)
    sex: Sex
    service: ClinicalService | None = None


class AlertInfo(_Strict):
    type: AlertType
    risk: RiskLevel
    message: str | None = Field(default=None, max_length=500)
    raised_at: AwareDatetime


class VitalAggregate(_Tolerant):
    type: VitalType
    loinc_code: str = Field(pattern=r"^[0-9]{1,5}-[0-9]$")
    unit: Unit
    min: float
    max: float
    mean: float
    last: float
    trend: Trend | None = None


class VitalsWindow(_Strict):
    window_start: AwareDatetime
    window_end: AwareDatetime
    aggregates: list[VitalAggregate]


class News2Component(_Tolerant):
    parameter: News2Parameter
    value: float
    points: int = Field(ge=0, le=3)


class News2Score(_Tolerant):
    total: int = Field(ge=0, le=20)
    risk: RiskLevel
    spo2_scale: Spo2Scale
    components: list[News2Component]
    red_parameter: News2Parameter | None = None
    complete: bool


class Condition(_Strict):
    icd10_code: str = Field(alias="icd10Code", pattern=r"^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$")
    label: str
    apci: bool | None = None


class Allergy(_Strict):
    substance: str
    severity: Literal["MILD", "MODERATE", "SEVERE"]
    reaction: str | None = None


class Treatment(_Strict):
    dci: str
    atc_code: str | None = Field(default=None, pattern=r"^[A-Z][0-9]{2}[A-Z]{2}[0-9]{2}$")
    dosage: str | None = None


class BriefingRequest(_Strict):
    """Structured, pseudonymised context of an intervention (from the orchestrator)."""

    intervention_id: UUID
    patient_ref: str = Field(pattern=r"^patient-[0-9a-f]{8,32}$")
    patient: PatientInfo
    alert: AlertInfo
    vitals_window: VitalsWindow | None = None
    news2: News2Score
    conditions: list[Condition]
    allergies: list[Allergy]
    treatments: list[Treatment]
    coverage_status: CoverageStatus
    routing_decision: RoutingDecision
    locale: Literal["fr"] = "fr"


class Finding(_Strict):
    statement: str = Field(min_length=1)
    source_ref: str = Field(min_length=1)


class BriefingSheet(_Strict):
    """Structured French intervention sheet (feeds `InterventionSheetInput` as is)."""

    summary: str = Field(min_length=1, max_length=1200)
    findings: list[Finding]
    recommendations: list[str]
    allergies: list[str]
    current_treatments: list[str]
    coverage_note: str | None = None


class SourceRef(_Strict):
    ref: str
    label: str


class BriefingResponse(_Strict):
    sheet: BriefingSheet
    generated_by: GeneratedBy
    model: str | None = None
    sources: list[SourceRef]
    disclaimer: str
    generated_at: datetime
    latency_ms: int | None = Field(default=None, ge=0)


DISCLAIMER = (
    "Aide à la décision générée automatiquement, à valider par un médecin. "
    "Elle ne constitue ni un diagnostic ni une prescription."
)
