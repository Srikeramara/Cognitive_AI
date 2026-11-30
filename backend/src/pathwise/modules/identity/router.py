from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response, status

from pathwise.api.deps import AdminActor, AppSettings, CurrentActor, DbSession, StaffActor
from pathwise.core.config import Settings
from pathwise.core.errors import AuthenticationError, NotFoundError, problem_response
from pathwise.core.pagination import Page, PageParams, page_params
from pathwise.core.schemas import Message
from pathwise.modules.audit.service import record
from pathwise.modules.identity import service, sessions
from pathwise.modules.identity.models import Institution, UserRole
from pathwise.modules.identity.schemas import (
    BulkUserCreate,
    BulkUserResult,
    InstitutionOut,
    InstitutionPolicyUpdate,
    InstitutionUpdate,
    LoginRequest,
    PasswordChange,
    SessionOut,
    TokenResponse,
    UserCreate,
    UserOut,
    UserUpdate,
)

auth_router = APIRouter(prefix="/auth", tags=["auth"])
users_router = APIRouter(prefix="/users", tags=["users"])


def _client(request: Request) -> sessions.ClientInfo:
    return sessions.ClientInfo(
        user_agent=(request.headers.get("user-agent") or "")[:255] or None,
        ip_address=request.client.host[:45] if request.client else None,
    )


def _set_refresh_cookie(response: Response, settings: Settings, issued: sessions.Issued) -> None:
    if issued.refresh_token is None:
        return
    response.set_cookie(
        settings.refresh_cookie_name,
        issued.refresh_token,
        # Personal device: a persistent cookie. Shared computer: no expiry, so the browser drops it on close.
        max_age=max(0, int((issued.session_expires_at - datetime.now(UTC)).total_seconds()))
        if issued.remembered
        else None,
        path=f"{settings.api_prefix}/auth",  # sent only to sign-in, refresh and sign-out
        httponly=True,  # scripts can't read it, so an XSS bug can't steal the session
        secure=settings.cookie_secure,
        samesite="strict",  # never sent on cross-site requests
    )


def _clear_refresh_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        settings.refresh_cookie_name,
        path=f"{settings.api_prefix}/auth",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
    )


@auth_router.post(
    "/login", response_model=TokenResponse, summary="Sign in with institute code, email and password"
)
async def login(
    body: LoginRequest, request: Request, response: Response, db: DbSession, settings: AppSettings
) -> TokenResponse:
    issued = await service.authenticate(
        db,
        settings,
        institution_code=body.institution_code,
        email=body.email,
        password=body.password,
        client=_client(request),
        remember=body.remember,
    )
    _set_refresh_cookie(response, settings, issued)
    return issued.response


@auth_router.post(
    "/refresh",
    response_model=TokenResponse,
    summary="Get a new access token using the session cookie (rotates the refresh token)",
    responses={401: {"description": "The session has ended; sign in again"}},
)
async def refresh(request: Request, response: Response, db: DbSession, settings: AppSettings) -> Any:
    try:
        issued = await sessions.refresh(
            db, settings, request.cookies.get(settings.refresh_cookie_name), _client(request)
        )
    except AuthenticationError as exc:
        # Returned, not raised: a revocation for token reuse must still be committed.
        problem = problem_response(request, exc)
        _clear_refresh_cookie(problem, settings)
        return problem
    _set_refresh_cookie(response, settings, issued)
    return issued.response


@auth_router.get("/sessions", response_model=list[SessionOut], summary="Devices I'm signed in on")
async def my_sessions(actor: CurrentActor, db: DbSession) -> list[SessionOut]:
    return await sessions.list_for_user(db, actor.id, actor.session_id)


@auth_router.delete(
    "/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Sign out one of my devices"
)
async def sign_out_device(session_id: uuid.UUID, actor: CurrentActor, db: DbSession) -> None:
    await sessions.revoke_one(db, actor.id, session_id)
    await record(db, actor, "auth.device_signed_out", "auth_session", session_id)


@auth_router.post(
    "/sessions/sign-out-others", response_model=Message, summary="Sign out every device except this one"
)
async def sign_out_others(actor: CurrentActor, db: DbSession) -> Message:
    count = await sessions.revoke_for_user(db, actor.id, reason="signed_out_remotely", keep=actor.session_id)
    await record(db, actor, "auth.other_devices_signed_out", "user", actor.id, details={"count": count})
    return Message(message=f"Signed out of {count} other device{'' if count == 1 else 's'}.")


@auth_router.put(
    "/me/institution/policy",
    response_model=InstitutionOut,
    summary="Exam length limits and sign-in rules (admin)",
)
async def update_policy(body: InstitutionPolicyUpdate, actor: AdminActor, db: DbSession) -> InstitutionOut:
    return InstitutionOut.model_validate(await service.update_policy(db, actor, body))


@auth_router.post("/logout", response_model=Message, summary="Sign out: end this browser's session")
async def logout(request: Request, response: Response, db: DbSession, settings: AppSettings) -> Message:
    await sessions.end(db, request.cookies.get(settings.refresh_cookie_name), _client(request))
    _clear_refresh_cookie(response, settings)
    return Message(message="Signed out.")


@auth_router.get("/me", response_model=UserOut, summary="The signed-in user")
async def me(actor: CurrentActor, db: DbSession) -> UserOut:
    return UserOut.model_validate(await service.get_user(db, actor.institution_id, actor.id))


@auth_router.get("/me/institution", response_model=InstitutionOut, summary="The signed-in user's institute")
async def my_institution(actor: CurrentActor, db: DbSession) -> InstitutionOut:
    institution = await db.get(Institution, actor.institution_id)
    if institution is None:
        raise NotFoundError("Institute not found.")
    return InstitutionOut.model_validate(institution)


@users_router.post(
    "", response_model=UserOut, status_code=status.HTTP_201_CREATED, summary="Create a user (admin)"
)
async def create_user(body: UserCreate, actor: AdminActor, db: DbSession) -> UserOut:
    return UserOut.model_validate(await service.create_user(db, actor, body))


@users_router.get("", response_model=Page[UserOut], summary="List users in the institute (staff)")
async def list_users(
    actor: StaffActor,
    db: DbSession,
    page: Annotated[PageParams, Depends(page_params)],
    role: UserRole | None = None,
    search: Annotated[str | None, Query(max_length=100, description="Name, email or roll number")] = None,
) -> Page[UserOut]:
    rows, total = await service.list_users(
        db, actor.institution_id, role=role, search=search, limit=page.limit, offset=page.offset
    )
    return Page(
        items=[UserOut.model_validate(u) for u in rows], total=total, limit=page.limit, offset=page.offset
    )


@users_router.get("/{user_id}", response_model=UserOut, summary="Get a user (staff)")
async def get_user(user_id: uuid.UUID, actor: StaffActor, db: DbSession) -> UserOut:
    return UserOut.model_validate(await service.get_user(db, actor.institution_id, user_id))


@auth_router.post("/me/password", response_model=Message, summary="Change my password")
async def change_password(body: PasswordChange, actor: CurrentActor, db: DbSession) -> Message:
    await service.change_own_password(db, actor, body)
    return Message(message="Password updated.")


@auth_router.put("/me/institution", response_model=InstitutionOut, summary="Update institute details (admin)")
async def update_institution(body: InstitutionUpdate, actor: AdminActor, db: DbSession) -> InstitutionOut:
    return InstitutionOut.model_validate(await service.update_institution(db, actor, body))


@users_router.post("/bulk", response_model=BulkUserResult, summary="Import many users at once (admin)")
async def bulk_create(body: BulkUserCreate, actor: AdminActor, db: DbSession) -> BulkUserResult:
    return await service.bulk_create_users(db, actor, body)


@users_router.patch(
    "/{user_id}", response_model=UserOut, summary="Edit, deactivate or reset password (admin)"
)
async def update_user(user_id: uuid.UUID, body: UserUpdate, actor: AdminActor, db: DbSession) -> UserOut:
    await service.update_user(db, actor, user_id, body)
    return UserOut.model_validate(await service.get_user(db, actor.institution_id, user_id))
