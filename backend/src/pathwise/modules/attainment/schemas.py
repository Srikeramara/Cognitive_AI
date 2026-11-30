from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal, Self

from pydantic import Field, model_validator

from pathwise.core.schemas import ApiModel
from pathwise.modules.attainment.models import ActionStatus


class AttainmentRules(ApiModel):
    """How the institute calculates attainment. Printed on every sheet."""

    target_score_pct: int = Field(
        default=60, ge=30, le=90, description="A student attains a CO at this share of its marks"
    )
    level_cutoffs_pct: list[int] = Field(
        default_factory=lambda: [50, 60, 70],
        min_length=3,
        max_length=3,
        description="Share of students attaining for level 1, 2 and 3",
    )
    internal_weight_pct: int = Field(
        default=40, ge=0, le=100, description="Internal tests' share of direct attainment"
    )
    direct_weight_pct: int = Field(
        default=80, ge=50, le=100, description="Direct attainment's share of the final figure"
    )
    target_level: float = Field(default=2.0, ge=0.5, le=3.0, description="A CO is met at this level")

    @model_validator(mode="after")
    def _ascending(self) -> Self:
        c = self.level_cutoffs_pct
        if not (10 <= c[0] < c[1] < c[2] <= 100):
            raise ValueError("level cut-offs must rise from level 1 to level 3, between 10 and 100")
        return self


class PartOut(ApiModel):
    students: int
    attained_pct: float
    level: int


class TestAttainment(ApiModel):
    assessment_id: uuid.UUID
    code: str
    students: int
    attained_pct: float
    level: int


class EvidenceOut(ApiModel):
    """Something a test showed about this CO, with the engine's suggested response."""

    assessment_code: str
    finding: str
    students: int
    questions: str
    suggestion: str | None


class CoAttainmentOut(ApiModel):
    outcome_id: uuid.UUID
    code: str
    statement: str
    bloom_level: int
    marks_set: float  # across the internal tests counted
    tests: list[TestAttainment]
    internal: PartOut | None
    end_semester: PartOut | None
    direct: float | None
    survey: PartOut | None
    final: float | None
    target: float
    met: bool | None  # None: not assessed yet
    evidence: list[EvidenceOut]


class MappedOutcome(ApiModel):
    code: str
    strength: int


class PoAttainmentOut(ApiModel):
    outcome_id: uuid.UUID
    code: str
    title: str
    mapped: list[MappedOutcome]
    attainment: float | None


class CountedTest(ApiModel):
    assessment_id: uuid.UUID
    code: str
    title: str
    assessment_type: str
    delivery: str
    held_on: date | None
    role: Literal["internal", "end_semester"]
    counted: bool
    reason: str | None  # why it isn't counted yet
    students_sat: int
    max_marks: float
    average_pct: float | None
    pending_marking: int


class EndSemesterStatus(ApiModel):
    source: Literal["none", "totals", "question_wise"]
    entered: int
    max_marks: float | None
    average_pct: float | None


class SurveyStatus(ApiModel):
    state: Literal["not_opened", "open", "closed"]
    responses: int
    needed: int  # results stay hidden below this many responses, so no one can be singled out
    opened_at: datetime | None
    closed_at: datetime | None


class ActionIn(ApiModel):
    outcome_id: uuid.UUID | None = None
    observation: str = Field(min_length=5, max_length=1000)
    action: str = Field(min_length=5, max_length=1000)
    status: ActionStatus = ActionStatus.PLANNED
    done_on: date | None = None


class ActionOut(ApiModel):
    id: uuid.UUID
    outcome_id: uuid.UUID | None
    outcome_code: str | None
    observation: str
    action: str
    status: ActionStatus
    done_on: date | None
    author_name: str | None
    created_at: datetime


class ClassRef(ApiModel):
    offering_id: uuid.UUID
    course_id: uuid.UUID
    course_code: str
    course_title: str
    ltpc: str
    term_name: str
    academic_year: str
    section: str
    faculty_name: str
    programme_id: uuid.UUID | None
    programme_code: str | None
    programme_name: str | None
    institution_name: str


class CourseAttainment(ApiModel):
    """Everything the course file says about attainment for one class."""

    class_ref: ClassRef
    students: int
    rules: AttainmentRules
    method: str
    tests: list[CountedTest]
    outcomes: list[CoAttainmentOut]
    programme_outcomes: list[PoAttainmentOut]
    end_semester: EndSemesterStatus
    survey: SurveyStatus
    actions: list[ActionOut]
    provisional: list[str]  # what is still missing, in plain words; empty when the figures are final
    outcomes_met: int
    outcomes_assessed: int


class EndSemesterRow(ApiModel):
    student_id: uuid.UUID
    roll_number: str
    full_name: str
    marks: float | None


class EndSemesterSheet(ApiModel):
    max_marks: float | None
    rows: list[EndSemesterRow]


class EndSemesterEntry(ApiModel):
    roll_number: str = Field(min_length=1, max_length=32)
    marks: float | None = Field(default=None, ge=0, description="Empty clears the student's marks")


class EndSemesterIn(ApiModel):
    max_marks: float = Field(gt=0, le=1000)
    rows: list[EndSemesterEntry] = Field(min_length=1, max_length=1000)


class EndSemesterResult(ApiModel):
    saved: int
    cleared: int
    not_found: list[str]


class SurveyOutcome(ApiModel):
    id: uuid.UUID
    code: str
    statement: str


class MySurvey(ApiModel):
    offering_id: uuid.UUID
    course_code: str
    course_title: str
    faculty_name: str
    outcomes: list[SurveyOutcome]
    answered: bool
    ratings: dict[uuid.UUID, int]


class SurveyResponseIn(ApiModel):
    ratings: dict[uuid.UUID, int] = Field(min_length=1)

    @model_validator(mode="after")
    def _scale(self) -> Self:
        if any(not 1 <= r <= 5 for r in self.ratings.values()):
            raise ValueError("each rating must be from 1 (strongly disagree) to 5 (strongly agree)")
        return self


class ProgrammeOutcomeSummary(ApiModel):
    code: str
    title: str
    attainment: float | None
    courses: int  # how many classes contribute a figure


class ProgrammeSummary(ApiModel):
    programme_id: uuid.UUID
    code: str
    name: str
    outcomes: list[ProgrammeOutcomeSummary]


class ClassSummary(ApiModel):
    offering_id: uuid.UUID
    course_code: str
    course_title: str
    section: str
    term_name: str
    faculty_name: str
    programme_code: str | None
    students: int
    outcomes_total: int
    outcomes_assessed: int
    outcomes_met: int
    lowest_code: str | None
    lowest_final: float | None
    provisional: bool
    actions_done: int
    actions_planned: int


class InstitutionAttainment(ApiModel):
    rules: AttainmentRules
    method: str
    programmes: list[ProgrammeSummary]
    classes: list[ClassSummary]
