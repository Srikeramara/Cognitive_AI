from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Self

from pydantic import Field, model_validator

from pathwise.core.schemas import ApiModel
from pathwise.modules.assessments.models import (
    AssessmentDelivery,
    AssessmentStatus,
    AssessmentType,
    InsightReleasePolicy,
)
from pathwise.modules.question_bank.models import CognitiveDemand, Difficulty, QuestionType


class _AssessmentFields(ApiModel):
    title: str = Field(min_length=3, max_length=200, examples=["Mid-Semester Examination 1"])
    short_code: str | None = Field(default=None, max_length=16, examples=["MSE-1"])
    assessment_type: AssessmentType
    instructions: str | None = Field(default=None, max_length=4000)
    duration_minutes: int = Field(ge=1, le=600)
    opens_at: datetime | None = None
    closes_at: datetime | None = None
    max_attempts: int = Field(default=1, ge=1, le=10)
    multi_correct_partial: bool = Field(
        default=False, description="JEE Advanced style partial credit on multi-correct questions"
    )
    delivery: AssessmentDelivery = Field(
        default=AssessmentDelivery.ONLINE,
        description="online: taken in Pathwise. paper: written on paper, faculty enter question-wise marks",
    )
    shuffle_items: bool = True
    shuffle_options: bool = True
    allow_back_navigation: bool = True
    confidence_rating_enabled: bool = True
    insight_release_policy: InsightReleasePolicy = InsightReleasePolicy.AFTER_RESULTS
    blueprint: dict[str, Any] = Field(
        default_factory=dict,
        examples=[
            {"difficulty_mix": {"easy": 0.3, "medium": 0.5, "hard": 0.2}, "min_application_share": 0.3}
        ],
    )

    @model_validator(mode="after")
    def _window(self) -> Self:
        if self.opens_at and self.closes_at and self.closes_at <= self.opens_at:
            raise ValueError("closes_at must be after opens_at")
        return self


class AssessmentCreate(_AssessmentFields):
    offering_id: uuid.UUID


class AssessmentUpdate(_AssessmentFields):
    pass


class ItemIn(ApiModel):
    question_id: uuid.UUID
    marks: float | None = Field(
        default=None, gt=0, le=100, description="Defaults to the question's default marks"
    )
    negative_marks: float = Field(
        default=0, ge=0, le=100, description="Lost for a wrong answer to an objective question (0 = none)"
    )
    choice_group: str | None = Field(
        default=None,
        max_length=16,
        pattern=r"^[A-Za-z0-9 ._-]+$",
        description="Items with the same group are alternatives (answer 11(a) OR 11(b)); the best counts",
    )


class ItemsReplace(ApiModel):
    items: list[ItemIn] = Field(max_length=200, description="An empty list clears a draft paper")


class ItemOut(ApiModel):
    id: uuid.UUID
    question_id: uuid.UUID
    position: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    marks: float
    negative_marks: float
    choice_group: str | None
    question_version: int
    topic_id: uuid.UUID
    question_type: QuestionType
    course_outcome_id: uuid.UUID | None
    difficulty: Difficulty
    cognitive_demand: CognitiveDemand
    expected_time_seconds: int
    stem_preview: str


class AssessmentOut(ApiModel):
    id: uuid.UUID
    offering_id: uuid.UUID
    title: str
    short_code: str | None
    assessment_type: AssessmentType
    status: AssessmentStatus
    instructions: str | None
    duration_minutes: int
    opens_at: datetime | None
    closes_at: datetime | None
    max_attempts: int
    multi_correct_partial: bool
    delivery: AssessmentDelivery
    shuffle_items: bool
    shuffle_options: bool
    allow_back_navigation: bool
    confidence_rating_enabled: bool
    insight_release_policy: InsightReleasePolicy
    blueprint: dict[str, Any]
    published_at: datetime | None
    results_released_at: datetime | None
    analysed_at: datetime | None
    created_at: datetime
    pending_marking: int = Field(default=0, description="Written answers still to mark (staff lists only)")
    pending_revaluations: int = Field(
        default=0, description="Revaluation requests awaiting a reply (staff lists only)"
    )


class AssessmentDetail(AssessmentOut):
    items: list[ItemOut]
    total_marks: float


class CoverageCell(ApiModel):
    unit_sequence: int
    unit_title: str
    easy: int = 0
    medium: int = 0
    hard: int = 0
    total: int = 0


class BlueprintCheck(ApiModel):
    item_count: int
    total_marks: float
    expected_minutes: float
    duration_minutes: int
    coverage: list[CoverageCell]
    difficulty_mix: dict[str, float]
    application_share: float
    outcomes_covered: list[str]
    outcomes_missing: list[str]
    warnings: list[str]


# --- Printable question paper ------------------------------------------------------------------


class PrintOption(ApiModel):
    label: str
    body: str
    is_correct: bool | None = Field(default=None, description="Only in the marking scheme")


class PrintRubricLine(ApiModel):
    label: str
    kind: str
    marks: float = Field(description="The line's points scaled to this question's marks")


class PrintItem(ApiModel):
    label: str = Field(description='As printed: "5", or "5(a)" for an either/or alternative')
    choice_group: str | None
    marks: float
    negative_marks: float
    question_type: QuestionType
    stem: str
    options: list[PrintOption]
    word_limit: int | None
    course_outcome: str | None = Field(description="CO code, printed in the CO column")
    bloom_level: int = Field(description="Bloom's level 1-6, printed as BTL/K level")
    # Marking scheme only
    answer: str | None = None
    accepted_answers: list[str] = Field(default_factory=list)
    rubric: list[PrintRubricLine] = Field(default_factory=list)
    explanation: str | None = None


class PrintablePaper(ApiModel):
    assessment_id: uuid.UUID
    institution: str
    affiliating_university: str | None
    course_code: str
    course_title: str
    term: str | None
    section: str
    title: str
    short_code: str | None
    assessment_type: AssessmentType
    delivery: AssessmentDelivery
    exam_date: datetime | None
    duration_minutes: int
    max_marks: float
    instructions: str | None
    scheme: bool = Field(description="True when this is the marking scheme (answers included)")
    items: list[PrintItem]
