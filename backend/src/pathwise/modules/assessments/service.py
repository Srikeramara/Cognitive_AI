"""Assessment authoring, blueprint validation and lifecycle (draft → published → closed → results released)."""

from __future__ import annotations

import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import CourseOffering, CourseOutcome, SyllabusUnit, Topic
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentDelivery,
    AssessmentItem,
    AssessmentStatus,
)
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.assessments.schemas import (
    AssessmentCreate,
    AssessmentDetail,
    AssessmentOut,
    AssessmentUpdate,
    BlueprintCheck,
    CoverageCell,
    ItemIn,
    ItemOut,
)
from pathwise.modules.attempts.grading import choice_totals
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import Institution
from pathwise.modules.question_bank.models import WRITTEN_TYPES, CognitiveDemand, Question, QuestionStatus


async def get_assessment(db: AsyncSession, assessment_id: uuid.UUID) -> Assessment:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    return assessment


async def get_for_staff(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    assessment = await get_assessment(db, assessment_id)
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    return assessment


async def get_for_viewer(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    """Staff of the class, or an enrolled student (students never see drafts)."""
    assessment = await get_assessment(db, assessment_id)
    await access.get_offering_for_actor(db, actor, assessment.offering_id)
    if actor.is_student and assessment.status == AssessmentStatus.DRAFT:
        raise NotFoundError("Assessment not found.")
    return assessment


def _hm(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    return f"{h} h {m} min" if h and m else f"{h} h" if h else f"{m} min"


async def _check_duration(db: AsyncSession, actor: Actor, minutes: int) -> None:
    """Faculty choose the length; the institute sets the ceiling (PwD extra time comes on top)."""
    institution = await db.get(Institution, actor.institution_id)
    assert institution is not None
    if minutes > institution.max_exam_minutes:
        raise BusinessRuleError(
            f"Tests at this institute can be up to {_hm(institution.max_exam_minutes)} long "
            f"(you set {_hm(minutes)}). An administrator can raise the limit in Settings.",
            extra={"max_exam_minutes": institution.max_exam_minutes},
        )


async def create_assessment(db: AsyncSession, actor: Actor, data: AssessmentCreate) -> Assessment:
    await access.ensure_teaches_offering(db, actor, data.offering_id)
    await _check_duration(db, actor, data.duration_minutes)
    assessment = Assessment(created_by=actor.id, **data.model_dump())
    db.add(assessment)
    await db.flush()
    await record(db, actor, "assessment.created", "assessment", assessment.id)
    return assessment


async def update_assessment(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, data: AssessmentUpdate
) -> Assessment:
    assessment = await get_for_staff(db, actor, assessment_id)
    _require_status(assessment, AssessmentStatus.DRAFT, "edited")
    if data.duration_minutes != assessment.duration_minutes:
        await _check_duration(db, actor, data.duration_minutes)
    for key, value in data.model_dump().items():
        setattr(assessment, key, value)
    await db.flush()
    await record(db, actor, "assessment.updated", "assessment", assessment.id)
    return assessment


async def list_assessments(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> list[Assessment]:
    await access.get_offering_for_actor(db, actor, offering_id)
    stmt = select(Assessment).where(Assessment.offering_id == offering_id)
    if actor.is_student:
        stmt = stmt.where(Assessment.status != AssessmentStatus.DRAFT)
    return list(await db.scalars(stmt.order_by(Assessment.opens_at.nulls_last(), Assessment.created_at)))


def _require_status(assessment: Assessment, expected: AssessmentStatus, verb: str) -> None:
    if assessment.status != expected:
        raise BusinessRuleError(
            f"Only {expected.value.replace('_', ' ')} assessments can be {verb} "
            f"(this one is {assessment.status.value.replace('_', ' ')})."
        )


async def replace_items(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, items: list[ItemIn]
) -> None:
    assessment = await get_for_staff(db, actor, assessment_id)
    _require_status(assessment, AssessmentStatus.DRAFT, "edited")
    offering = await db.get(CourseOffering, assessment.offering_id)
    assert offering is not None
    ids = [i.question_id for i in items]
    if len(ids) != len(set(ids)):
        raise BusinessRuleError("A question can appear only once in an assessment.")
    questions = {q.id: q for q in await db.scalars(select(Question).where(Question.id.in_(ids)))}
    for qid in ids:
        q = questions.get(qid)
        if q is None or q.course_id != offering.course_id:
            raise BusinessRuleError("Every question must come from this course's question bank.")
        if q.status == QuestionStatus.RETIRED:
            raise BusinessRuleError("Retired questions cannot be added.")
    await db.execute(delete(AssessmentItem).where(AssessmentItem.assessment_id == assessment_id))
    await db.flush()
    db.add_all(
        [
            AssessmentItem(
                assessment_id=assessment_id,
                question_id=i.question_id,
                position=pos,
                marks=i.marks if i.marks is not None else questions[i.question_id].default_marks,
                # Negative marking applies to objective questions only; written answers are never penalised.
                negative_marks=i.negative_marks
                if questions[i.question_id].question_type not in WRITTEN_TYPES
                else 0,
                choice_group=i.choice_group.strip() if i.choice_group else None,
                question_version=questions[i.question_id].version,
            )
            for pos, i in enumerate(items, start=1)
        ]
    )
    await db.flush()
    await record(
        db, actor, "assessment.items_replaced", "assessment", assessment_id, details={"count": len(items)}
    )


async def _items_with_questions(
    db: AsyncSession, assessment_id: uuid.UUID
) -> list[tuple[AssessmentItem, Question]]:
    rows = await db.execute(
        select(AssessmentItem, Question)
        .join(Question, Question.id == AssessmentItem.question_id)
        .where(AssessmentItem.assessment_id == assessment_id)
        .order_by(AssessmentItem.position)
    )
    return list(rows.all())


async def get_detail(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> AssessmentDetail:
    assessment = await get_for_staff(db, actor, assessment_id)
    pairs = await _items_with_questions(db, assessment_id)
    labels = item_labels((item.id, item.choice_group) for item, _ in pairs)
    return AssessmentDetail(
        **AssessmentOut.model_validate(assessment).model_dump(),
        items=[
            ItemOut(
                id=item.id,
                question_id=q.id,
                position=item.position,
                label=labels[item.id],
                marks=item.marks,
                negative_marks=item.negative_marks,
                choice_group=item.choice_group,
                question_version=item.question_version,
                topic_id=q.topic_id,
                question_type=q.question_type,
                course_outcome_id=q.course_outcome_id,
                difficulty=q.difficulty,
                cognitive_demand=q.cognitive_demand,
                expected_time_seconds=q.expected_time_seconds,
                stem_preview=q.stem[:140],
            )
            for item, q in pairs
        ],
        # Internal choice: each group counts once (answer 11(a) OR 11(b) is 13 marks, not 26).
        total_marks=choice_totals([(item.marks, None, item.choice_group) for item, _ in pairs])[1],
    )


async def blueprint_check(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> BlueprintCheck:
    assessment = await get_for_staff(db, actor, assessment_id)
    offering = await db.get(CourseOffering, assessment.offering_id)
    assert offering is not None
    pairs = await _items_with_questions(db, assessment_id)
    questions = [q for _, q in pairs]

    topic_rows = await db.execute(
        select(Topic.id, SyllabusUnit.sequence, SyllabusUnit.title)
        .join(SyllabusUnit, SyllabusUnit.id == Topic.unit_id)
        .where(SyllabusUnit.course_id == offering.course_id)
    )
    unit_of_topic = {tid: (seq, title) for tid, seq, title in topic_rows.all()}
    cells: dict[int, CoverageCell] = {}
    for q in questions:
        seq, title = unit_of_topic[q.topic_id]
        cell = cells.setdefault(seq, CoverageCell(unit_sequence=seq, unit_title=title))
        setattr(cell, q.difficulty.value, getattr(cell, q.difficulty.value) + 1)
        cell.total += 1

    n = len(questions)
    diff_counts = Counter(q.difficulty.value for q in questions)
    difficulty_mix = {
        k: round(diff_counts.get(k, 0) / n, 3) if n else 0.0 for k in ("easy", "medium", "hard")
    }
    application_share = (
        round(sum(q.cognitive_demand == CognitiveDemand.APPLICATION for q in questions) / n, 3) if n else 0.0
    )
    expected_minutes = round(sum(q.expected_time_seconds for q in questions) / 60, 1)

    outcomes = list(
        await db.scalars(
            select(CourseOutcome)
            .where(CourseOutcome.course_id == offering.course_id)
            .order_by(CourseOutcome.code)
        )
    )
    covered_ids = {q.course_outcome_id for q in questions if q.course_outcome_id}
    blueprint_cos = assessment.blueprint.get("required_outcomes")
    required = [o for o in outcomes if (not blueprint_cos or o.code in blueprint_cos)]

    warnings: list[str] = []
    if n == 0:
        warnings.append("Add questions before publishing.")
    if expected_minutes > assessment.duration_minutes:
        warnings.append(
            f"Expected completion time ({expected_minutes} min) exceeds the duration ({assessment.duration_minutes} min)."
        )
    target_mix = assessment.blueprint.get("difficulty_mix") or {}
    for level, target in target_mix.items():
        if level in difficulty_mix and abs(difficulty_mix[level] - float(target)) > 0.1:
            warnings.append(
                f"{level.title()} questions are {difficulty_mix[level]:.0%}; blueprint targets {float(target):.0%}."
            )
    min_app = assessment.blueprint.get("min_application_share")
    if min_app is not None and application_share < float(min_app):
        warnings.append(
            f"Application questions are {application_share:.0%}; blueprint requires {float(min_app):.0%}."
        )
    untagged = sum(q.course_outcome_id is None for q in questions)
    if untagged:
        warnings.append(
            f"{untagged} question(s) are not mapped to a course outcome; CO attainment will be incomplete."
        )
    unapproved = sum(q.status != QuestionStatus.APPROVED for q in questions)
    if unapproved:
        warnings.append(f"{unapproved} question(s) are not yet approved.")

    return BlueprintCheck(
        item_count=n,
        # Internal choice: each group counts once (answer 11(a) OR 11(b) is 13 marks, not 26).
        total_marks=choice_totals([(item.marks, None, item.choice_group) for item, _ in pairs])[1],
        expected_minutes=expected_minutes,
        duration_minutes=assessment.duration_minutes,
        coverage=[cells[k] for k in sorted(cells)],
        difficulty_mix=difficulty_mix,
        application_share=application_share,
        outcomes_covered=[o.code for o in outcomes if o.id in covered_ids],
        outcomes_missing=[o.code for o in required if o.id not in covered_ids],
        warnings=warnings,
    )


async def publish(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    assessment = await get_for_staff(db, actor, assessment_id)
    _require_status(assessment, AssessmentStatus.DRAFT, "published")
    pairs = await _items_with_questions(db, assessment_id)
    if not pairs:
        raise BusinessRuleError("Add at least one question before publishing.")
    if any(q.status != QuestionStatus.APPROVED for _, q in pairs):
        raise BusinessRuleError("All questions must be approved before publishing.")
    if assessment.delivery == AssessmentDelivery.ONLINE and (
        assessment.opens_at is None or assessment.closes_at is None
    ):
        raise BusinessRuleError("Set the availability window (opens_at and closes_at) before publishing.")
    for item, q in pairs:
        item.question_version = q.version  # freeze the paper
    assessment.status = AssessmentStatus.PUBLISHED
    assessment.published_at = datetime.now(UTC)
    await db.flush()
    await record(
        db, actor, "assessment.published", "assessment", assessment.id, details={"items": len(pairs)}
    )
    return assessment


async def close(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    assessment = await get_for_staff(db, actor, assessment_id)
    _require_status(assessment, AssessmentStatus.PUBLISHED, "closed")
    assessment.status = AssessmentStatus.CLOSED
    now = datetime.now(UTC)
    if assessment.closes_at is None or assessment.closes_at > now:
        assessment.closes_at = now
    if assessment.opens_at is not None and assessment.opens_at >= assessment.closes_at:
        # Closed before it ever opened: no student could start, so collapse the window to keep it valid.
        assessment.opens_at = assessment.closes_at - timedelta(seconds=1)
    await db.flush()
    await record(db, actor, "assessment.closed", "assessment", assessment.id)
    return assessment


async def release_results(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> Assessment:
    assessment = await get_for_staff(db, actor, assessment_id)
    _require_status(assessment, AssessmentStatus.CLOSED, "released")
    # Like a university result: no marks go out while answer scripts are still being evaluated.
    from pathwise.modules.attempts.marking import pending_count  # noqa: PLC0415 - avoids an import cycle

    if pending := await pending_count(db, assessment.id):
        raise BusinessRuleError(
            f"{pending} written answer{'s' if pending != 1 else ''} still need marking. "
            "Mark them first, then release results.",
            extra={"pending_marking": pending},
        )
    assessment.status = AssessmentStatus.RESULTS_RELEASED
    assessment.results_released_at = datetime.now(UTC)
    await db.flush()
    await record(db, actor, "assessment.results_released", "assessment", assessment.id)
    return assessment
