"""DPDP consent management and Data Principal rights (access / export)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import ConflictError, NotFoundError
from pathwise.modules.analytics.models import StudentInsight
from pathwise.modules.attempts.models import Attempt, Response
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import StudentProfile, User
from pathwise.modules.privacy.models import ConsentPurpose, ConsentRecord, PrivacyNotice


async def current_notice(
    db: AsyncSession, institution_id: uuid.UUID, purpose: ConsentPurpose
) -> PrivacyNotice:
    notice = await db.scalar(
        select(PrivacyNotice)
        .where(PrivacyNotice.institution_id == institution_id, PrivacyNotice.purpose == purpose)
        .order_by(PrivacyNotice.effective_from.desc())
        .limit(1)
    )
    if notice is None:
        raise NotFoundError("Your institute has not published a privacy notice for this purpose yet.")
    return notice


async def active_consent(
    db: AsyncSession, user_id: uuid.UUID, purpose: ConsentPurpose
) -> ConsentRecord | None:
    return await db.scalar(
        select(ConsentRecord)
        .where(
            ConsentRecord.user_id == user_id,
            ConsentRecord.purpose == purpose,
            ConsentRecord.withdrawn_at.is_(None),
        )
        .order_by(ConsentRecord.granted_at.desc())
        .limit(1)
    )


async def grant(db: AsyncSession, actor: Actor, purpose: ConsentPurpose) -> ConsentRecord:
    notice = await current_notice(db, actor.institution_id, purpose)
    existing = await active_consent(db, actor.id, purpose)
    if existing and existing.notice_id == notice.id:
        return existing
    if existing:  # superseded by a newer notice version
        existing.withdrawn_at = datetime.now(UTC)
    consent = ConsentRecord(
        user_id=actor.id,
        notice_id=notice.id,
        purpose=purpose,
        ip_address=actor.ip_address,
        user_agent=actor.user_agent,
    )
    db.add(consent)
    await db.flush()
    await record(
        db, actor, "consent.granted", "consent_record", consent.id, details={"purpose": purpose.value}
    )
    return consent


async def withdraw(db: AsyncSession, actor: Actor, purpose: ConsentPurpose) -> None:
    consent = await active_consent(db, actor.id, purpose)
    if consent is None:
        raise NotFoundError("No active consent for this purpose.")
    consent.withdrawn_at = datetime.now(UTC)
    await record(
        db, actor, "consent.withdrawn", "consent_record", consent.id, details={"purpose": purpose.value}
    )


async def list_consents(db: AsyncSession, actor: Actor) -> list[ConsentRecord]:
    rows = await db.scalars(
        select(ConsentRecord)
        .where(ConsentRecord.user_id == actor.id)
        .order_by(ConsentRecord.granted_at.desc())
    )
    return list(rows)


async def export_my_data(db: AsyncSession, actor: Actor) -> dict[str, Any]:
    """Right to access (DPDP Act, 2023 s.11): everything Pathwise holds about the signed-in user."""
    user = await db.get(User, actor.id)
    assert user is not None
    profile = await db.get(StudentProfile, actor.id)
    attempts = list(await db.scalars(select(Attempt).where(Attempt.student_id == actor.id)))
    attempt_ids = [a.id for a in attempts]
    responses = (
        list(await db.scalars(select(Response).where(Response.attempt_id.in_(attempt_ids))))
        if attempt_ids
        else []
    )
    insights = list(await db.scalars(select(StudentInsight).where(StudentInsight.student_id == actor.id)))
    consents = await list_consents(db, actor)
    await record(db, actor, "privacy.data_exported", "user", actor.id)

    def iso(value: datetime | None) -> str | None:
        return value.isoformat() if value else None

    return {
        "generated_at": datetime.now(UTC).isoformat(),
        "user": {
            "id": str(user.id),
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role.value,
        },
        "student_profile": (
            {
                "roll_number": profile.roll_number,
                "admission_year": profile.admission_year,
                "current_semester": profile.current_semester,
                "section": profile.section,
            }
            if profile
            else None
        ),
        "consents": [
            {"purpose": c.purpose.value, "granted_at": iso(c.granted_at), "withdrawn_at": iso(c.withdrawn_at)}
            for c in consents
        ],
        "attempts": [
            {
                "id": str(a.id),
                "assessment_id": str(a.assessment_id),
                "status": a.status.value,
                "started_at": iso(a.started_at),
                "submitted_at": iso(a.submitted_at),
                "marks_obtained": a.marks_obtained,
                "max_marks": a.max_marks,
            }
            for a in attempts
        ],
        "responses": [
            {
                "attempt_id": str(r.attempt_id),
                "item_id": str(r.item_id),
                "is_correct": r.is_correct,
                "time_spent_ms": r.time_spent_ms,
                "visit_count": r.visit_count,
                "change_count": r.change_count,
                "confidence": r.confidence.value if r.confidence else None,
            }
            for r in responses
        ],
        "insights": [
            {
                "assessment_id": str(i.assessment_id),
                "pattern": i.pattern.value,
                "summary": i.summary_for_student,
            }
            for i in insights
        ],
    }


async def list_notices(db: AsyncSession, actor: Actor) -> list[PrivacyNotice]:
    rows = await db.scalars(
        select(PrivacyNotice)
        .where(PrivacyNotice.institution_id == actor.institution_id)
        .order_by(PrivacyNotice.purpose, PrivacyNotice.effective_from.desc())
    )
    return list(rows)


async def publish_notice(
    db: AsyncSession, actor: Actor, purpose: ConsentPurpose, *, version: str, body: str, language: str
) -> PrivacyNotice:
    exists = await db.scalar(
        select(PrivacyNotice.id).where(
            PrivacyNotice.institution_id == actor.institution_id,
            PrivacyNotice.purpose == purpose,
            PrivacyNotice.version == version,
        )
    )
    if exists:
        raise ConflictError(f"Version {version} already exists for this purpose.")
    notice = PrivacyNotice(
        institution_id=actor.institution_id,
        purpose=purpose,
        version=version,
        body=body,
        language=language,
        effective_from=datetime.now(UTC),
    )
    db.add(notice)
    await db.flush()
    await record(
        db,
        actor,
        "privacy_notice.published",
        "privacy_notice",
        notice.id,
        details={"purpose": purpose.value, "version": version},
    )
    return notice
