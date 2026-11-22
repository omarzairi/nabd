"""`POST /v1/assistant/messages` — patient assistant (role `patient`; the patient is the token's `patient_id`)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app.api.auth import require_roles
from app.api.problems import ProblemError
from app.assistant.conversations import ConversationNotFoundError
from app.assistant.models import AssistantMessageRequest
from app.assistant.service import AssistantService, PatientContextMissingError
from app.security.jwt import Principal

router = APIRouter(tags=["Assistant patient"])


@router.post("/v1/assistant/messages", response_model=None)
async def send_assistant_message(
    body: AssistantMessageRequest,
    request: Request,
    principal: Principal = Depends(require_roles("patient")),  # noqa: B008
) -> JSONResponse:
    service: AssistantService = request.app.state.container.assistant_service
    try:
        response = await service.reply(principal, body)
    except ConversationNotFoundError as error:
        raise ProblemError(404, "Aucune conversation ne porte cet identifiant.") from error
    except PatientContextMissingError as error:
        raise ProblemError(403, "Le jeton ne désigne aucun patient (revendication patient_id absente).") from error
    return JSONResponse(response.model_dump(mode="json", by_alias=True, exclude_none=True))
