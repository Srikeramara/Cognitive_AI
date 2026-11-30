"""FastAPI dependencies: settings, DB session, authenticated actor and role guards."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Callable, Coroutine
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.core.config import Settings, get_settings
from pathwise.core.errors import AuthenticationError, PermissionDeniedError
from pathwise.core.security import decode_access_token
from pathwise.db.session import session_scope
from pathwise.modules.identity.models import User, UserRole

_bearer = HTTPBearer(auto_error=False)


async def get_db(request: Request) -> AsyncIterator[AsyncSession]:
    async for session in session_scope(request.app.state.session_factory):
        yield session


# scope="function": the unit of work commits when the endpoint returns and *before* the response is
# sent, so a client never sees "success" for a write that later fails, and an immediate refetch
# always reads committed data. (FastAPI's default "request" scope would commit after sending.)
DbSession = Annotated[AsyncSession, Depends(get_db, scope="function")]


@dataclass(frozen=True, slots=True)
class Actor:
    """The authenticated user performing a request, plus request metadata for auditing."""

    id: uuid.UUID
    institution_id: uuid.UUID
    role: UserRole
    full_name: str
    request_id: str | None
    ip_address: str | None
    user_agent: str | None
    session_id: uuid.UUID | None = None

    @property
    def is_admin(self) -> bool:
        return self.role == UserRole.ADMIN

    @property
    def is_faculty(self) -> bool:
        return self.role == UserRole.FACULTY

    @property
    def is_student(self) -> bool:
        return self.role == UserRole.STUDENT


async def get_actor(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: Annotated[Settings, Depends(get_settings)],
    db: DbSession,
) -> Actor:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AuthenticationError("Sign in to continue.")
    claims = decode_access_token(settings, credentials.credentials)
    user = await db.get(User, claims.user_id)
    if user is None or not user.is_active or user.institution_id != claims.institution_id:
        raise AuthenticationError("Your account is not active.")
    return Actor(
        id=user.id,
        institution_id=user.institution_id,
        role=user.role,
        full_name=user.full_name,
        request_id=getattr(request.state, "request_id", None),
        ip_address=request.client.host if request.client else None,
        user_agent=(request.headers.get("user-agent") or "")[:255] or None,
        session_id=claims.session_id,
    )


def require_roles(*roles: UserRole) -> Callable[..., Coroutine[Any, Any, Actor]]:
    async def _guard(actor: Annotated[Actor, Depends(get_actor)]) -> Actor:
        if actor.role not in roles:
            raise PermissionDeniedError("You don't have access to this action.")
        return actor

    return _guard


CurrentActor = Annotated[Actor, Depends(get_actor)]
AdminActor = Annotated[Actor, Depends(require_roles(UserRole.ADMIN))]
StaffActor = Annotated[Actor, Depends(require_roles(UserRole.ADMIN, UserRole.FACULTY))]
StudentActor = Annotated[Actor, Depends(require_roles(UserRole.STUDENT))]
AppSettings = Annotated[Settings, Depends(get_settings)]
