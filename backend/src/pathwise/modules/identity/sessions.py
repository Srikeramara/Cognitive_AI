"""Browser sessions: issue, rotate, hold and revoke refresh tokens.

The access token is short-lived and travels as a Bearer header. The refresh token lives in an httpOnly
cookie that scripts can't read, is stored here only as a SHA-256 hash, and is replaced on every use.

How long a session lasts depends on the device, as the institute admin decides:

* **Keep me signed in** (personal phone or laptop): a persistent cookie; the session stays alive while
  the person keeps using it at least every ``remember_me_days`` days, up to a hard limit of
  ``remembered_session_max_days``.
* **Shared or lab computer** (the default): a cookie the browser deletes when it closes; the session
  ends after ``idle_timeout_minutes`` without activity, and at most ``session_ttl_hours`` after sign-in.

While a test is running, its session is *held* until the test's deadline, whatever the idle or hard
limits say: a student solving on rough paper for an hour without touching the screen is not signed out.

Reuse of an old refresh token is the classic sign of theft. Within a few seconds of a rotation it is
just two tabs refreshing together, so it is tolerated (an access token is issued, the cookie is left
alone). Later than that, the whole session is revoked and both holders must sign in again.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from pathwise.core.config import Settings
from pathwise.core.errors import AuthenticationError, NotFoundError
from pathwise.core.logging import get_logger
from pathwise.core.security import create_access_token, hash_refresh_token, new_refresh_token
from pathwise.modules.audit.models import AuditLog
from pathwise.modules.identity.models import AuthSession, Institution, User
from pathwise.modules.identity.schemas import SessionOut, TokenResponse, UserOut

log = get_logger(__name__)

ENDED = "Your session has ended. Please sign in again."
# A held session stays open this long after the test's deadline (to submit, and to read the result).
HOLD_MARGIN = timedelta(minutes=15)


@dataclass(frozen=True, slots=True)
class Issued:
    response: TokenResponse
    refresh_token: str | None  # None: keep the cookie the browser already has
    session_expires_at: datetime
    remembered: bool


@dataclass(frozen=True, slots=True)
class ClientInfo:
    user_agent: str | None
    ip_address: str | None


def _idle_window(institution: Institution, remembered: bool) -> timedelta:
    if remembered:
        return timedelta(days=institution.remember_me_days)
    return timedelta(minutes=institution.idle_timeout_minutes)


def _issue(settings: Settings, user: User, session: AuthSession, refresh_token: str | None) -> Issued:
    ends = session.ends_at()
    token, expires_at = create_access_token(
        settings,
        user_id=user.id,
        institution_id=user.institution_id,
        role=user.role.value,
        session_id=session.id,
        not_after=ends,
    )
    return Issued(
        TokenResponse(
            access_token=token,
            expires_at=expires_at,
            session_expires_at=ends,
            remembered=session.remembered,
            user=UserOut.model_validate(user),
        ),
        refresh_token,
        session.expires_at,
        session.remembered,
    )


async def start(
    db: AsyncSession, settings: Settings, user: User, client: ClientInfo, *, remember: bool = False
) -> Issued:
    """A new session at sign-in. "Keep me signed in" is honoured only if the institute offers it."""
    institution = await db.get(Institution, user.institution_id)
    assert institution is not None
    remembered = remember and institution.remember_me_days > 0
    now = datetime.now(UTC)
    hard = (
        timedelta(days=settings.remembered_session_max_days)
        if remembered
        else timedelta(hours=settings.session_ttl_hours)
    )
    raw = new_refresh_token()
    session = AuthSession(
        user_id=user.id,
        institution_id=user.institution_id,
        token_hash=hash_refresh_token(raw),
        expires_at=now + hard,
        idle_expires_at=now + _idle_window(institution, remembered),
        remembered=remembered,
        last_used_at=now,
        user_agent=client.user_agent,
        ip_address=client.ip_address,
    )
    db.add(session)
    await db.flush()
    return _issue(settings, user, session, raw)


async def refresh(db: AsyncSession, settings: Settings, raw: str | None, client: ClientInfo) -> Issued:
    """Exchange a refresh token for a new access token (and a new refresh token).

    Activity keeps a session alive: each refresh moves the idle limit forward (never the hard limit).
    Raises AuthenticationError when the session can't continue. The caller must still commit, so a
    revocation for token reuse is kept.
    """
    if not raw:
        raise AuthenticationError(ENDED)
    now = datetime.now(UTC)
    digest = hash_refresh_token(raw)
    session = await db.scalar(select(AuthSession).where(AuthSession.token_hash == digest).with_for_update())
    concurrent = False
    if session is None:
        session = await db.scalar(
            select(AuthSession).where(AuthSession.previous_hash == digest).with_for_update()
        )
        if session is None:
            raise AuthenticationError(ENDED)
        grace = timedelta(seconds=settings.refresh_reuse_grace_seconds)
        if (
            session.revoked_at is None
            and session.rotated_at is not None
            and now - session.rotated_at <= grace
        ):
            concurrent = True
        else:
            if session.revoked_at is None:
                _revoke(session, now, "token_reuse")
                db.add(
                    AuditLog(
                        institution_id=session.institution_id,
                        actor_id=session.user_id,
                        action="auth.refresh_reuse_detected",
                        entity_type="auth_session",
                        entity_id=session.id,
                        ip_address=client.ip_address,
                    )
                )
                log.warning("refresh_token_reuse", session_id=str(session.id), user_id=str(session.user_id))
            raise AuthenticationError(ENDED)
    if session.revoked_at is not None or session.ends_at() <= now:
        raise AuthenticationError(ENDED)
    user = await db.scalar(
        select(User)
        .where(User.id == session.user_id)
        .options(selectinload(User.student_profile), selectinload(User.faculty_profile))
    )
    if user is None or not user.is_active or user.institution_id != session.institution_id:
        _revoke(session, now, "account_inactive")
        raise AuthenticationError("Your account is not active. Contact your institute administrator.")
    institution = await db.get(Institution, session.institution_id)
    assert institution is not None
    if session.remembered and institution.remember_me_days == 0:
        session.remembered = False  # the institute stopped offering it: fall back to shared-device rules
    session.idle_expires_at = now + _idle_window(institution, session.remembered)
    session.last_used_at = now
    if concurrent:
        return _issue(settings, user, session, None)
    new_raw = new_refresh_token()
    session.previous_hash = digest
    session.token_hash = hash_refresh_token(new_raw)
    session.rotated_at = now
    return _issue(settings, user, session, new_raw)


async def hold_until(db: AsyncSession, session_id: uuid.UUID | None, deadline: datetime) -> None:
    """Keep a session open until a test's deadline (plus a margin to submit), whatever the timeouts."""
    if session_id is None:
        return
    session = await db.get(AuthSession, session_id)
    if session is None or session.revoked_at is not None:
        return
    until = deadline + HOLD_MARGIN
    if session.hold_until is None or session.hold_until < until:
        session.hold_until = until


async def end(db: AsyncSession, raw: str | None, client: ClientInfo) -> None:
    """Sign out: revoke the session the cookie belongs to (if any)."""
    if not raw:
        return
    digest = hash_refresh_token(raw)
    session = await db.scalar(
        select(AuthSession).where((AuthSession.token_hash == digest) | (AuthSession.previous_hash == digest))
    )
    if session is None or session.revoked_at is not None:
        return
    _revoke(session, datetime.now(UTC), "signed_out")
    db.add(
        AuditLog(
            institution_id=session.institution_id,
            actor_id=session.user_id,
            action="auth.logout",
            entity_type="auth_session",
            entity_id=session.id,
            ip_address=client.ip_address,
        )
    )


async def revoke_for_user(
    db: AsyncSession, user_id: uuid.UUID, *, reason: str, keep: uuid.UUID | None = None
) -> int:
    """End every live session of a user (password change, reset or deactivation), optionally but one."""
    stmt = (
        update(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC), revoked_reason=reason)
    )
    if keep is not None:
        stmt = stmt.where(AuthSession.id != keep)
    result = await db.execute(stmt)
    return int(getattr(result, "rowcount", 0) or 0)


# --- Signed-in devices ------------------------------------------------------------------------


async def list_for_user(db: AsyncSession, user_id: uuid.UUID, current: uuid.UUID | None) -> list[SessionOut]:
    now = datetime.now(UTC)
    rows = await db.scalars(
        select(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .order_by(AuthSession.last_used_at.desc())
    )
    return [
        SessionOut(
            id=s.id,
            device=describe_device(s.user_agent),
            ip_address=s.ip_address,
            signed_in_at=s.created_at,
            last_active_at=s.last_used_at,
            remembered=s.remembered,
            current=s.id == current,
            in_test=bool(s.hold_until and s.hold_until > now),
        )
        for s in rows
        if s.ends_at() > now
    ]


async def revoke_one(db: AsyncSession, user_id: uuid.UUID, session_id: uuid.UUID) -> None:
    session = await db.get(AuthSession, session_id)
    if session is None or session.user_id != user_id:
        raise NotFoundError("Device not found.")
    if session.revoked_at is None:
        _revoke(session, datetime.now(UTC), "signed_out_remotely")


def describe_device(user_agent: str | None) -> str:
    """A friendly "Chrome on Windows" from a user-agent string (enough to recognise your own device)."""
    ua = user_agent or ""
    browser = next(
        (
            name
            for name, pattern in (
                ("Edge", r"Edg/"),
                ("Opera", r"OPR/"),
                ("Samsung Internet", r"SamsungBrowser"),
                ("Firefox", r"Firefox/"),
                ("Chrome", r"Chrome/|CriOS/"),
                ("Safari", r"Safari/"),
            )
            if re.search(pattern, ua)
        ),
        "Browser",
    )
    system = next(
        (
            name
            for name, pattern in (
                ("Android", r"Android"),
                ("iPhone", r"iPhone"),
                ("iPad", r"iPad"),
                ("Windows", r"Windows"),
                ("Mac", r"Macintosh|Mac OS X"),
                ("ChromeOS", r"CrOS"),
                ("Linux", r"Linux"),
            )
            if re.search(pattern, ua)
        ),
        None,
    )
    return f"{browser} on {system}" if system else browser


def _revoke(session: AuthSession, now: datetime, reason: str) -> None:
    session.revoked_at = now
    session.revoked_reason = reason
