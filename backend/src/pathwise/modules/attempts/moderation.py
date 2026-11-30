"""Moderation: a colleague second-marks a sample of written answers, blind, to check the marking is fair.

This mirrors evaluation-centre practice (a chief examiner or a colleague re-marks a sample of every
examiner's scripts). The teacher assigns a moderator (any other faculty member of the institute; admins
may always moderate). For each written question a fixed sample is drawn: 10 % of the marked scripts, at
least 3 and at most 10, the same every time it is looked at. The moderator sees the answers and the rubric
but not the first marks. Pathwise then reports agreement; where the two marks differ by more than the
tolerance (15% of the marks, the usual third-valuation rule), the teacher decides which mark stands, and that decision is audited.
"""

from __future__ import annotations

import hashlib
import math
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError, PermissionDeniedError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import Course, CourseOffering
from pathwise.modules.assessments.models import Assessment, AssessmentItem
from pathwise.modules.attempts.grading import mark_with_rubric
from pathwise.modules.attempts.marking import _anonymous_order, _script_number, paper_labels, recompute_totals
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Response, SecondMark
from pathwise.modules.attempts.schemas import (
    Colleague,
    MarkingItem,
    ModerationAssignment,
    ModerationDecisionIn,
    ModerationDisagreement,
    ModerationItem,
    ModerationOverview,
    ModerationScript,
    ModerationScripts,
    ModeratorIn,
    SecondMarkIn,
)
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import User, UserRole
from pathwise.modules.question_bank.models import WRITTEN_TYPES, Question

SUBMITTED = (AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED)
TOLERANCE = (
    "Agree: within 10% of the question's marks (at least half a mark). Disagree: 15% or more apart (at least "
    "1 mark), the gap at which many universities send a script for a third valuation."
)


def agrees(first: float, second: float, marks: float) -> bool:
    return abs(first - second) <= max(0.5, 0.1 * marks)


def disagrees(first: float, second: float, marks: float) -> bool:
    return abs(first - second) >= max(1.0, 0.15 * marks)


def sample_size(marked: int) -> int:
    return min(marked, 10, max(3, math.ceil(0.1 * marked)))


def _sample(assessment_id: uuid.UUID, responses: list[Response], kept: set[uuid.UUID]) -> list[Response]:
    """A stable sample: scripts already second-marked stay in it even if more scripts are marked later."""
    ordered = sorted(responses, key=lambda r: hashlib.sha256(f"{assessment_id}:{r.id}".encode()).hexdigest())
    chosen = [r for r in ordered if r.id in kept]
    for r in ordered:
        if len(chosen) >= sample_size(len(responses)):
            break
        if r.id not in kept:
            chosen.append(r)
    return chosen


async def _sample_for(db: AsyncSession, assessment_id: uuid.UUID, item_id: uuid.UUID) -> list[Response]:
    marked = await _marked(db, assessment_id, item_id)
    kept = set(
        await db.scalars(
            select(SecondMark.response_id).where(SecondMark.response_id.in_([r.id for r in marked]))
        )
    )
    return _sample(assessment_id, marked, kept)


async def _assessment(db: AsyncSession, assessment_id: uuid.UUID) -> Assessment:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    return assessment


async def _is_teacher(db: AsyncSession, actor: Actor, assessment: Assessment) -> bool:
    offering = await db.get(CourseOffering, assessment.offering_id)
    return offering is not None and (actor.is_admin or offering.faculty_id == actor.id)


def _can_second_mark(actor: Actor, assessment: Assessment) -> bool:
    return assessment.moderator_id == actor.id or (actor.is_admin and assessment.moderator_id is None)


async def _ensure_can_view(db: AsyncSession, actor: Actor, assessment: Assessment) -> None:
    if assessment.moderator_id == actor.id:
        return
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)


async def _written_items(db: AsyncSession, assessment_id: uuid.UUID) -> list[tuple[AssessmentItem, Question]]:
    rows = await db.execute(
        select(AssessmentItem, Question)
        .join(Question, Question.id == AssessmentItem.question_id)
        .where(AssessmentItem.assessment_id == assessment_id, Question.question_type.in_(WRITTEN_TYPES))
        .order_by(AssessmentItem.position)
    )
    return [(i, q) for i, q in rows.all()]


async def _marked(db: AsyncSession, assessment_id: uuid.UUID, item_id: uuid.UUID) -> list[Response]:
    """Answers a person marked (auto-matched short answers aren't anyone's judgement to moderate)."""
    return list(
        await db.scalars(
            select(Response)
            .join(Attempt, Attempt.id == Response.attempt_id)
            .where(
                Attempt.assessment_id == assessment_id,
                Attempt.status.in_(SUBMITTED),
                Response.item_id == item_id,
                Response.marked_at.is_not(None),
                Response.marks_awarded.is_not(None),
                Response.text_value.is_not(None),
            )
        )
    )


async def colleagues(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> list[Colleague]:
    assessment = await _assessment(db, assessment_id)
    offering = await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    users = await db.scalars(
        select(User)
        .where(
            User.institution_id == actor.institution_id,
            User.role == UserRole.FACULTY,
            User.is_active.is_(True),
            User.id != offering.faculty_id,
        )
        .order_by(User.full_name)
    )
    return [Colleague(id=u.id, full_name=u.full_name) for u in users]


async def set_moderator(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, data: ModeratorIn
) -> Colleague | None:
    assessment = await _assessment(db, assessment_id)
    offering = await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    moderator = None
    if data.moderator_id is not None:
        moderator = await db.get(User, data.moderator_id)
        if (
            moderator is None
            or moderator.institution_id != actor.institution_id
            or moderator.role != UserRole.FACULTY
            or not moderator.is_active
        ):
            raise BusinessRuleError("Choose an active faculty member of your institute.")
        if moderator.id == offering.faculty_id:
            raise BusinessRuleError(
                "The moderator must be someone other than the teacher who marked the scripts."
            )
    assessment.moderator_id = moderator.id if moderator else None
    await db.flush()
    await record(
        db,
        actor,
        "assessment.moderator_set",
        "assessment",
        assessment.id,
        details={"moderator_id": str(moderator.id) if moderator else None},
    )
    return Colleague(id=moderator.id, full_name=moderator.full_name) if moderator else None


async def overview(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> ModerationOverview:
    assessment = await _assessment(db, assessment_id)
    await _ensure_can_view(db, actor, assessment)
    moderator = await db.get(User, assessment.moderator_id) if assessment.moderator_id else None
    attempt_ids = list(
        await db.scalars(
            select(Attempt.id).where(Attempt.assessment_id == assessment_id, Attempt.status.in_(SUBMITTED))
        )
    )
    order = _anonymous_order(attempt_ids, assessment.id)
    labels = await paper_labels(db, assessment_id)
    items = []
    for item, _ in await _written_items(db, assessment_id):
        sample = await _sample_for(db, assessment.id, item.id)
        seconds = {
            s.response_id: s
            for s in await db.scalars(
                select(SecondMark).where(SecondMark.response_id.in_([r.id for r in sample]))
            )
        }
        diffs, agreeing, disagreements = [], 0, []
        for r in sample:
            s = seconds.get(r.id)
            if s is None:
                continue
            first = s.first_marks if s.first_marks is not None else (r.marks_awarded or 0.0)
            diffs.append(abs(first - s.marks_awarded))
            agreeing += agrees(first, s.marks_awarded, item.marks)
            if disagrees(first, s.marks_awarded, item.marks):
                disagreements.append(
                    ModerationDisagreement(
                        response_id=r.id,
                        script=_script_number(r.attempt_id, order),
                        first=first,
                        second=s.marks_awarded,
                        decision=s.decision,
                    )
                )
        items.append(
            ModerationItem(
                item_id=item.id,
                label=labels[item.id],
                marks=item.marks,
                sample_size=len(sample),
                second_marked=len(diffs),
                mean_abs_diff=round(sum(diffs) / len(diffs), 2) if diffs else None,
                agreement_pct=round(100 * agreeing / len(diffs), 1) if diffs else None,
                disagreements=disagreements,
            )
        )
    return ModerationOverview(
        assessment_id=assessment.id,
        moderator=Colleague(id=moderator.id, full_name=moderator.full_name) if moderator else None,
        can_second_mark=_can_second_mark(actor, assessment),
        can_decide=await _is_teacher(db, actor, assessment),
        tolerance=TOLERANCE,
        items=items,
    )


async def scripts(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, item_id: uuid.UUID
) -> ModerationScripts:
    assessment = await _assessment(db, assessment_id)
    if not _can_second_mark(actor, assessment):
        raise PermissionDeniedError("Only the moderator of this assessment second-marks its sample.")
    pair = next(((i, q) for i, q in await _written_items(db, assessment_id) if i.id == item_id), None)
    if pair is None:
        raise NotFoundError("Written question not found.")
    item, q = pair
    sample = await _sample_for(db, assessment.id, item.id)
    seconds = {
        s.response_id: s
        for s in await db.scalars(
            select(SecondMark).where(SecondMark.response_id.in_([r.id for r in sample]))
        )
    }
    attempt_ids = list(
        await db.scalars(
            select(Attempt.id).where(Attempt.assessment_id == assessment_id, Attempt.status.in_(SUBMITTED))
        )
    )
    order = _anonymous_order(attempt_ids, assessment.id)
    labels = await paper_labels(db, assessment_id)
    out = [
        ModerationScript(
            response_id=r.id,
            script=_script_number(r.attempt_id, order),
            text_value=r.text_value or "",
            second_marked=r.id in seconds,
            marks_awarded=seconds[r.id].marks_awarded if r.id in seconds else None,
            rubric_selection=list(seconds[r.id].rubric_selection) if r.id in seconds else [],
            adjustment=seconds[r.id].adjustment if r.id in seconds else 0.0,
        )
        for r in sample
    ]
    return ModerationScripts(
        item=MarkingItem(
            item_id=item.id,
            number=item.position,
            label=labels[item.id],
            question_type=q.question_type,
            stem=q.stem,
            marks=item.marks,
            rubric=q.rubric or [],
            word_limit=q.word_limit,
            answers=len(sample),
            marked=sum(s.second_marked for s in out),
            remaining=sum(not s.second_marked for s in out),
        ),
        scripts=sorted(out, key=lambda s: s.script),
    )


async def second_mark(
    db: AsyncSession, actor: Actor, response_id: uuid.UUID, data: SecondMarkIn
) -> ModerationScript:
    response = await db.get(Response, response_id)
    if response is None:
        raise NotFoundError("Answer not found.")
    attempt = await db.get(Attempt, response.attempt_id)
    assert attempt is not None
    assessment = await _assessment(db, attempt.assessment_id)
    if not _can_second_mark(actor, assessment):
        raise PermissionDeniedError("Only the moderator of this assessment second-marks its sample.")
    if response.marked_by == actor.id:
        raise BusinessRuleError("You marked this answer first; a second mark must come from someone else.")
    item = await db.get(AssessmentItem, response.item_id)
    q = await db.get(Question, item.question_id) if item else None
    assert item is not None and q is not None
    if response.id not in {r.id for r in await _sample_for(db, assessment.id, item.id)}:
        raise BusinessRuleError("This answer isn't in the moderation sample.")
    if q.rubric:
        try:
            awarded = mark_with_rubric(
                q.rubric, data.rubric_item_ids, marks=item.marks, adjustment=data.adjustment
            ).marks_awarded
        except ValueError as exc:
            raise BusinessRuleError(str(exc)) from exc
    else:
        if data.marks is None:
            raise BusinessRuleError("This question has no rubric: enter the marks.")
        awarded = round(min(item.marks, data.marks), 2)
    existing = await db.scalar(select(SecondMark).where(SecondMark.response_id == response.id))
    if existing is not None and existing.decision is not None:
        raise BusinessRuleError("The teacher has already settled this script.")
    mark = existing or SecondMark(response_id=response.id, first_marks=response.marks_awarded)
    mark.marker_id = actor.id
    mark.marks_awarded = awarded
    mark.rubric_selection = list(data.rubric_item_ids) if q.rubric else []
    mark.adjustment = data.adjustment if q.rubric else 0.0
    db.add(mark)
    await db.flush()
    await record(db, actor, "response.second_marked", "response", response.id, details={"marks": awarded})
    attempt_ids = list(
        await db.scalars(
            select(Attempt.id).where(Attempt.assessment_id == assessment.id, Attempt.status.in_(SUBMITTED))
        )
    )
    return ModerationScript(
        response_id=response.id,
        script=_script_number(attempt.id, _anonymous_order(attempt_ids, assessment.id)),
        text_value=response.text_value or "",
        second_marked=True,
        marks_awarded=awarded,
        rubric_selection=list(mark.rubric_selection),
        adjustment=mark.adjustment,
    )


async def decide(db: AsyncSession, actor: Actor, response_id: uuid.UUID, data: ModerationDecisionIn) -> None:
    response = await db.get(Response, response_id)
    mark = await db.scalar(select(SecondMark).where(SecondMark.response_id == response_id))
    if response is None or mark is None:
        raise NotFoundError("No second mark for this answer.")
    attempt = await db.get(Attempt, response.attempt_id)
    assert attempt is not None
    assessment = await _assessment(db, attempt.assessment_id)
    if assessment.moderator_id == actor.id and not actor.is_admin:
        raise PermissionDeniedError(
            "The teacher decides which mark stands; the moderator gives the second mark."
        )
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    item = await db.get(AssessmentItem, response.item_id)
    assert item is not None
    if data.use == "second":
        response.marks_awarded = mark.marks_awarded
        response.score = mark.marks_awarded / item.marks if item.marks else 0.0
        response.is_correct = mark.marks_awarded >= item.marks / 2
        response.rubric_selection = list(mark.rubric_selection)
        response.marking_adjustment = mark.adjustment
        response.marked_at = datetime.now(UTC)
        await recompute_totals(db, attempt)
    mark.decision = "used_second" if data.use == "second" else "kept_first"
    mark.decided_by = actor.id
    mark.decided_at = datetime.now(UTC)
    await db.flush()
    await record(
        db,
        actor,
        "response.moderation_decided",
        "response",
        response.id,
        details={"use": data.use, "first": mark.first_marks, "second": mark.marks_awarded},
    )


async def assignments(db: AsyncSession, actor: Actor) -> list[ModerationAssignment]:
    """Assessments this faculty member moderates for colleagues."""
    rows = (
        await db.execute(
            select(Assessment, Course.code, User.full_name)
            .join(CourseOffering, CourseOffering.id == Assessment.offering_id)
            .join(Course, Course.id == CourseOffering.course_id)
            .join(User, User.id == CourseOffering.faculty_id)
            .where(Assessment.moderator_id == actor.id)
        )
    ).all()
    out = []
    for assessment, code, teacher in rows:
        total = done = 0
        for item, _ in await _written_items(db, assessment.id):
            sample = await _sample_for(db, assessment.id, item.id)
            total += len(sample)
            done += len(
                list(
                    await db.scalars(
                        select(SecondMark.id).where(SecondMark.response_id.in_([r.id for r in sample]))
                    )
                )
            )
        out.append(
            ModerationAssignment(
                assessment_id=assessment.id,
                title=assessment.title,
                short_code=assessment.short_code,
                course_code=code,
                teacher=teacher,
                sample_total=total,
                second_marked=done,
            )
        )
    return out
