"""Paper tests: faculty enter question-wise marks for an exam written on paper.

Most internal assessments and university exams in Indian colleges are written on paper. NBA asks for
course-outcome attainment computed from *question-wise* marks, and that is also exactly what the
analysis engine needs. Marks entered here become ordinary attempts and responses, so the same reports
(topic mastery, prerequisite gaps, CO attainment, class teaching plan) work for paper exams too. There is
no timing data, so timing-based findings simply don't appear.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import Enrolment, EnrolmentStatus
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentDelivery,
    AssessmentItem,
    AssessmentStatus,
)
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attempts.grading import choice_totals
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Response
from pathwise.modules.attempts.schemas import MarksSheet, MarksSheetIn, MarksSheetItem, MarksSheetRow
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import StudentProfile, User
from pathwise.modules.question_bank.models import Question

EDITABLE = (AssessmentStatus.PUBLISHED, AssessmentStatus.CLOSED)


async def _load(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    if assessment.delivery != AssessmentDelivery.PAPER:
        raise BusinessRuleError("Marks are entered by hand only for tests written on paper.")
    return assessment


async def _items(db: AsyncSession, assessment_id: uuid.UUID) -> list[tuple[AssessmentItem, Question]]:
    rows = await db.execute(
        select(AssessmentItem, Question)
        .join(Question, Question.id == AssessmentItem.question_id)
        .where(AssessmentItem.assessment_id == assessment_id)
        .order_by(AssessmentItem.position)
    )
    return [(i, q) for i, q in rows.all()]


async def sheet(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> MarksSheet:
    assessment = await _load(db, actor, assessment_id)
    items = await _items(db, assessment_id)
    students = (
        await db.execute(
            select(User.id, User.full_name, StudentProfile.roll_number)
            .join(Enrolment, Enrolment.student_id == User.id)
            .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
            .where(
                Enrolment.offering_id == assessment.offering_id, Enrolment.status == EnrolmentStatus.ACTIVE
            )
            .order_by(StudentProfile.roll_number, User.full_name)
        )
    ).all()
    attempts = {
        a.student_id: a
        for a in await db.scalars(select(Attempt).where(Attempt.assessment_id == assessment_id))
    }
    responses: dict[uuid.UUID, dict[uuid.UUID, float | None]] = {}
    if attempts:
        for r in await db.scalars(
            select(Response).where(Response.attempt_id.in_([a.id for a in attempts.values()]))
        ):
            responses.setdefault(r.attempt_id, {})[r.item_id] = r.marks_awarded
    rows = []
    for student_id, name, roll in students:
        attempt = attempts.get(student_id)
        marks = responses.get(attempt.id, {}) if attempt else {}
        rows.append(
            MarksSheetRow(
                student_id=student_id,
                full_name=name,
                roll_number=roll,
                entered=attempt is not None,
                absent=False,
                marks={str(i.id): marks.get(i.id) for i, _ in items},
                total=attempt.marks_obtained if attempt else None,
            )
        )
    _, max_total = choice_totals([(i.marks, None, i.choice_group) for i, _ in items])
    labels = item_labels((i.id, i.choice_group) for i, _ in items)
    return MarksSheet(
        assessment_id=assessment.id,
        status=assessment.status,
        editable=assessment.status in EDITABLE,
        max_total=max_total,
        items=[
            MarksSheetItem(
                item_id=i.id,
                number=i.position,
                label=labels[i.id],
                marks=i.marks,
                choice_group=i.choice_group,
                question_type=q.question_type,
                stem_preview=q.stem[:120],
            )
            for i, q in items
        ],
        rows=rows,
    )


async def save(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, data: MarksSheetIn) -> MarksSheet:
    assessment = await _load(db, actor, assessment_id)
    if assessment.status not in EDITABLE:
        raise BusinessRuleError(
            "Publish the paper test first (that freezes its questions), then enter marks. "
            "Marks can't change once results are released."
        )
    pairs = await _items(db, assessment_id)
    items = {i.id: i for i, _ in pairs}
    labels = item_labels((i.id, i.choice_group) for i, _ in pairs)
    enrolled = set(
        await db.scalars(
            select(Enrolment.student_id).where(
                Enrolment.offering_id == assessment.offering_id, Enrolment.status == EnrolmentStatus.ACTIVE
            )
        )
    )
    problems: list[str] = []
    for row in data.rows:
        if row.student_id not in enrolled:
            problems.append(f"{row.student_id}: not enrolled in this class")
        for key, value in row.marks.items():
            item = items.get(uuid.UUID(key)) if _is_uuid(key) else None
            if item is None:
                problems.append(f"{key}: not a question on this paper")
            elif value is not None and not 0 <= value <= item.marks:
                problems.append(f"Q{labels[item.id]}: {value} is outside 0 to {item.marks:g}")
    if problems:
        raise BusinessRuleError("Some marks can't be saved.", extra={"problems": problems[:50]})

    when = assessment.opens_at or datetime.now(UTC)
    existing = {
        a.student_id: a
        for a in await db.scalars(select(Attempt).where(Attempt.assessment_id == assessment_id))
    }
    order = [i.id for i in sorted(items.values(), key=lambda i: i.position)]
    saved = absent = 0
    for row in data.rows:
        attempt = existing.get(row.student_id)
        if row.absent:
            if attempt is not None:
                await db.delete(attempt)  # an absent student has no attempt (and isn't analysed)
            absent += 1
            continue
        if attempt is None:
            attempt = Attempt(
                assessment_id=assessment_id,
                student_id=row.student_id,
                interaction_capture_enabled=False,
                attempt_number=1,
                started_at=when,
                deadline_at=when,
                submitted_at=when,
                status=AttemptStatus.SUBMITTED,
                item_order=order,
                option_order={},
            )
            db.add(attempt)
            await db.flush()
        else:
            await db.execute(delete(Response).where(Response.attempt_id == attempt.id))
        for iid in order:
            value = row.marks.get(str(iid))
            item = items[iid]
            db.add(
                Response(
                    attempt_id=attempt.id,
                    item_id=iid,
                    selected_option_ids=[],
                    # Left empty on the sheet = not attempted (0 marks, and "left blank" in the analysis).
                    is_correct=False if value is None else value >= item.marks / 2,
                    marks_awarded=None if value is None else value,
                    score=None if value is None else value / item.marks,
                    marked_by=actor.id if value is not None else None,
                    marked_at=datetime.now(UTC) if value is not None else None,
                )
            )
        attempt.marks_obtained, attempt.max_marks = choice_totals(
            [(items[iid].marks, row.marks.get(str(iid)), items[iid].choice_group) for iid in order]
        )
        attempt.pending_manual_evaluation = 0
        saved += 1
    await db.flush()
    await record(
        db,
        actor,
        "assessment.paper_marks_saved",
        "assessment",
        assessment.id,
        details={"saved": saved, "absent": absent},
    )
    result = await sheet(db, actor, assessment_id)
    marked_absent = {r.student_id for r in data.rows if r.absent}
    for line in result.rows:
        line.absent = line.student_id in marked_absent
    return result


def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True
