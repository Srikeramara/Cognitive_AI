"""Question authoring, tagging and review workflow."""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import CourseOutcome
from pathwise.modules.academics.service import topic_course_id
from pathwise.modules.audit.service import record
from pathwise.modules.question_bank.models import Question, QuestionOption, QuestionStatus
from pathwise.modules.question_bank.schemas import QuestionCreate, QuestionUpdate, _QuestionFields

# Allowed review transitions
_TRANSITIONS: dict[QuestionStatus, set[QuestionStatus]] = {
    QuestionStatus.DRAFT: {QuestionStatus.IN_REVIEW, QuestionStatus.APPROVED, QuestionStatus.RETIRED},
    QuestionStatus.IN_REVIEW: {QuestionStatus.DRAFT, QuestionStatus.APPROVED, QuestionStatus.RETIRED},
    QuestionStatus.APPROVED: {QuestionStatus.RETIRED, QuestionStatus.IN_REVIEW},
    QuestionStatus.RETIRED: {QuestionStatus.DRAFT},
}


async def _validate_tags(db: AsyncSession, course_id: uuid.UUID, data: _QuestionFields) -> None:
    if await topic_course_id(db, data.topic_id) != course_id:
        raise BusinessRuleError("The topic must belong to the question's course.")
    if data.course_outcome_id is not None:
        co_course = await db.scalar(
            select(CourseOutcome.course_id).where(CourseOutcome.id == data.course_outcome_id)
        )
        if co_course != course_id:
            raise BusinessRuleError("The course outcome must belong to the question's course.")


def _apply(question: Question, data: _QuestionFields) -> None:
    fields = data.model_dump(exclude={"options", "course_id"})
    for key, value in fields.items():
        setattr(question, key, value)


def _sync_options(question: Question, data: _QuestionFields) -> None:
    """Update options in place, matched by label, so option ids stay stable.

    Students' saved answers and item statistics reference option ids, so recreating the rows on
    every edit would orphan them (and briefly violate the unique (question, label) constraint).
    """
    incoming = {o.label: o for o in data.options}
    for existing in list(question.options):
        if existing.label not in incoming:
            question.options.remove(existing)
    by_label = {o.label: o for o in question.options}
    for label, spec in incoming.items():
        if label in by_label:
            row = by_label[label]
            row.body, row.is_correct, row.distractor_rationale = (
                spec.body,
                spec.is_correct,
                spec.distractor_rationale,
            )
        else:
            question.options.append(QuestionOption(**spec.model_dump()))


async def create_question(db: AsyncSession, actor: Actor, data: QuestionCreate) -> Question:
    await access.ensure_can_edit_course(db, actor, data.course_id)
    await _validate_tags(db, data.course_id, data)
    question = Question(course_id=data.course_id, author_id=actor.id)
    _apply(question, data)
    question.options = [QuestionOption(**o.model_dump()) for o in data.options]
    db.add(question)
    await db.flush()
    await record(db, actor, "question.created", "question", question.id)
    return await get_question(db, actor, question.id)


async def get_question(db: AsyncSession, actor: Actor, question_id: uuid.UUID) -> Question:
    question = await db.get(Question, question_id, populate_existing=True)
    if question is None:
        raise NotFoundError("Question not found.")
    await access.ensure_can_edit_course(db, actor, question.course_id)
    await db.refresh(question, ["options"])
    return question


async def update_question(
    db: AsyncSession, actor: Actor, question_id: uuid.UUID, data: QuestionUpdate
) -> Question:
    question = await get_question(db, actor, question_id)
    if question.status == QuestionStatus.RETIRED:
        raise BusinessRuleError("Retired questions cannot be edited. Restore it to draft first.")
    await _validate_tags(db, question.course_id, data)
    _apply(question, data)
    _sync_options(question, data)
    await db.flush()  # deletions of removed labels are flushed before any re-used label is inserted
    question.version += 1
    if question.status == QuestionStatus.APPROVED:
        question.status = QuestionStatus.IN_REVIEW  # edits to an approved item need re-approval
    await db.flush()
    await record(
        db, actor, "question.updated", "question", question.id, details={"version": question.version}
    )
    return await get_question(db, actor, question.id)


async def change_status(
    db: AsyncSession, actor: Actor, question_id: uuid.UUID, status: QuestionStatus
) -> Question:
    question = await get_question(db, actor, question_id)
    if status == question.status:
        return question
    if status not in _TRANSITIONS[question.status]:
        raise BusinessRuleError(f"A {question.status.value} question cannot move to {status.value}.")
    previous = question.status
    question.status = status
    await db.flush()
    await record(
        db,
        actor,
        "question.status_changed",
        "question",
        question.id,
        details={"from": previous.value, "to": status.value},
    )
    return question


async def list_questions(
    db: AsyncSession,
    actor: Actor,
    *,
    course_id: uuid.UUID,
    topic_id: uuid.UUID | None,
    status: QuestionStatus | None,
    limit: int,
    offset: int,
) -> tuple[list[Question], int]:
    await access.ensure_can_edit_course(db, actor, course_id)
    stmt = select(Question).where(Question.course_id == course_id)
    if topic_id:
        stmt = stmt.where(Question.topic_id == topic_id)
    if status:
        stmt = stmt.where(Question.status == status)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = await db.scalars(stmt.order_by(Question.created_at).limit(limit).offset(offset))
    return list(rows), total
