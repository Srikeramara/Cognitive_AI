"""Authentication and user administration."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from pathwise.api.deps import Actor
from pathwise.core.config import Settings
from pathwise.core.errors import (
    AuthenticationError,
    BusinessRuleError,
    ConflictError,
    DomainError,
    NotFoundError,
)
from pathwise.core.logging import get_logger
from pathwise.core.security import hash_password, password_needs_rehash, verify_password
from pathwise.modules.audit.models import AuditLog
from pathwise.modules.audit.service import record
from pathwise.modules.identity import sessions
from pathwise.modules.identity.models import (
    DEFAULT_EXAM_MINUTES,
    FacultyProfile,
    Institution,
    StudentProfile,
    User,
    UserRole,
)
from pathwise.modules.identity.schemas import (
    BulkRowResult,
    BulkUserCreate,
    BulkUserResult,
    InstitutionPolicyUpdate,
    InstitutionUpdate,
    PasswordChange,
    UserCreate,
    UserUpdate,
)

log = get_logger(__name__)

# Verified against when the user does not exist, so response time doesn't reveal valid emails.
_DUMMY_HASH = hash_password("pathwise-timing-equaliser")


_PROFILE_LOADERS = (selectinload(User.student_profile), selectinload(User.faculty_profile))


async def authenticate(
    db: AsyncSession,
    settings: Settings,
    *,
    institution_code: str,
    email: str,
    password: str,
    client: sessions.ClientInfo,
    remember: bool = False,
) -> sessions.Issued:
    stmt = (
        select(User)
        .join(Institution, Institution.id == User.institution_id)
        .where(
            func.lower(Institution.code) == institution_code.lower(), func.lower(User.email) == email.lower()
        )
        .options(*_PROFILE_LOADERS)
    )
    user = await db.scalar(stmt)
    if user is None:
        verify_password(_DUMMY_HASH, password)
        log.info("login_failed", reason="unknown_user", institution_code=institution_code)
        raise AuthenticationError("Incorrect email or password.")
    if not verify_password(user.password_hash, password):
        log.info("login_failed", reason="bad_password", user_id=str(user.id))
        await record(
            db,
            None,
            "auth.login_failed",
            "user",
            user.id,
            institution_id=user.institution_id,
            details={"actor_id": str(user.id)},
        )
        raise AuthenticationError("Incorrect email or password.")
    if not user.is_active:
        raise AuthenticationError("Your account is not active. Contact your institute administrator.")

    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    user.last_login_at = datetime.now(UTC)
    issued = await sessions.start(db, settings, user, client, remember=remember)
    db.add(
        AuditLog(
            institution_id=user.institution_id,
            actor_id=user.id,
            action="auth.login",
            entity_type="user",
            entity_id=user.id,
        )
    )
    log.info("login_succeeded", user_id=str(user.id), role=user.role.value)
    return issued


async def get_user(db: AsyncSession, institution_id: uuid.UUID, user_id: uuid.UUID) -> User:
    user = await db.scalar(
        select(User)
        .where(User.id == user_id, User.institution_id == institution_id)
        .options(*_PROFILE_LOADERS)
    )
    if user is None:
        raise NotFoundError("User not found.")
    return user


async def create_user(db: AsyncSession, actor: Actor, data: UserCreate) -> User:
    exists = await db.scalar(
        select(User.id).where(
            User.institution_id == actor.institution_id, func.lower(User.email) == data.email.lower()
        )
    )
    if exists:
        raise ConflictError("A user with this email already exists in your institute.")

    user = User(
        institution_id=actor.institution_id,
        email=data.email.lower(),
        full_name=data.full_name,
        role=data.role,
        password_hash=hash_password(data.password),
    )
    db.add(user)
    await db.flush()

    if data.role == UserRole.STUDENT and data.student_profile:
        roll_taken = await db.scalar(
            select(StudentProfile.user_id).where(
                StudentProfile.institution_id == actor.institution_id,
                StudentProfile.roll_number == data.student_profile.roll_number,
            )
        )
        if roll_taken:
            raise ConflictError(f"Roll number {data.student_profile.roll_number} is already registered.")
        db.add(
            StudentProfile(
                user_id=user.id, institution_id=actor.institution_id, **data.student_profile.model_dump()
            )
        )
    elif data.role == UserRole.FACULTY and data.faculty_profile:
        db.add(FacultyProfile(user_id=user.id, **data.faculty_profile.model_dump()))

    await db.flush()
    await record(db, actor, "user.created", "user", user.id, details={"role": data.role.value})
    return await get_user(db, actor.institution_id, user.id)


async def list_users(
    db: AsyncSession,
    institution_id: uuid.UUID,
    *,
    role: UserRole | None,
    search: str | None,
    limit: int,
    offset: int,
) -> tuple[list[User], int]:
    stmt = select(User).where(User.institution_id == institution_id)
    if role:
        stmt = stmt.where(User.role == role)
    if search:
        like = f"%{search.lower()}%"
        stmt = stmt.outerjoin(StudentProfile, StudentProfile.user_id == User.id).where(
            func.lower(User.full_name).like(like)
            | func.lower(User.email).like(like)
            | func.lower(StudentProfile.roll_number).like(like)
        )
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = await db.scalars(
        stmt.options(*_PROFILE_LOADERS).order_by(User.full_name).limit(limit).offset(offset)
    )
    return list(rows), total


async def update_user(db: AsyncSession, actor: Actor, user_id: uuid.UUID, data: UserUpdate) -> User:
    user = await get_user(db, actor.institution_id, user_id)
    if user.id == actor.id and data.is_active is False:
        raise BusinessRuleError("You cannot deactivate your own account.")
    changes: dict[str, object] = {}
    if data.full_name is not None:
        user.full_name = data.full_name
        changes["full_name"] = True
    if data.is_active is not None:
        user.is_active = data.is_active
        changes["is_active"] = data.is_active
    if data.password is not None:
        user.password_hash = hash_password(data.password)
        changes["password_reset"] = True
    await db.flush()
    if data.is_active is False or data.password is not None:
        await sessions.revoke_for_user(
            db, user.id, reason="deactivated" if data.is_active is False else "password_reset"
        )
    await record(db, actor, "user.updated", "user", user.id, details=changes)
    return user


async def change_own_password(db: AsyncSession, actor: Actor, data: PasswordChange) -> None:
    user = await db.get(User, actor.id)
    assert user is not None
    if not verify_password(user.password_hash, data.current_password):
        raise BusinessRuleError("Your current password is incorrect.")
    user.password_hash = hash_password(data.new_password)
    # Other browsers signed in with the old password are signed out; this one stays.
    await sessions.revoke_for_user(db, user.id, reason="password_changed", keep=actor.session_id)
    await record(db, actor, "auth.password_changed", "user", user.id)


async def bulk_create_users(db: AsyncSession, actor: Actor, data: BulkUserCreate) -> BulkUserResult:
    """Create many users; each row succeeds or fails on its own (savepoint per row)."""
    rows: list[BulkRowResult] = []
    for index, item in enumerate(data.users, start=1):
        try:
            async with db.begin_nested():
                user = await create_user(db, actor, item)
            rows.append(BulkRowResult(row=index, email=item.email, ok=True, user_id=user.id))
        except DomainError as exc:
            rows.append(BulkRowResult(row=index, email=item.email, ok=False, error=exc.detail))
    created = sum(r.ok for r in rows)
    await record(db, actor, "user.bulk_import", "user", None, details={"created": created, "rows": len(rows)})
    return BulkUserResult(created=created, failed=len(rows) - created, rows=rows)


async def update_policy(db: AsyncSession, actor: Actor, data: InstitutionPolicyUpdate) -> Institution:
    institution = await db.get(Institution, actor.institution_id)
    assert institution is not None
    before = {
        "max_exam_minutes": institution.max_exam_minutes,
        "remember_me_days": institution.remember_me_days,
        "idle_timeout_minutes": institution.idle_timeout_minutes,
        "revaluation_days": institution.revaluation_days,
        "attainment_rules": dict(institution.attainment_rules or {}),
    }
    institution.max_exam_minutes = data.max_exam_minutes
    institution.default_exam_minutes = DEFAULT_EXAM_MINUTES | {
        str(k): v for k, v in data.default_exam_minutes.items()
    }
    institution.remember_me_days = data.remember_me_days
    institution.idle_timeout_minutes = data.idle_timeout_minutes
    institution.revaluation_days = data.revaluation_days
    if data.attainment_rules is not None:  # the exam and sign-in form saves without them
        institution.attainment_rules = data.attainment_rules.model_dump()
    await db.flush()
    await record(
        db,
        actor,
        "institution.policy_updated",
        "institution",
        institution.id,
        details={"before": before, "after": data.model_dump(exclude={"default_exam_minutes"})},
    )
    return institution


async def update_institution(db: AsyncSession, actor: Actor, data: InstitutionUpdate) -> Institution:
    institution = await db.get(Institution, actor.institution_id)
    assert institution is not None
    for key, value in data.model_dump().items():
        setattr(institution, key, value)
    await db.flush()
    await record(db, actor, "institution.updated", "institution", institution.id)
    return institution
