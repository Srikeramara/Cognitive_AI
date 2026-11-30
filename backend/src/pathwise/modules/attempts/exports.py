"""Downloads faculty hand on: the question-wise marks register and the CO attainment sheet.

Colleges send internal marks to the university or their ERP and keep CO attainment sheets in their NBA /
NAAC files, almost always in Excel. CSV with a UTF-8 byte-order mark opens straight in Excel (and keeps
names in any script intact), needs no extra library, and is easy to import anywhere. Exports carry
personal data, so each one is recorded in the audit trail.
"""

from __future__ import annotations

import csv
import io
import re
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import (
    Course,
    CourseOffering,
    CourseOutcome,
    Enrolment,
    EnrolmentStatus,
)
from pathwise.modules.analytics import engine
from pathwise.modules.assessments.models import Assessment, AssessmentItem
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attainment import calc
from pathwise.modules.attainment.rules import apply as apply_rules
from pathwise.modules.attainment.rules import rules_for
from pathwise.modules.attempts.grading import choice_totals
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Response
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import StudentProfile, User
from pathwise.modules.question_bank.models import WRITTEN_TYPES, Question

SUBMITTED = (AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED)


@dataclass(frozen=True)
class CsvFile:
    filename: str
    content: str


@dataclass
class _Data:
    assessment: Assessment
    course: Course
    items: list[tuple[AssessmentItem, Question]]
    labels: dict[uuid.UUID, str]
    students: list[tuple[uuid.UUID, str, str | None]]
    attempts: dict[uuid.UUID, Attempt]
    responses: dict[uuid.UUID, dict[uuid.UUID, Response]]


def fmt(n: float | None) -> str:
    return "" if n is None else f"{round(n, 2):g}"


def _filename(assessment: Assessment, what: str) -> str:
    base = (
        re.sub(r"[^A-Za-z0-9-]+", "-", assessment.short_code or assessment.title).strip("-") or "assessment"
    )
    return f"{base}-{what}.csv"


_FORMULA = re.compile(r"^[=+@\t\r]|^-(?!\d+(\.\d+)?$)")


def inert(cell: str) -> str:
    """Excel and Sheets run a cell that starts with = + - or @ as a formula. Names, statements and notes
    are typed by people, so such a cell gets a leading apostrophe and stays text. A plain negative number
    (negative marking) is left alone."""
    return "'" + cell if _FORMULA.match(cell) else cell


def csv_text(rows: list[list[str]]) -> str:
    buffer = io.StringIO()
    csv.writer(buffer, lineterminator="\r\n").writerows([inert(cell) for cell in row] for row in rows)
    return "﻿" + buffer.getvalue()  # BOM: Excel then reads UTF-8 correctly


async def _load(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> _Data:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    offering: CourseOffering = await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    course = await db.get(Course, offering.course_id)
    assert course is not None
    items = [
        (i, q)
        for i, q in (
            await db.execute(
                select(AssessmentItem, Question)
                .join(Question, Question.id == AssessmentItem.question_id)
                .where(AssessmentItem.assessment_id == assessment_id)
                .order_by(AssessmentItem.position)
            )
        ).all()
    ]
    students: list[tuple[uuid.UUID, str, str | None]] = [
        (uid, name, roll)
        for uid, name, roll in (
            await db.execute(
                select(User.id, User.full_name, StudentProfile.roll_number)
                .join(Enrolment, Enrolment.student_id == User.id)
                .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
                .where(
                    Enrolment.offering_id == assessment.offering_id,
                    Enrolment.status == EnrolmentStatus.ACTIVE,
                )
                .order_by(StudentProfile.roll_number, User.full_name)
            )
        ).all()
    ]
    attempts: dict[uuid.UUID, Attempt] = {}
    for a in await db.scalars(
        select(Attempt)
        .where(Attempt.assessment_id == assessment_id, Attempt.status.in_(SUBMITTED))
        .order_by(Attempt.attempt_number)
    ):
        attempts[a.student_id] = a  # the latest submitted attempt counts
    responses: dict[uuid.UUID, dict[uuid.UUID, Response]] = {a.id: {} for a in attempts.values()}
    if attempts:
        for r in await db.scalars(select(Response).where(Response.attempt_id.in_(list(responses)))):
            responses[r.attempt_id][r.item_id] = r
    labels = item_labels((i.id, i.choice_group) for i, _ in items)
    return _Data(assessment, course, items, labels, students, attempts, responses)


def awarded_marks(r: Response | None, q: Question) -> tuple[float | None, bool]:
    """(marks, still to be marked). Unanswered → None."""
    if r is None:
        return None, False
    if q.question_type in WRITTEN_TYPES and r.is_correct is None and (r.text_value or "").strip():
        return None, True
    return r.marks_awarded, False


async def marks_register(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> CsvFile:
    d = await _load(db, actor, assessment_id)
    _, out_of = choice_totals([(i.marks, None, i.choice_group) for i, _ in d.items])
    header = [
        "Roll No",
        "Name",
        *[f"Q{d.labels[i.id]} (/{fmt(i.marks)})" for i, _ in d.items],
        "Total",
        "Out of",
        "Percentage",
        "Status",
    ]
    rows = [header]
    for uid, name, roll in d.students:
        attempt = d.attempts.get(uid)
        if attempt is None:
            rows.append([roll or "", name, *["" for _ in d.items], "", fmt(out_of), "", "Absent"])
            continue
        cells, pending = [], 0
        for item, q in d.items:
            marks, waiting = awarded_marks(d.responses[attempt.id].get(item.id), q)
            pending += waiting
            cells.append("to mark" if waiting else fmt(marks))
        total = attempt.marks_obtained
        status = f"{pending} answer(s) to mark" if pending else "Submitted"
        pct = fmt(100 * total / out_of) if total is not None and out_of else ""
        rows.append([roll or "", name, *cells, fmt(total), fmt(out_of), pct, status])
    await record(
        db, actor, "assessment.marks_exported", "assessment", d.assessment.id, details={"rows": len(rows) - 1}
    )
    return CsvFile(_filename(d.assessment, "marks"), csv_text(rows))


async def co_attainment_sheet(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> CsvFile:
    d = await _load(db, actor, assessment_id)
    t = apply_rules(await rules_for(db, actor.institution_id), engine.Thresholds())
    outcomes = {
        co.id: co
        for co in await db.scalars(select(CourseOutcome).where(CourseOutcome.course_id == d.course.id))
    }
    paper = [
        calc.PaperItem(
            item.id,
            item.marks,
            item.choice_group,
            q.course_outcome_id if q.course_outcome_id in outcomes else None,
        )
        for item, q in d.items
    ]
    per_student: list[list[dict[str, Any]]] = []
    obtained_pct: dict[str, list[float]] = {}
    pending = 0
    for attempt in d.attempts.values():
        rs = d.responses[attempt.id]
        awarded: dict[uuid.UUID, float | None] = {}
        for item, q in d.items:
            marks, waiting = awarded_marks(rs.get(item.id), q)
            pending += waiting
            awarded[item.id] = marks
        student: list[dict[str, Any]] = []
        for co_id, (obtained, out) in calc.co_marks(paper, awarded).items():
            code = outcomes[co_id].code
            fraction = obtained / out if out else None
            student.append({"code": code, "fraction": fraction})
            if fraction is not None:
                obtained_pct.setdefault(code, []).append(100 * fraction)
        per_student.append(student)
    attainment = {a["code"]: a for a in engine.co_attainment(per_student, t)}
    questions: dict[str, list[str]] = {}
    for item, q in d.items:
        co = outcomes.get(q.course_outcome_id) if q.course_outcome_id else None
        if co is not None:
            questions.setdefault(co.code, []).append(f"Q{d.labels[item.id]}")
    level_rule = ", ".join(
        f"level {n} at {round(cut * 100)}%" for n, cut in enumerate(t.co_level_cutoffs, start=1)
    )
    rows = [
        [f"{d.course.code} {d.course.title}", d.assessment.title],
        [
            f"A student attains a CO at {round(t.co_target_score * 100)}% of its marks; "
            f"class attainment by share of students attaining: {level_rule}."
        ],
        *(
            [[f"{pending} written answer(s) were still to be marked and are counted as 0."]]
            if pending
            else []
        ),
        [],
        [
            "CO",
            "Statement",
            "Questions",
            "Students assessed",
            "Average %",
            "Students attaining",
            "% attaining",
            "Level",
        ],
    ]
    for co in sorted(outcomes.values(), key=lambda c: c.code):
        a = attainment.get(co.code)
        pcts = obtained_pct.get(co.code, [])
        if a is None:
            rows.append(
                [
                    co.code,
                    co.statement,
                    ", ".join(questions.get(co.code, [])) or "not assessed",
                    "0",
                    "",
                    "",
                    "",
                    "",
                ]
            )
            continue
        attained = round(a["students"] * a["students_attained_pct"] / 100)
        rows.append(
            [
                co.code,
                co.statement,
                ", ".join(questions.get(co.code, [])),
                str(a["students"]),
                fmt(sum(pcts) / len(pcts)) if pcts else "",
                str(attained),
                fmt(a["students_attained_pct"]),
                str(a["attainment_level"]),
            ]
        )
    await record(db, actor, "assessment.co_attainment_exported", "assessment", d.assessment.id)
    return CsvFile(_filename(d.assessment, "co-attainment"), csv_text(rows))
