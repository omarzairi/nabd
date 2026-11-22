"""RFC 9457 problem details (`application/problem+json`) with the Nabd `code` and `traceId` extensions."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from opentelemetry import trace
from starlette.exceptions import HTTPException as StarletteHTTPException

PROBLEM_JSON = "application/problem+json"
_log = logging.getLogger(__name__)

_TITLES = {
    400: ("validation-error", "Requête invalide", "VALIDATION_ERROR"),
    401: ("unauthenticated", "Authentification requise", "UNAUTHENTICATED"),
    403: ("forbidden", "Accès refusé", "FORBIDDEN"),
    404: ("not-found", "Ressource introuvable", "NOT_FOUND"),
    405: ("method-not-allowed", "Méthode non autorisée", "METHOD_NOT_ALLOWED"),
    429: ("rate-limited", "Trop de requêtes", "RATE_LIMITED"),
    500: ("internal-error", "Erreur interne", "INTERNAL_ERROR"),
    503: ("not-ready", "Service non prêt", "NOT_READY"),
}


class ProblemError(Exception):
    """Raised by handlers to answer with a problem document."""

    def __init__(self, status: int, detail: str, *, code: str | None = None, title: str | None = None) -> None:
        super().__init__(detail)
        slug, default_title, default_code = _TITLES.get(status, ("error", "Erreur", "ERROR"))
        self.status = status
        self.detail = detail
        self.code = code or default_code
        self.title = title or default_title
        self.type = f"https://nabd.tn/problems/{slug}"


def problem_response(error: ProblemError, request: Request) -> JSONResponse:
    body: dict[str, Any] = {
        "type": error.type,
        "title": error.title,
        "status": error.status,
        "detail": error.detail,
        "instance": request.url.path,
        "code": error.code,
    }
    span_context = trace.get_current_span().get_span_context()
    if span_context.is_valid:
        body["traceId"] = format(span_context.trace_id, "032x")
    headers = {"WWW-Authenticate": 'Bearer realm="nabd"'} if error.status == 401 else None
    return JSONResponse(body, status_code=error.status, media_type=PROBLEM_JSON, headers=headers)


def install_problem_handlers(app: FastAPI) -> None:
    async def on_problem(request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, ProblemError)
        return problem_response(exc, request)

    async def on_validation(request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, RequestValidationError)
        first = exc.errors()[0] if exc.errors() else {}
        location = ".".join(str(part) for part in first.get("loc", ()) if part != "body")
        detail = (
            f"Le champ {location} est invalide : {first.get('msg', 'valeur refusée')}."
            if location
            else ("Le corps de la requête est invalide.")
        )
        return problem_response(ProblemError(400, detail), request)

    async def on_http(request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, StarletteHTTPException)
        detail = exc.detail if isinstance(exc.detail, str) else "Erreur."
        return problem_response(ProblemError(exc.status_code, detail), request)

    async def on_unexpected(request: Request, exc: Exception) -> JSONResponse:
        _log.exception("erreur inattendue")
        return problem_response(ProblemError(500, "Une erreur inattendue est survenue."), request)

    app.add_exception_handler(ProblemError, on_problem)
    app.add_exception_handler(RequestValidationError, on_validation)
    app.add_exception_handler(StarletteHTTPException, on_http)
    app.add_exception_handler(Exception, on_unexpected)
