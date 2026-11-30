"""The question paper as it is printed for the exam hall, and its marking scheme for evaluators.

Indian university and autonomous-college papers carry a CO and a Bloom's (K/BTL) level against every
question, number internal choice as 11(a) OR 11(b), and state the maximum marks. The marking scheme is
the same paper with answers, accepted answers and the rubric in marks; answers are only sent when the
scheme is asked for, and asking for it is recorded in the audit trail.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from pathwise.api.deps import Actor
from pathwise.modules.academics.models import AcademicTerm, Course, CourseOffering, CourseOutcome
from pathwise.modules.assessments.models import AssessmentItem
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.assessments.schemas import PrintablePaper, PrintItem, PrintOption, PrintRubricLine
from pathwise.modules.assessments.service import get_for_staff
from pathwise.modules.attempts.grading import choice_totals
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import Institution
from pathwise.modules.question_bank.models import OPTION_TYPES, Question, QuestionType


def _answer(q: Question) -> str | None:
    if q.question_type in OPTION_TYPES:
        right = [o.label for o in sorted(q.options, key=lambda o: o.label) if o.is_correct]
        return ", ".join(right) or None
    if q.question_type == QuestionType.NUMERIC and q.numeric_answer is not None:
        tol = f" ± {q.numeric_tolerance:g}" if q.numeric_tolerance else ""
        unit = f" {q.answer_unit}" if q.answer_unit else ""
        return f"{q.numeric_answer:g}{tol}{unit}"
    return None


def _rubric(q: Question, marks: float) -> list[PrintRubricLine]:
    lines = q.rubric or []
    total = sum(float(str(r["points"])) for r in lines if r.get("kind") == "criterion") or 1.0
    return [
        PrintRubricLine(
            label=str(r["label"]),
            kind=str(r["kind"]),
            marks=round(marks * float(str(r["points"])) / total, 2),
        )
        for r in lines
    ]


async def printable(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, *, scheme: bool
) -> PrintablePaper:
    assessment = await get_for_staff(db, actor, assessment_id)
    offering = await db.get(CourseOffering, assessment.offering_id)
    assert offering is not None
    course = await db.get(Course, offering.course_id)
    term = await db.get(AcademicTerm, offering.term_id)
    institution = await db.get(Institution, actor.institution_id)
    assert course is not None and institution is not None
    rows = (
        await db.execute(
            select(AssessmentItem, Question)
            .join(Question, Question.id == AssessmentItem.question_id)
            .options(selectinload(Question.options))
            .where(AssessmentItem.assessment_id == assessment_id)
            .order_by(AssessmentItem.position)
        )
    ).all()
    co_codes = {
        co.id: co.code
        for co in await db.scalars(select(CourseOutcome).where(CourseOutcome.course_id == course.id))
    }
    labels = item_labels((item.id, item.choice_group) for item, _ in rows)
    items = []
    for item, q in rows:
        options = [
            PrintOption(label=o.label, body=o.body, is_correct=o.is_correct if scheme else None)
            for o in sorted(q.options, key=lambda o: o.label)
        ]
        items.append(
            PrintItem(
                label=labels[item.id],
                choice_group=item.choice_group,
                marks=item.marks,
                negative_marks=item.negative_marks,
                question_type=q.question_type,
                stem=q.stem,
                options=options,
                word_limit=q.word_limit,
                course_outcome=co_codes.get(q.course_outcome_id) if q.course_outcome_id else None,
                bloom_level=q.bloom_level,
                answer=_answer(q) if scheme else None,
                accepted_answers=list(q.accepted_answers or []) if scheme else [],
                rubric=_rubric(q, item.marks) if scheme else [],
                explanation=q.explanation if scheme else None,
            )
        )
    _, max_marks = choice_totals([(item.marks, None, item.choice_group) for item, _ in rows])
    if scheme:  # answers leaving the system (printed or saved as PDF) are worth a line in the audit trail
        await record(db, actor, "assessment.scheme_printed", "assessment", assessment.id)
    return PrintablePaper(
        assessment_id=assessment.id,
        institution=institution.name,
        affiliating_university=institution.affiliating_university,
        course_code=course.code,
        course_title=course.title,
        term=term.name if term else None,
        section=offering.section,
        title=assessment.title,
        short_code=assessment.short_code,
        assessment_type=assessment.assessment_type,
        delivery=assessment.delivery,
        exam_date=assessment.opens_at,
        duration_minutes=assessment.duration_minutes,
        max_marks=max_marks,
        instructions=assessment.instructions,
        scheme=scheme,
        items=items,
    )
