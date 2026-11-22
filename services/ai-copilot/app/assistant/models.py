"""Assistant request/response models — copy of the `contracts/openapi/ai-copilot.v1.yaml` schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.briefing.models import GeneratedBy

McpTool = Literal[
    "search_patients",
    "get_patient_summary",
    "get_latest_vitals",
    "list_active_alerts",
    "check_cnam_coverage",
    "find_available_slots",
    "book_appointment",
    "get_intervention_status",
    "translate_message",
]

DISCLAIMER = "Cet assistant ne remplace pas un avis médical. En cas d'urgence, appelez le 190."


class _Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class AssistantMessageRequest(_Model):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    conversation_id: UUID | None = None
    message: str = Field(min_length=1, max_length=2000)


class AssistantReply(_Model):
    role: Literal["assistant"] = "assistant"
    content: str
    created_at: datetime


class ToolCallRecord(_Model):
    tool: McpTool
    arguments: dict[str, Any] | None = None
    status: Literal["SUCCEEDED", "FAILED"]
    summary: str | None = None


class AssistantMessageResponse(_Model):
    conversation_id: UUID
    reply: AssistantReply
    tool_calls: list[ToolCallRecord]
    generated_by: GeneratedBy
    model: str | None = None
    disclaimer: str = DISCLAIMER
