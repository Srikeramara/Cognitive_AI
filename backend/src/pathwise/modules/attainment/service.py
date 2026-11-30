"""Course-level attainment for one class, and the roll-up for the institute.

A class's figures come straight from the marks: every closed internal test, the end-semester exam (the
university's totals, or a question-wise paper), and the course-exit survey. Nothing is stored: each
request recomputes from the current marks, so a re-mark or a late paper shows up at once and there is no
second copy to drift out of date.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError
from pathwise.modules.academics import access
from pathwise.modules.academics.models import (
    AcademicTerm,
    CoPoMapping,
    Course,
    CourseOffering,
    CourseOutcome,
    Enrolment,
    EnrolmentStatus,
    Programme,
    ProgrammeOutcome,
    SyllabusUnit,
    Topic,
    TopicOutcomeLink,
)
from pathwise.modules.analytics.models import AssessmentReport
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentItem,
    AssessmentStatus,
    AssessmentType,
)
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attainment import calc
from pathwise.modules.attainment.models import (
    ActionStatus,
    AttainmentAction,
    EndSemesterMark,
    ExitSurveyResponse,
)
from pathwise.modules.attainment.rules import rules_for
from pathwise.modules.attainment.schemas import (
    ActionIn,
    ActionOut,
    AttainmentRules,
    ClassRef,
    ClassSummary,
    CoAttainmentOut,
    CountedTest,
    CourseAttainment,
    EndSemesterIn,
    EndSemesterResult,
    EndSemesterRow,
    EndSemesterSheet,
    EndSemesterStatus,
    EvidenceOut,
    InstitutionAttainment,
    MappedOutcome,
    MySurvey,
    PartOut,
    PoAttainmentOut,
    ProgrammeOutcomeSummary,
    ProgrammeSummary,
    SurveyOutcome,
    SurveyResponseIn,
    SurveyStatus,
    TestAttainment,
)
from pathwise.modules.attempts.exports import CsvFile, awarded_marks, csv_text, fmt
from pathwise.modules.attempts.grading import choice_totals
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Response
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import Institution, StudentProfile, User
from pathwise.modules.question_bank.models import Question

COUNTED = (AssessmentStatus.CLOSED, AssessmentStatus.RESULTS_RELEASED)
SUBMITTED = (AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED)
SURVEY_MIN_RESPONSES = 5  # below this, shares could point at one student
EVIDENCE_PER_OUTCOME = 3


def natural(code: str) -> tuple[str, int]:
    """CO2 before CO10; PO before PSO."""
    m = re.match(r"([A-Za-z]+)(\d+)", code)
    return (m.group(1), int(m.group(2))) if m else (code, 0)


def rules_out(rules: calc.Rules) -> AttainmentRules:
    return AttainmentRules(**rules.to_dict())


def _part(p: calc.Part | None) -> PartOut | None:
    return PartOut(students=p.students, attained_pct=p.attained_pct, level=p.level) if p else None


@dataclass
class _Test:
    assessment: Assessment
    items: list[calc.PaperItem]
    labels: dict[uuid.UUID, str]
    positions: dict[int, uuid.UUID | None]  # question number -> its course outcome
    awarded: dict[uuid.UUID, dict[uuid.UUID, float | None]] = field(default_factory=dict)  # by student
    totals: list[float] = field(default_factory=list)
    pending: int = 0
    max_marks: float = 0.0

    @property
    def end_semester(self) -> bool:
        return self.assessment.assessment_type == AssessmentType.END_SEMESTER

    @property
    def closed(self) -> bool:
        return self.assessment.status in COUNTED and bool(self.awarded)

    @property
    def counted(self) -> bool:
        """Closed, with scripts, and fully marked: an unmarked answer would count as 0 and pull a CO
        down for a reason that has nothing to do with the students."""
        return self.closed and self.pending == 0

    @property
    def reason(self) -> str | None:
        if self.counted:
            return None
        if self.assessment.status == AssessmentStatus.DRAFT:
            return "Still a draft"
        if self.assessment.status == AssessmentStatus.PUBLISHED:
            return "Still open: counted once it is closed"
        if self.closed:
            return f"{self.pending} written answer(s) still to mark"
        return "No answer scripts yet"

    @property
    def code(self) -> str:
        return self.assessment.short_code or self.assessment.title


@dataclass
class _Class:
    offering: CourseOffering
    course: Course
    institution: Institution
    students: list[tuple[uuid.UUID, str, str | None]]  # id, name, roll number
    outcomes: list[CourseOutcome]
    tests: list[_Test]
    end_marks: list[EndSemesterMark]
    survey: list[ExitSurveyResponse]


async def _load(db: AsyncSession, offering: CourseOffering) -> _Class:
    course = await db.get(Course, offering.course_id)
    assert course is not None
    institution = await db.get(Institution, course.institution_id)
    assert institution is not None
    students: list[tuple[uuid.UUID, str, str | None]] = [
        (uid, name, roll)
        for uid, name, roll in (
            await db.execute(
                select(User.id, User.full_name, StudentProfile.roll_number)
                .join(Enrolment, Enrolment.student_id == User.id)
                .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
                .where(Enrolment.offering_id == offering.id, Enrolment.status == EnrolmentStatus.ACTIVE)
                .order_by(StudentProfile.roll_number, User.full_name)
            )
        ).all()
    ]
    enrolled = {uid for uid, _, _ in students}
    outcomes = sorted(
        await db.scalars(select(CourseOutcome).where(CourseOutcome.course_id == course.id)),
        key=lambda co: natural(co.code),
    )
    known = {co.id for co in outcomes}
    assessments = list(
        await db.scalars(
            select(Assessment)
            .where(
                Assessment.offering_id == offering.id,
                Assessment.assessment_type != AssessmentType.PRACTICE,
            )
            .order_by(Assessment.opens_at.asc().nulls_last(), Assessment.created_at)
        )
    )
    tests: dict[uuid.UUID, _Test] = {}
    questions: dict[uuid.UUID, Question] = {}  # by item id
    by_assessment: dict[uuid.UUID, list[tuple[AssessmentItem, Question]]] = {a.id: [] for a in assessments}
    if assessments:
        for item, q in (
            await db.execute(
                select(AssessmentItem, Question)
                .join(Question, Question.id == AssessmentItem.question_id)
                .where(AssessmentItem.assessment_id.in_(list(by_assessment)))
                .order_by(AssessmentItem.assessment_id, AssessmentItem.position)
            )
        ).all():
            by_assessment[item.assessment_id].append((item, q))
            questions[item.id] = q
    for a in assessments:
        rows = by_assessment[a.id]
        test = _Test(
            assessment=a,
            items=[
                calc.PaperItem(
                    i.id,
                    i.marks,
                    i.choice_group,
                    q.course_outcome_id if q.course_outcome_id in known else None,
                )
                for i, q in rows
            ],
            labels=item_labels((i.id, i.choice_group) for i, _ in rows),
            positions={
                i.position: (q.course_outcome_id if q.course_outcome_id in known else None) for i, q in rows
            },
            max_marks=choice_totals([(i.marks, None, i.choice_group) for i, _ in rows])[1],
        )
        tests[a.id] = test
    latest: dict[tuple[uuid.UUID, uuid.UUID], Attempt] = {}
    if tests:
        for attempt in await db.scalars(
            select(Attempt)
            .where(Attempt.assessment_id.in_(list(tests)), Attempt.status.in_(SUBMITTED))
            .order_by(Attempt.attempt_number)
        ):
            if attempt.student_id in enrolled:
                latest[(attempt.assessment_id, attempt.student_id)] = attempt  # the last attempt counts
    by_attempt = {a.id: a for a in latest.values()}
    responses: dict[uuid.UUID, dict[uuid.UUID, Response]] = {aid: {} for aid in by_attempt}
    if by_attempt:
        for r in await db.scalars(select(Response).where(Response.attempt_id.in_(list(by_attempt)))):
            responses[r.attempt_id][r.item_id] = r
    for attempt in by_attempt.values():
        test = tests[attempt.assessment_id]
        awarded: dict[uuid.UUID, float | None] = {}
        for paper_item in test.items:
            marks, waiting = awarded_marks(
                responses[attempt.id].get(paper_item.item_id), questions[paper_item.item_id]
            )
            test.pending += waiting
            awarded[paper_item.item_id] = marks
        test.awarded[attempt.student_id] = awarded
        if attempt.marks_obtained is not None:
            test.totals.append(attempt.marks_obtained)
    end_marks = [
        m
        for m in await db.scalars(select(EndSemesterMark).where(EndSemesterMark.offering_id == offering.id))
        if m.student_id in enrolled
    ]
    survey = [
        r
        for r in await db.scalars(
            select(ExitSurveyResponse).where(ExitSurveyResponse.offering_id == offering.id)
        )
        if r.student_id in enrolled
    ]
    return _Class(offering, course, institution, students, outcomes, list(tests.values()), end_marks, survey)


def _survey_state(offering: CourseOffering) -> Literal["not_opened", "open", "closed"]:
    if offering.exit_survey_opened_at is None:
        return "not_opened"
    return "closed" if offering.exit_survey_closed_at is not None else "open"


def _survey_needed(students: int) -> int:
    return max(1, min(SURVEY_MIN_RESPONSES, students))


async def _evidence(db: AsyncSession, c: _Class) -> dict[uuid.UUID, list[EvidenceOut]]:
    """What the analysed tests showed about each CO: the mistakes several students shared."""
    counted = {t.assessment.id: t for t in c.tests if t.counted}
    if not counted:
        return {}
    topic_outcomes: dict[str, set[uuid.UUID]] = {}
    for title, co_id in (
        await db.execute(
            select(Topic.title, TopicOutcomeLink.course_outcome_id)
            .join(TopicOutcomeLink, TopicOutcomeLink.topic_id == Topic.id)
            .join(SyllabusUnit, SyllabusUnit.id == Topic.unit_id)
            .where(SyllabusUnit.course_id == c.course.id)
        )
    ).all():
        topic_outcomes.setdefault(title, set()).add(co_id)
    found: dict[uuid.UUID, list[EvidenceOut]] = {}
    for report in await db.scalars(
        select(AssessmentReport).where(AssessmentReport.assessment_id.in_(list(counted)))
    ):
        test = counted[report.assessment_id]
        body: dict[str, Any] = report.report or {}
        labels: dict[str, str] = body.get("question_labels") or {}
        suggestions = {
            m.get("group_tag"): m.get("action") for m in body.get("teaching_moves", []) if m.get("group_tag")
        }
        for group in body.get("groups", []):
            if group.get("student_count", 0) < 2:
                continue
            numbers: list[int] = list(group.get("items") or [])
            outcomes: set[uuid.UUID] = set()
            for title in group.get("topics") or []:
                outcomes |= topic_outcomes.get(title, set())
            outcomes |= {co for n in numbers if (co := test.positions.get(n)) is not None}
            entry = EvidenceOut(
                assessment_code=test.code,
                finding=str(group.get("tag", "")),
                students=int(group["student_count"]),
                questions=", ".join(f"Q{labels.get(str(n), n)}" for n in numbers[:6]),
                suggestion=suggestions.get(group.get("tag")),
            )
            for co in outcomes:
                found.setdefault(co, []).append(entry)
    return {
        co: sorted(entries, key=lambda e: -e.students)[:EVIDENCE_PER_OUTCOME] for co, entries in found.items()
    }


async def _actions(db: AsyncSession, c: _Class) -> list[ActionOut]:
    codes = {co.id: co.code for co in c.outcomes}
    rows = (
        await db.execute(
            select(AttainmentAction, User.full_name)
            .outerjoin(User, User.id == AttainmentAction.created_by)
            .where(AttainmentAction.offering_id == c.offering.id)
            # What was done, in the order it was done; then what is still planned.
            .order_by(
                AttainmentAction.done_on.asc().nulls_last(), AttainmentAction.created_at, AttainmentAction.id
            )
        )
    ).all()
    return [
        ActionOut(
            id=a.id,
            outcome_id=a.course_outcome_id,
            outcome_code=codes.get(a.course_outcome_id) if a.course_outcome_id else None,
            observation=a.observation,
            action=a.action,
            status=a.status,
            done_on=a.done_on,
            author_name=author,
            created_at=a.created_at,
        )
        for a, author in rows
    ]


async def _class_ref(db: AsyncSession, c: _Class) -> ClassRef:
    term = await db.get(AcademicTerm, c.offering.term_id)
    faculty = await db.get(User, c.offering.faculty_id)
    programme = await db.get(Programme, c.offering.programme_id) if c.offering.programme_id else None
    assert term is not None and faculty is not None
    course = c.course
    return ClassRef(
        offering_id=c.offering.id,
        course_id=course.id,
        course_code=course.code,
        course_title=course.title,
        ltpc=f"{course.lecture_hours}-{course.tutorial_hours}-{course.practical_hours}-{course.credits:g}",
        term_name=term.name,
        academic_year=term.academic_year,
        section=c.offering.section,
        faculty_name=faculty.full_name,
        programme_id=programme.id if programme else None,
        programme_code=programme.code if programme else None,
        programme_name=programme.name if programme else None,
        institution_name=c.institution.name,
    )


def _held_on(a: Assessment, tz: ZoneInfo) -> date | None:
    moment = a.opens_at or a.created_at
    return moment.astimezone(tz).date() if moment else None


@dataclass
class _Marks:
    """Each student's share of the marks per CO: test by test, and pooled across the semester."""

    per_test: dict[uuid.UUID, dict[uuid.UUID, list[float]]] = field(default_factory=dict)
    internal: dict[uuid.UUID, dict[uuid.UUID, tuple[float, float]]] = field(default_factory=dict)
    final_paper: dict[uuid.UUID, dict[uuid.UUID, tuple[float, float]]] = field(default_factory=dict)
    marks_set: dict[uuid.UUID, float] = field(default_factory=dict)  # on internal tests

    def pooled(self, outcome: uuid.UUID, rules: calc.Rules, *, final_paper: bool = False) -> calc.Part | None:
        pool = self.final_paper if final_paper else self.internal
        return calc.part((m[outcome][0] / m[outcome][1] for m in pool.values() if outcome in m), rules)


def _gather(counted: list[_Test]) -> _Marks:
    marks = _Marks()
    for test in counted:
        if not test.end_semester:
            for outcome, (_, set_on) in calc.co_marks(test.items, {}).items():
                marks.marks_set[outcome] = marks.marks_set.get(outcome, 0.0) + set_on
        pool = marks.final_paper if test.end_semester else marks.internal
        fractions = marks.per_test.setdefault(test.assessment.id, {})
        for student, awarded in test.awarded.items():
            for outcome, (got, set_on) in calc.co_marks(test.items, awarded).items():
                if set_on <= 0:
                    continue
                fractions.setdefault(outcome, []).append(got / set_on)
                held = pool.setdefault(student, {}).get(outcome, (0.0, 0.0))
                pool[student][outcome] = (held[0] + got, held[1] + set_on)
    return marks


def _end_semester_status(c: _Class, final_papers: list[_Test]) -> EndSemesterStatus:
    """A question-wise paper gives CO-wise figures; the university's totals apply to every CO alike."""
    if final_papers:
        scores = [score for paper in final_papers for score in paper.totals]
        out_of = sum(paper.max_marks for paper in final_papers) / len(final_papers)
        return EndSemesterStatus(
            source="question_wise",
            entered=max(len(paper.awarded) for paper in final_papers),
            max_marks=round(out_of, 2),
            average_pct=round(100 * sum(scores) / len(scores) / out_of, 1) if scores and out_of else None,
        )
    if c.end_marks:
        shares = [m.marks / m.max_marks for m in c.end_marks]
        return EndSemesterStatus(
            source="totals",
            entered=len(c.end_marks),
            max_marks=c.end_marks[0].max_marks,
            average_pct=round(100 * sum(shares) / len(shares), 1),
        )
    return EndSemesterStatus(source="none", entered=0, max_marks=None, average_pct=None)


def _survey_status(c: _Class) -> SurveyStatus:
    return SurveyStatus(
        state=_survey_state(c.offering),
        responses=len(c.survey),
        needed=_survey_needed(len(c.students)),
        opened_at=c.offering.exit_survey_opened_at,
        closed_at=c.offering.exit_survey_closed_at,
    )


def _outcome_rows(
    c: _Class,
    rules: calc.Rules,
    marks: _Marks,
    *,
    counted: list[_Test],
    survey: SurveyStatus,
    evidence: dict[uuid.UUID, list[EvidenceOut]],
) -> list[CoAttainmentOut]:
    internal_tests = [t for t in counted if not t.end_semester]
    has_final_paper = any(t.end_semester for t in counted)
    totals_part = calc.part((m.marks / m.max_marks for m in c.end_marks), rules)
    survey_visible = survey.state != "not_opened" and survey.responses >= survey.needed
    rows: list[CoAttainmentOut] = []
    for co in c.outcomes:
        internal = marks.pooled(co.id, rules)
        end_part = marks.pooled(co.id, rules, final_paper=True) if has_final_paper else totals_part
        direct = calc.direct(internal, end_part, rules)
        key = str(co.id)
        surveyed = (
            calc.survey_part((int(r.ratings[key]) for r in c.survey if key in r.ratings), rules)
            if survey_visible
            else None
        )
        final = calc.final(direct, surveyed, rules)
        tests: list[TestAttainment] = []
        for test in internal_tests:
            p = calc.part(marks.per_test[test.assessment.id].get(co.id, []), rules)
            if p is not None:
                tests.append(
                    TestAttainment(
                        assessment_id=test.assessment.id,
                        code=test.code,
                        students=p.students,
                        attained_pct=p.attained_pct,
                        level=p.level,
                    )
                )
        rows.append(
            CoAttainmentOut(
                outcome_id=co.id,
                code=co.code,
                statement=co.statement,
                bloom_level=co.bloom_level,
                marks_set=round(marks.marks_set.get(co.id, 0.0), 2),
                tests=tests,
                internal=_part(internal),
                end_semester=_part(end_part),
                direct=direct,
                survey=_part(surveyed),
                final=final,
                target=rules.target_level,
                met=None if final is None else final >= rules.target_level - 1e-9,
                evidence=evidence.get(co.id, []),
            )
        )
    return rows


async def _programme_rows(
    db: AsyncSession, c: _Class, final_levels: dict[uuid.UUID, float | None]
) -> list[PoAttainmentOut]:
    if not c.offering.programme_id:
        return []
    programme_outcomes = sorted(
        await db.scalars(
            select(ProgrammeOutcome).where(ProgrammeOutcome.programme_id == c.offering.programme_id)
        ),
        key=lambda po: natural(po.code),
    )
    mappings = [
        (m.course_outcome_id, m.programme_outcome_id, m.strength)
        for m in await db.scalars(
            select(CoPoMapping).where(CoPoMapping.course_outcome_id.in_([co.id for co in c.outcomes]))
        )
    ]
    levels = calc.po_attainment(final_levels, mappings)
    codes = {co.id: co.code for co in c.outcomes}
    return [
        PoAttainmentOut(
            outcome_id=po.id,
            code=po.code,
            title=po.title,
            mapped=sorted(
                (
                    MappedOutcome(code=codes[co_id], strength=s)
                    for co_id, po_id, s in mappings
                    if po_id == po.id
                ),
                key=lambda m: natural(m.code),
            ),
            attainment=levels.get(po.id),
        )
        for po in programme_outcomes
    ]


def _test_rows(c: _Class) -> list[CountedTest]:
    tz = ZoneInfo(c.institution.timezone)
    return [
        CountedTest(
            assessment_id=t.assessment.id,
            code=t.code,
            title=t.assessment.title,
            assessment_type=t.assessment.assessment_type.value,
            delivery=t.assessment.delivery.value,
            held_on=_held_on(t.assessment, tz),
            role="end_semester" if t.end_semester else "internal",
            counted=t.counted,
            reason=t.reason,
            students_sat=len(t.awarded),
            max_marks=t.max_marks,
            average_pct=(
                round(100 * sum(t.totals) / len(t.totals) / t.max_marks, 1)
                if t.totals and t.max_marks
                else None
            ),
            pending_marking=t.pending,
        )
        for t in c.tests
    ]


async def _compute(db: AsyncSession, c: _Class, *, with_evidence: bool = True) -> CourseAttainment:
    rules = calc.Rules.from_dict(c.institution.attainment_rules)
    counted = [t for t in c.tests if t.counted]
    end_status = _end_semester_status(c, [t for t in counted if t.end_semester])
    survey = _survey_status(c)
    evidence = await _evidence(db, c) if with_evidence else {}
    outcomes = _outcome_rows(c, rules, _gather(counted), counted=counted, survey=survey, evidence=evidence)
    programme_outcomes = await _programme_rows(db, c, {o.outcome_id: o.final for o in outcomes})
    assessed = [o for o in outcomes if o.met is not None]
    return CourseAttainment(
        class_ref=await _class_ref(db, c),
        students=len(c.students),
        rules=rules_out(rules),
        method=rules.describe(),
        tests=_test_rows(c),
        outcomes=outcomes,
        programme_outcomes=programme_outcomes,
        end_semester=end_status,
        survey=survey,
        actions=await _actions(db, c),
        provisional=_provisional(c, end_status, survey, outcomes, programme_outcomes),
        outcomes_met=sum(bool(o.met) for o in assessed),
        outcomes_assessed=len(assessed),
    )


def _provisional(
    c: _Class,
    end: EndSemesterStatus,
    survey: SurveyStatus,
    outcomes: list[CoAttainmentOut],
    programme_outcomes: list[PoAttainmentOut],
) -> list[str]:
    """What still stands between these figures and the final ones, in the order a faculty would fix it."""
    internal_tests = [t for t in c.tests if t.counted and not t.end_semester]
    notes: list[str] = []
    if not c.outcomes:
        notes.append("This course has no course outcomes yet: add them in the course's Outcomes tab.")
    if not internal_tests:
        notes.append("No internal test is closed yet, so there is no direct attainment to show.")
    for test in c.tests:
        if test.closed and test.pending:
            notes.append(f"{test.code} is left out until its {test.pending} written answer(s) are marked.")
    untested = [o.code for o in outcomes if internal_tests and o.internal is None]
    if untested:
        notes.append(
            f"No question in the tests counted is tagged with {', '.join(untested)}: "
            "set one in a coming test, or tag the questions that already assess it."
        )
    if end.source == "none":
        notes.append("End-semester marks are not entered yet: direct attainment is from internal tests only.")
    elif end.source == "totals" and end.entered < len(c.students):
        notes.append(f"End-semester marks are entered for {end.entered} of {len(c.students)} students.")
    if survey.state == "not_opened":
        notes.append(
            "The course-exit survey has not been opened: the final figure is direct attainment only."
        )
    elif survey.responses < survey.needed:
        notes.append(
            f"The course-exit survey has {survey.responses} response(s); "
            f"its results are shown from {survey.needed}."
        )
    elif survey.state == "open":
        notes.append("The course-exit survey is still open: close it to fix the final figures.")
    if c.offering.programme_id is None:
        notes.append("This class isn't linked to a programme, so programme outcomes can't be shown.")
    elif c.outcomes and not any(po.mapped for po in programme_outcomes):
        notes.append("No CO is mapped to a programme outcome yet: fill the CO-PO matrix in the course.")
    return notes


# --- Faculty and admin ------------------------------------------------------------------------


async def course_attainment(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> CourseAttainment:
    offering = await access.ensure_teaches_offering(db, actor, offering_id)
    return await _compute(db, await _load(db, offering))


async def end_semester_sheet(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> EndSemesterSheet:
    offering = await access.ensure_teaches_offering(db, actor, offering_id)
    c = await _load(db, offering)
    marks = {m.student_id: m for m in c.end_marks}
    return EndSemesterSheet(
        max_marks=c.end_marks[0].max_marks if c.end_marks else None,
        rows=[
            EndSemesterRow(
                student_id=uid,
                roll_number=roll or "",
                full_name=name,
                marks=marks[uid].marks if uid in marks else None,
            )
            for uid, name, roll in c.students
        ],
    )


async def save_end_semester(
    db: AsyncSession, actor: Actor, offering_id: uuid.UUID, data: EndSemesterIn
) -> EndSemesterResult:
    offering = await access.ensure_teaches_offering(db, actor, offering_id)
    c = await _load(db, offering)
    by_roll = {(roll or "").strip().upper(): uid for uid, _, roll in c.students if roll}
    incoming: dict[uuid.UUID, float | None] = {}
    not_found: list[str] = []
    for row in data.rows:
        uid = by_roll.get(row.roll_number.strip().upper())
        if uid is None:
            not_found.append(row.roll_number)
        else:
            incoming[uid] = row.marks  # a roll number given twice: the last line wins
    existing = {m.student_id: m for m in c.end_marks}
    rolls = {uid: roll for uid, _, roll in c.students}
    after = {uid: m.marks for uid, m in existing.items()} | {
        uid: marks for uid, marks in incoming.items() if marks is not None
    }
    over = [
        f"{rolls[uid]} ({marks:g})"
        for uid, marks in after.items()
        if marks > data.max_marks and incoming.get(uid, marks) is not None
    ]
    if over:
        shown = ", ".join(over[:5]) + (f" and {len(over) - 5} more" if len(over) > 5 else "")
        raise BusinessRuleError(f"Marks above the maximum of {data.max_marks:g}: {shown}. Nothing was saved.")
    saved = cleared = 0
    for uid, marks in incoming.items():
        held = existing.get(uid)
        if marks is None:
            if held is not None:
                await db.delete(held)
                existing.pop(uid)
                cleared += 1
            continue
        if held is None:
            db.add(
                EndSemesterMark(
                    offering_id=offering.id,
                    student_id=uid,
                    marks=marks,
                    max_marks=data.max_marks,
                    entered_by=actor.id,
                )
            )
        else:
            held.marks, held.entered_by = marks, actor.id
        saved += 1
    for held in existing.values():
        held.max_marks = data.max_marks  # one paper, one maximum
    await db.flush()
    await record(
        db,
        actor,
        "offering.end_semester_marks_saved",
        "course_offering",
        offering.id,
        details={"saved": saved, "cleared": cleared, "max_marks": data.max_marks},
    )
    return EndSemesterResult(saved=saved, cleared=cleared, not_found=not_found)


async def set_survey(db: AsyncSession, actor: Actor, offering_id: uuid.UUID, *, open_: bool) -> SurveyStatus:
    offering = await access.ensure_teaches_offering(db, actor, offering_id)
    now = datetime.now(UTC)
    if open_:
        has_outcomes = await db.scalar(
            select(func.count())
            .select_from(CourseOutcome)
            .where(CourseOutcome.course_id == offering.course_id)
        )
        if not has_outcomes:
            raise BusinessRuleError("Add the course outcomes first: the survey asks about each one.")
        offering.exit_survey_opened_at = offering.exit_survey_opened_at or now
        offering.exit_survey_closed_at = None
    else:
        if offering.exit_survey_opened_at is None:
            raise BusinessRuleError("The survey hasn't been opened.")
        offering.exit_survey_closed_at = now
    await db.flush()
    await record(
        db,
        actor,
        "offering.exit_survey_opened" if open_ else "offering.exit_survey_closed",
        "course_offering",
        offering.id,
    )
    students = await db.scalar(
        select(func.count())
        .select_from(Enrolment)
        .where(Enrolment.offering_id == offering.id, Enrolment.status == EnrolmentStatus.ACTIVE)
    )
    responses = await db.scalar(
        select(func.count())
        .select_from(ExitSurveyResponse)
        .join(
            Enrolment,
            (Enrolment.student_id == ExitSurveyResponse.student_id)
            & (Enrolment.offering_id == ExitSurveyResponse.offering_id),
        )
        .where(ExitSurveyResponse.offering_id == offering.id, Enrolment.status == EnrolmentStatus.ACTIVE)
    )
    return SurveyStatus(
        state=_survey_state(offering),
        responses=responses or 0,
        needed=_survey_needed(students or 0),
        opened_at=offering.exit_survey_opened_at,
        closed_at=offering.exit_survey_closed_at,
    )


async def _outcome_in_course(
    db: AsyncSession, offering: CourseOffering, outcome_id: uuid.UUID | None
) -> None:
    if outcome_id is None:
        return
    co = await db.get(CourseOutcome, outcome_id)
    if co is None or co.course_id != offering.course_id:
        raise NotFoundError("Course outcome not found.")


def _today(institution: Institution | None) -> date:
    return datetime.now(ZoneInfo(institution.timezone if institution else "Asia/Kolkata")).date()


async def add_action(db: AsyncSession, actor: Actor, offering_id: uuid.UUID, data: ActionIn) -> ActionOut:
    offering = await access.ensure_teaches_offering(db, actor, offering_id)
    await _outcome_in_course(db, offering, data.outcome_id)
    done_on = data.done_on
    if data.status == ActionStatus.DONE and done_on is None:
        done_on = _today(await db.get(Institution, actor.institution_id))
    action = AttainmentAction(
        offering_id=offering.id,
        course_outcome_id=data.outcome_id,
        observation=data.observation,
        action=data.action,
        status=data.status,
        done_on=done_on if data.status == ActionStatus.DONE else None,
        created_by=actor.id,
    )
    db.add(action)
    await db.flush()
    await record(db, actor, "offering.attainment_action_added", "course_offering", offering.id)
    return await _action_out(db, action)


async def _owned_action(
    db: AsyncSession, actor: Actor, action_id: uuid.UUID
) -> tuple[AttainmentAction, CourseOffering]:
    action = await db.get(AttainmentAction, action_id)
    if action is None:
        raise NotFoundError("Action not found.")
    offering = await access.ensure_teaches_offering(db, actor, action.offering_id)
    return action, offering


async def update_action(db: AsyncSession, actor: Actor, action_id: uuid.UUID, data: ActionIn) -> ActionOut:
    action, offering = await _owned_action(db, actor, action_id)
    await _outcome_in_course(db, offering, data.outcome_id)
    action.course_outcome_id = data.outcome_id
    action.observation, action.action, action.status = data.observation, data.action, data.status
    if data.status == ActionStatus.DONE:
        action.done_on = (
            data.done_on or action.done_on or _today(await db.get(Institution, actor.institution_id))
        )
    else:
        action.done_on = None
    await db.flush()
    await record(db, actor, "offering.attainment_action_updated", "course_offering", offering.id)
    return await _action_out(db, action)


async def delete_action(db: AsyncSession, actor: Actor, action_id: uuid.UUID) -> None:
    action, offering = await _owned_action(db, actor, action_id)
    await db.execute(delete(AttainmentAction).where(AttainmentAction.id == action.id))
    await record(db, actor, "offering.attainment_action_removed", "course_offering", offering.id)


async def _action_out(db: AsyncSession, action: AttainmentAction) -> ActionOut:
    co = await db.get(CourseOutcome, action.course_outcome_id) if action.course_outcome_id else None
    author = await db.get(User, action.created_by) if action.created_by else None
    return ActionOut(
        id=action.id,
        outcome_id=action.course_outcome_id,
        outcome_code=co.code if co else None,
        observation=action.observation,
        action=action.action,
        status=action.status,
        done_on=action.done_on,
        author_name=author.full_name if author else None,
        created_at=action.created_at,
    )


# --- Students: the course-exit survey ---------------------------------------------------------


async def my_surveys(db: AsyncSession, actor: Actor) -> list[MySurvey]:
    rows = (
        await db.execute(
            select(CourseOffering, Course)
            .join(Course, Course.id == CourseOffering.course_id)
            .join(Enrolment, Enrolment.offering_id == CourseOffering.id)
            .where(
                Enrolment.student_id == actor.id,
                Enrolment.status == EnrolmentStatus.ACTIVE,
                CourseOffering.exit_survey_opened_at.is_not(None),
                CourseOffering.exit_survey_closed_at.is_(None),
            )
            .order_by(Course.code)
        )
    ).all()
    out: list[MySurvey] = []
    for offering, course in rows:
        outcomes = sorted(
            await db.scalars(select(CourseOutcome).where(CourseOutcome.course_id == course.id)),
            key=lambda co: natural(co.code),
        )
        mine = await db.scalar(
            select(ExitSurveyResponse).where(
                ExitSurveyResponse.offering_id == offering.id, ExitSurveyResponse.student_id == actor.id
            )
        )
        faculty = await db.get(User, offering.faculty_id)
        known = {str(co.id) for co in outcomes}
        out.append(
            MySurvey(
                offering_id=offering.id,
                course_code=course.code,
                course_title=course.title,
                faculty_name=faculty.full_name if faculty else "",
                outcomes=[SurveyOutcome(id=co.id, code=co.code, statement=co.statement) for co in outcomes],
                answered=mine is not None,
                ratings={
                    uuid.UUID(k): int(v) for k, v in (mine.ratings if mine else {}).items() if k in known
                },
            )
        )
    return out


async def answer_survey(
    db: AsyncSession, actor: Actor, offering_id: uuid.UUID, data: SurveyResponseIn
) -> None:
    offering = await access.get_offering_for_actor(db, actor, offering_id)
    if _survey_state(offering) != "open":
        raise BusinessRuleError("This survey isn't open.")
    outcomes = {
        co.id
        for co in await db.scalars(select(CourseOutcome).where(CourseOutcome.course_id == offering.course_id))
    }
    if set(data.ratings) != outcomes:
        raise BusinessRuleError("Please rate every course outcome, and only this course's outcomes.")
    ratings = {str(co): rating for co, rating in data.ratings.items()}
    mine = await db.scalar(
        select(ExitSurveyResponse).where(
            ExitSurveyResponse.offering_id == offering.id, ExitSurveyResponse.student_id == actor.id
        )
    )
    if mine is None:
        db.add(ExitSurveyResponse(offering_id=offering.id, student_id=actor.id, ratings=ratings))
    else:
        mine.ratings = ratings  # a student may change their mind while the survey is open
    await db.flush()
    # The audit trail records that a response was given, never the ratings.
    await record(db, actor, "exit_survey.answered", "course_offering", offering.id)


# --- Institute roll-up -------------------------------------------------------------------------


async def institution_attainment(db: AsyncSession, actor: Actor) -> InstitutionAttainment:
    rules = await rules_for(db, actor.institution_id)
    offerings = list(
        await db.scalars(
            select(CourseOffering)
            .join(Course, Course.id == CourseOffering.course_id)
            .where(Course.institution_id == actor.institution_id)
            .order_by(Course.code, CourseOffering.section)
        )
    )
    classes: list[ClassSummary] = []
    per_programme: dict[uuid.UUID, dict[str, list[float | None]]] = {}
    titles: dict[uuid.UUID, dict[str, str]] = {}
    for offering in offerings:
        report = await _compute(db, await _load(db, offering), with_evidence=False)
        assessed = [o for o in report.outcomes if o.final is not None]
        lowest = min(assessed, key=lambda o: o.final or 0.0, default=None)
        classes.append(
            ClassSummary(
                offering_id=offering.id,
                course_code=report.class_ref.course_code,
                course_title=report.class_ref.course_title,
                section=report.class_ref.section,
                term_name=report.class_ref.term_name,
                faculty_name=report.class_ref.faculty_name,
                programme_code=report.class_ref.programme_code,
                students=report.students,
                outcomes_total=len(report.outcomes),
                outcomes_assessed=report.outcomes_assessed,
                outcomes_met=report.outcomes_met,
                lowest_code=lowest.code if lowest else None,
                lowest_final=lowest.final if lowest else None,
                provisional=bool(report.provisional),
                actions_done=sum(a.status == ActionStatus.DONE for a in report.actions),
                actions_planned=sum(a.status == ActionStatus.PLANNED for a in report.actions),
            )
        )
        if offering.programme_id:
            bucket = per_programme.setdefault(offering.programme_id, {})
            names = titles.setdefault(offering.programme_id, {})
            for po in report.programme_outcomes:
                bucket.setdefault(po.code, []).append(po.attainment)
                names[po.code] = po.title
    programmes: list[ProgrammeSummary] = []
    for programme in await db.scalars(
        select(Programme).where(Programme.institution_id == actor.institution_id).order_by(Programme.code)
    ):
        bucket = per_programme.get(programme.id, {})
        if not bucket:
            for outcome in await db.scalars(
                select(ProgrammeOutcome).where(ProgrammeOutcome.programme_id == programme.id)
            ):
                bucket[outcome.code] = []
                titles.setdefault(programme.id, {})[outcome.code] = outcome.title
        programmes.append(
            ProgrammeSummary(
                programme_id=programme.id,
                code=programme.code,
                name=programme.name,
                outcomes=[
                    ProgrammeOutcomeSummary(
                        code=code,
                        title=titles[programme.id][code],
                        attainment=calc.mean(values),
                        courses=sum(v is not None for v in values),
                    )
                    for code, values in sorted(bucket.items(), key=lambda kv: natural(kv[0]))
                ],
            )
        )
    return InstitutionAttainment(
        rules=rules_out(rules), method=rules.describe(), programmes=programmes, classes=classes
    )


# --- Download -----------------------------------------------------------------------------------


def _level(p: PartOut | None) -> list[str]:
    return [fmt(p.attained_pct), str(p.level)] if p else ["", ""]


async def attainment_sheet(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> CsvFile:
    """The course attainment sheet for the course file: CO table, PO table, tests counted, actions."""
    report = await course_attainment(db, actor, offering_id)
    ref = report.class_ref
    counted = [t for t in report.tests if t.counted and t.role == "internal"]
    rows: list[list[str]] = [
        [f"{ref.course_code} {ref.course_title}", f"Section {ref.section}", ref.term_name, ref.faculty_name],
        [report.method],
        *([[note] for note in report.provisional]),
        [],
        [
            "CO",
            "Statement",
            *[f"{t.code} % attaining" for t in counted],
            "Internal % attaining",
            "Internal level",
            "End-semester % attaining",
            "End-semester level",
            "Direct",
            "Survey % agreeing",
            "Survey level",
            "Final",
            "Target",
            "Status",
        ],
    ]
    for o in report.outcomes:
        by_test = {t.assessment_id: t for t in o.tests}
        rows.append(
            [
                o.code,
                o.statement,
                *[
                    fmt(by_test[t.assessment_id].attained_pct) if t.assessment_id in by_test else ""
                    for t in counted
                ],
                *_level(o.internal),
                *_level(o.end_semester),
                fmt(o.direct),
                *_level(o.survey),
                fmt(o.final),
                fmt(o.target),
                "Not assessed" if o.met is None else "Attained" if o.met else "Below target",
            ]
        )
    if report.programme_outcomes:
        rows += [[], ["PO", "Title", "Mapped COs (strength)", "Attainment from this course"]]
        rows += [
            [
                po.code,
                po.title,
                ", ".join(f"{m.code} ({m.strength})" for m in po.mapped) or "not mapped",
                fmt(po.attainment),
            ]
            for po in report.programme_outcomes
        ]
    rows += [[], ["Test", "Title", "Date", "Students", "Out of", "Average %", "Counted"]]
    rows += [
        [
            t.code,
            t.title,
            t.held_on.isoformat() if t.held_on else "",
            str(t.students_sat),
            fmt(t.max_marks),
            fmt(t.average_pct),
            "Yes" if t.counted else (t.reason or "No"),
        ]
        for t in report.tests
    ]
    if report.actions:
        rows += [[], ["CO", "What the results showed", "Action", "Status", "Date"]]
        rows += [
            [
                a.outcome_code or "Course",
                a.observation,
                a.action,
                "Done" if a.status == ActionStatus.DONE else "Planned",
                a.done_on.isoformat() if a.done_on else "",
            ]
            for a in report.actions
        ]
    await record(db, actor, "offering.attainment_exported", "course_offering", offering_id)
    name = re.sub(r"[^A-Za-z0-9-]+", "-", f"{ref.course_code}-{ref.section}").strip("-") or "course"
    return CsvFile(f"{name}-attainment.csv", csv_text(rows))
