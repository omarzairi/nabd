"""`POST /v1/briefings` — emergency intervention sheet (role `service`, used by care-orchestrator)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app.api.auth import require_roles
from app.briefing.models import BriefingRequest
from app.briefing.service import BriefingService
from app.security.jwt import Principal

router = APIRouter(tags=["Fiches d'intervention"])


@router.post("/v1/briefings", response_model=None)
async def create_briefing(
    body: BriefingRequest,
    request: Request,
    _: Principal = Depends(require_roles("service")),  # noqa: B008
) -> JSONResponse:
    service: BriefingService = request.app.state.container.briefing_service
    response = await service.create(body)
    return JSONResponse(response.model_dump(mode="json", by_alias=True, exclude_none=True))
