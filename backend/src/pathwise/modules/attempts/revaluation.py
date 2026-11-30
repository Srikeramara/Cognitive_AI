"""Revaluation: after results are out, a student may ask for an answer to be looked at again.

Indian universities run "revaluation" or "re-totalling" after every exam; doing it inside Pathwise keeps it
quick and fair: one request per answer, a reason in the student's words, the faculty re-marks with the same
rubric and replies, and the student sees the outcome. Marks can go up, stay, or (as in most university
rules) go down. Only answers a person marked can be re-marked: written answers in online tests, and any
question of a paper test (the faculty re-checks the physical script). Auto-marked objective questions
are out of scope (an answer-key challenge is a different process).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentDelivery,
    AssessmentItem,
    AssessmentStatus,
)
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attempts.grading import mark_with_rubric
from pathwise.modules.attempts.marking import recompute_totals
from pathwise.modules.attempts.models import Attempt, Response, RevaluationRequest, RevaluationStatus
from pathwise.modules.attempts.schemas import (
    RevaluationBrief,
    RevaluationIn,
    RevaluationOut,
    RevaluationResolveIn,
)
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import Institution, StudentProfile, User
from pathwise.modules.question_bank.models import WRITTEN_TYPES, Question


def window_end(assessment: Assessment, institution: Institution) -> datetime | None:
    """Last moment to ask, or None when revaluation is off or results aren't out."""
    if (
        assessment.status != AssessmentStatus.RESULTS_RELEASED
        or assessment.results_released_at is None
        or institution.revaluation_days <= 0
    ):
        return None
    return assessment.results_released_at + timedelta(days=institution.revaluation_days)


def eligible(assessment: Assessment, q: Question, r: Response | None) -> bool:
    """A person marked it: any question of a paper test, or an answered written question online."""
    if r is None:
        return False
    if assessment.delivery == AssessmentDelivery.PAPER:
        return True
    return q.question_type in WRITTEN_TYPES and bool((r.text_value or "").strip())


def brief(req: RevaluationRequest) -> RevaluationBrief:
    return RevaluationBrief(
        id=req.id,
        status=req.status,
        reason=req.reason,
        marks_before=req.marks_before,
        marks_after=req.marks_after,
        reply=req.reply,
        created_at=req.created_at,
        resolved_at=req.resolved_at,
    )


async def requests_for_attempt(
    db: AsyncSession, attempt_id: uuid.UUID
) -> dict[uuid.UUID, RevaluationRequest]:
    """Requests by item id."""
    rows = await db.execute(
        select(Response.item_id, RevaluationRequest)
        .join(RevaluationRequest, RevaluationRequest.response_id == Response.id)
        .where(Response.attempt_id == attempt_id)
    )
    return {item_id: req for item_id, req in rows.all()}


async def request(
    db: AsyncSession, actor: Actor, attempt_id: uuid.UUID, item_id: uuid.UUID, data: RevaluationIn
) -> RevaluationBrief:
    attempt = await db.get(Attempt, attempt_id)
    if attempt is None or attempt.student_id != actor.id:
        raise NotFoundError("Attempt not found.")
    assessment = await db.get(Assessment, attempt.assessment_id)
    institution = await db.get(Institution, actor.institution_id)
    item = await db.get(AssessmentItem, item_id)
    assert assessment is not None and institution is not None
    if item is None or item.assessment_id != assessment.id:
        raise NotFoundError("Question not found.")
    end = window_end(assessment, institution)
    if end is None or datetime.now(UTC) > end:
        raise BusinessRuleError("Revaluation requests aren't open for this test.")
    q = await db.get(Question, item.question_id)
    response = await db.scalar(
        select(Response).where(Response.attempt_id == attempt.id, Response.item_id == item.id)
    )
    assert q is not None
    if not eligible(assessment, q, response):
        raise BusinessRuleError(
            "Only answers marked by your faculty can be re-marked: written answers, or any question of a paper test."
        )
    assert response is not None
    if await db.scalar(select(RevaluationRequest.id).where(RevaluationRequest.response_id == response.id)):
        raise BusinessRuleError("You have already asked for this answer to be re-marked.")
    req = RevaluationRequest(
        response_id=response.id,
        assessment_id=assessment.id,
        student_id=actor.id,
        reason=data.reason.strip(),
        marks_before=response.marks_awarded,
    )
    db.add(req)
    await db.flush()
    await record(
        db,
        actor,
        "revaluation.requested",
        "response",
        response.id,
        details={"assessment_id": str(assessment.id)},
    )
    return brief(req)


async def list_for_assessment(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID
) -> list[RevaluationOut]:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    items = list(
        await db.scalars(
            select(AssessmentItem)
            .where(AssessmentItem.assessment_id == assessment_id)
            .order_by(AssessmentItem.position)
        )
    )
    labels = item_labels((i.id, i.choice_group) for i in items)
    rows = (
        await db.execute(
            select(RevaluationRequest, Response, AssessmentItem, Question, User, StudentProfile.roll_number)
            .join(Response, Response.id == RevaluationRequest.response_id)
            .join(AssessmentItem, AssessmentItem.id == Response.item_id)
            .join(Question, Question.id == AssessmentItem.question_id)
            .join(User, User.id == RevaluationRequest.student_id)
            .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
            .where(RevaluationRequest.assessment_id == assessment_id)
            .order_by(RevaluationRequest.status, RevaluationRequest.created_at)
        )
    ).all()
    return [
        RevaluationOut(
            **brief(req).model_dump(),
            student_id=user.id,
            full_name=user.full_name,
            roll_number=roll,
            response_id=r.id,
            item_id=item.id,
            label=labels[item.id],
            question_type=q.question_type,
            stem=q.stem,
            marks=item.marks,
            delivery=assessment.delivery,
            text_value=r.text_value,
            rubric=q.rubric or [] if assessment.delivery == AssessmentDelivery.ONLINE else [],
            rubric_selection=list(r.rubric_selection or []),
            adjustment=r.marking_adjustment,
            current_marks=r.marks_awarded,
        )
        for req, r, item, q, user, roll in rows
    ]


async def resolve(
    db: AsyncSession, actor: Actor, request_id: uuid.UUID, data: RevaluationResolveIn
) -> RevaluationBrief:
    req = await db.get(RevaluationRequest, request_id)
    if req is None:
        raise NotFoundError("Revaluation request not found.")
    assessment = await db.get(Assessment, req.assessment_id)
    assert assessment is not None
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    if req.status == RevaluationStatus.RESOLVED:
        raise BusinessRuleError("This request has already been answered.")
    response = await db.get(Response, req.response_id)
    assert response is not None
    item = await db.get(AssessmentItem, response.item_id)
    q = await db.get(Question, item.question_id) if item else None
    assert item is not None and q is not None
    online_rubric = assessment.delivery == AssessmentDelivery.ONLINE and bool(q.rubric)
    if online_rubric:
        try:
            result = mark_with_rubric(
                q.rubric, data.rubric_item_ids, marks=item.marks, adjustment=data.adjustment
            )
        except ValueError as exc:
            raise BusinessRuleError(str(exc)) from exc
        awarded = result.marks_awarded
        response.rubric_selection = list(data.rubric_item_ids)
        response.marking_adjustment = data.adjustment
    else:
        if data.marks is None:
            raise BusinessRuleError("Enter the marks after re-checking the answer.")
        if data.marks > item.marks:
            raise BusinessRuleError(f"Q{item.position} carries {item.marks:g} marks at most.")
        awarded = round(data.marks, 2)
    response.marks_awarded = awarded
    response.score = awarded / item.marks if item.marks else 0.0
    response.is_correct = awarded >= item.marks / 2
    response.marked_by = actor.id
    response.marked_at = datetime.now(UTC)
    attempt = await db.get(Attempt, response.attempt_id)
    assert attempt is not None
    await recompute_totals(db, attempt)
    req.status = RevaluationStatus.RESOLVED
    req.marks_after = awarded
    req.reply = data.reply.strip()
    req.resolved_by = actor.id
    req.resolved_at = datetime.now(UTC)
    await db.flush()
    await record(
        db,
        actor,
        "revaluation.resolved",
        "response",
        response.id,
        details={"before": req.marks_before, "after": awarded, "assessment_id": str(assessment.id)},
    )
    return brief(req)


async def pending_counts(db: AsyncSession, assessment_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not assessment_ids:
        return {}
    rows = await db.execute(
        select(RevaluationRequest.assessment_id, func.count())
        .where(
            RevaluationRequest.assessment_id.in_(assessment_ids),
            RevaluationRequest.status == RevaluationStatus.PENDING,
        )
        .group_by(RevaluationRequest.assessment_id)
    )
    return {aid: int(n) for aid, n in rows.all()}
