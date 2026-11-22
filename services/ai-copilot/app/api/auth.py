"""FastAPI dependencies: bearer authentication and role checks (`x-required-roles` of the contract)."""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from fastapi import Request

from app.api.problems import ProblemError
from app.security.jwt import InvalidTokenError, JwtValidator, Principal


async def authenticate(request: Request) -> Principal:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise ProblemError(401, "Le jeton d'accès est absent, expiré ou invalide.")
    validator: JwtValidator = request.app.state.container.jwt_validator
    try:
        return await validator.validate(token.strip())
    except InvalidTokenError as error:
        raise ProblemError(401, "Le jeton d'accès est absent, expiré ou invalide.") from error


def require_roles(*roles: str) -> Callable[[Request], Awaitable[Principal]]:
    async def dependency(request: Request) -> Principal:
        principal = await authenticate(request)
        if not principal.has_any_role(roles):
            raise ProblemError(403, "Votre rôle ne permet pas cette opération.")
        return principal

    return dependency
