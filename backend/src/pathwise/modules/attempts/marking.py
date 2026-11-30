"""Faculty marking of written answers (short and long), question by question, against a rubric.

How university evaluation works, and why the workflow looks like this:

* **Question by question, not script by script.** Marking every student's answer to Q11 before moving to
  Q12 keeps the standard the same for everyone (the approach used by evaluation centres and tools such
  as Gradescope).
* **Anonymous scripts.** The marker sees "Script 17", never a name or roll number, to avoid bias.
* **A rubric fixed before marking.** Criteria earn points; common errors are ticked (and may deduct). The
  ticked errors are what the analysis engine later uses to find recurring mistakes, the way distractor
  rationales work for MCQs.
* **Marks scale to the paper.** Rubric points are relative, so the same question can carry 2 marks in
  Part A of one paper and 13 in Part B of another.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.assessments.models import Assessment, AssessmentItem
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attempts.grading import choice_totals, mark_with_rubric
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Response
from pathwise.modules.attempts.schemas import MarkIn, MarkingItem, MarkingOverview, MarkingScript, ScriptsOut
from pathwise.modules.audit.service import record
from pathwise.modules.question_bank.models import WRITTEN_TYPES, Question

SUBMITTED = (AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED)


async def paper_labels(db: AsyncSession, assessment_id: uuid.UUID) -> dict[uuid.UUID, str]:
    """Labels for every question of the paper ("5(a)" for internal choice), by item id."""
    rows = await db.execute(
        select(AssessmentItem.id, AssessmentItem.choice_group)
        .where(AssessmentItem.assessment_id == assessment_id)
        .order_by(AssessmentItem.position)
    )
    return item_labels((item_id, group) for item_id, group in rows.all())


def _script_number(attempt_id: uuid.UUID, ordered: list[uuid.UUID]) -> int:
    return ordered.index(attempt_id) + 1


def _anonymous_order(attempt_ids: list[uuid.UUID], salt: uuid.UUID) -> list[uuid.UUID]:
    """A stable order that reveals nothing (not submission time, not roll number)."""
    return sorted(attempt_ids, key=lambda a: hashlib.sha256(f"{salt}:{a}".encode()).hexdigest())


async def _assessment_for_staff(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    return assessment


async def overview(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> MarkingOverview:
    assessment = await _assessment_for_staff(db, actor, assessment_id)
    rows = (
        await db.execute(
            select(AssessmentItem, Question)
            .join(Question, Question.id == AssessmentItem.question_id)
            .where(AssessmentItem.assessment_id == assessment_id, Question.question_type.in_(WRITTEN_TYPES))
            .order_by(AssessmentItem.position)
        )
    ).all()
    counts = {
        item_id: (int(answered), int(marked))
        for item_id, answered, marked in (
            await db.execute(
                select(
                    Response.item_id,
                    func.count(),
                    func.count().filter(Response.is_correct.is_not(None)),
                )
                .join(Attempt, Attempt.id == Response.attempt_id)
                .where(
                    Attempt.assessment_id == assessment_id,
                    Attempt.status.in_(SUBMITTED),
                    Response.item_id.in_([item.id for item, _ in rows] or [uuid.uuid4()]),
                    (func.coalesce(func.length(Response.text_value), 0) > 0),
                )
                .group_by(Response.item_id)
            )
        ).all()
    }
    items = []
    labels = await paper_labels(db, assessment_id)
    for item, q in rows:
        answered, marked = counts.get(item.id, (0, 0))
        items.append(
            MarkingItem(
                item_id=item.id,
                number=item.position,
                label=labels[item.id],
                question_type=q.question_type,
                stem=q.stem,
                marks=item.marks,
                rubric=q.rubric or [],
                word_limit=q.word_limit,
                answers=answered,
                marked=marked,
                remaining=answered - marked,
            )
        )
    last_marked = await db.scalar(
        select(func.max(Response.marked_at))
        .join(Attempt, Attempt.id == Response.attempt_id)
        .where(Attempt.assessment_id == assessment_id)
    )
    return MarkingOverview(
        assessment_id=assessment_id,
        items=items,
        remaining=sum(i.remaining for i in items),
        marked=sum(i.marked for i in items),
        reanalyse=bool(assessment.analysed_at and last_marked and last_marked > assessment.analysed_at),
    )


async def scripts(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, item_id: uuid.UUID) -> ScriptsOut:
    assessment = await _assessment_for_staff(db, actor, assessment_id)
    pair = (
        await db.execute(
            select(AssessmentItem, Question)
            .join(Question, Question.id == AssessmentItem.question_id)
            .where(AssessmentItem.id == item_id, AssessmentItem.assessment_id == assessment_id)
        )
    ).first()
    if pair is None or pair[1].question_type not in WRITTEN_TYPES:
        raise NotFoundError("No written question with that id in this assessment.")
    item, q = pair
    rows = (
        await db.execute(
            select(Response, Attempt.id)
            .join(Attempt, Attempt.id == Response.attempt_id)
            .where(
                Attempt.assessment_id == assessment_id,
                Attempt.status.in_(SUBMITTED),
                Response.item_id == item_id,
            )
        )
    ).all()
    order = _anonymous_order([a for _, a in rows], assessment.id)
    out = [
        MarkingScript(
            response_id=r.id,
            script=_script_number(a, order),
            text_value=r.text_value or "",
            marked=r.is_correct is not None,
            marks_awarded=r.marks_awarded,
            rubric_selection=list(r.rubric_selection or []),
            adjustment=r.marking_adjustment or 0.0,
            comment=r.marker_comment,
            auto_matched=r.is_correct is not None and r.marked_at is None,
        )
        for r, a in rows
        if (r.text_value or "").strip()
    ]
    out.sort(key=lambda s: s.script)
    return ScriptsOut(
        item=MarkingItem(
            item_id=item.id,
            number=item.position,
            label=(await paper_labels(db, assessment_id))[item.id],
            question_type=q.question_type,
            stem=q.stem,
            marks=item.marks,
            rubric=q.rubric or [],
            word_limit=q.word_limit,
            answers=len(out),
            marked=sum(s.marked for s in out),
            remaining=sum(not s.marked for s in out),
        ),
        explanation=q.explanation,
        accepted_answers=list(q.accepted_answers or []),
        scripts=out,
    )


async def mark(db: AsyncSession, actor: Actor, response_id: uuid.UUID, data: MarkIn) -> MarkingScript:
    response = await db.get(Response, response_id)
    if response is None:
        raise NotFoundError("Answer not found.")
    attempt = await db.get(Attempt, response.attempt_id)
    assert attempt is not None
    assessment = await _assessment_for_staff(db, actor, attempt.assessment_id)
    if attempt.status not in SUBMITTED:
        raise BusinessRuleError("This answer can be marked once the student has submitted.")
    item = await db.get(AssessmentItem, response.item_id)
    assert item is not None
    q = await db.get(Question, item.question_id)
    assert q is not None
    if q.question_type not in WRITTEN_TYPES:
        raise BusinessRuleError(
            "Only written answers are marked by hand; the others are marked automatically."
        )

    if q.rubric:
        try:
            result = mark_with_rubric(
                q.rubric, data.rubric_item_ids, marks=item.marks, adjustment=data.adjustment
            )
        except ValueError as exc:
            raise BusinessRuleError(str(exc)) from exc
        awarded, score, correct = result.marks_awarded, result.score, result.is_correct
    else:
        if data.marks is None:
            raise BusinessRuleError("This question has no rubric: enter the marks.")
        awarded = round(min(item.marks, max(0.0, data.marks)), 2)
        score, correct = awarded / item.marks, awarded >= item.marks / 2

    response.marks_awarded = awarded
    response.score = score
    response.is_correct = correct
    response.rubric_selection = list(data.rubric_item_ids)
    response.marking_adjustment = data.adjustment
    response.marker_comment = data.comment.strip() if data.comment and data.comment.strip() else None
    response.marked_by = actor.id
    response.marked_at = datetime.now(UTC)
    await db.flush()
    await recompute_totals(db, attempt)
    await record(
        db,
        actor,
        "response.marked",
        "response",
        response.id,
        details={"assessment_id": str(assessment.id), "marks": awarded, "rubric": list(data.rubric_item_ids)},
    )
    order = _anonymous_order(
        list(
            await db.scalars(
                select(Attempt.id).where(
                    Attempt.assessment_id == assessment.id, Attempt.status.in_(SUBMITTED)
                )
            )
        ),
        assessment.id,
    )
    return MarkingScript(
        response_id=response.id,
        script=_script_number(attempt.id, order),
        text_value=response.text_value or "",
        marked=True,
        marks_awarded=awarded,
        rubric_selection=list(response.rubric_selection),
        adjustment=response.marking_adjustment,
        comment=response.marker_comment,
        auto_matched=False,
    )


async def recompute_totals(db: AsyncSession, attempt: Attempt) -> None:
    """Total marks and how many answers still wait for marking."""
    responses = {
        r.item_id: r for r in await db.scalars(select(Response).where(Response.attempt_id == attempt.id))
    }
    items = await db.scalars(
        select(AssessmentItem).where(AssessmentItem.assessment_id == attempt.assessment_id)
    )
    attempt.marks_obtained, attempt.max_marks = choice_totals(
        [
            (
                item.marks,
                r.marks_awarded
                if (r := responses.get(item.id)) is not None and r.is_correct is not None
                else None,
                item.choice_group,
            )
            for item in items
        ]
    )
    attempt.pending_manual_evaluation = sum(
        1 for r in responses.values() if r.is_correct is None and (r.text_value or "").strip()
    )
    await db.flush()


async def pending_count(db: AsyncSession, assessment_id: uuid.UUID) -> int:
    return int(
        await db.scalar(
            select(func.coalesce(func.sum(Attempt.pending_manual_evaluation), 0)).where(
                Attempt.assessment_id == assessment_id, Attempt.status.in_(SUBMITTED)
            )
        )
        or 0
    )


async def pending_counts(db: AsyncSession, assessment_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    """Written answers still to mark, per assessment: one grouped query for a whole list."""
    if not assessment_ids:
        return {}
    rows = await db.execute(
        select(Attempt.assessment_id, func.sum(Attempt.pending_manual_evaluation))
        .where(Attempt.assessment_id.in_(assessment_ids), Attempt.status.in_(SUBMITTED))
        .group_by(Attempt.assessment_id)
    )
    return {aid: int(n or 0) for aid, n in rows.all() if n}
