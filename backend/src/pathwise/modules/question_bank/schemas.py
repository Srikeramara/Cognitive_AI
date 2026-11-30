from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal, Self

from pydantic import Field, model_validator

from pathwise.core.schemas import ApiModel
from pathwise.modules.question_bank.models import (
    OPTION_TYPES,
    WRITTEN_TYPES,
    CognitiveDemand,
    Difficulty,
    QuestionSource,
    QuestionStatus,
    QuestionType,
)


class OptionIn(ApiModel):
    label: str = Field(pattern=r"^[A-H]$")
    body: str = Field(min_length=1, max_length=2000)
    is_correct: bool = False
    distractor_rationale: str | None = Field(default=None, max_length=255)


class OptionOut(OptionIn):
    id: uuid.UUID


class RubricItem(ApiModel):
    """One line of a marking scheme for a written answer."""

    id: str = Field(pattern=r"^[a-z0-9_-]{1,24}$", examples=["c1", "e-units"])
    label: str = Field(
        min_length=2, max_length=200, examples=["States Le Chatelier's principle", "Missing units"]
    )
    kind: Literal["criterion", "error"] = Field(
        description="criterion: earns its points when met. error: a common mistake the marker ticks"
    )
    points: float = Field(
        ge=0, le=100, description="Criterion: points earned. Error: points deducted (may be 0)"
    )


class _QuestionFields(ApiModel):
    topic_id: uuid.UUID
    course_outcome_id: uuid.UUID | None = None
    question_type: QuestionType
    stem: str = Field(min_length=5, max_length=10_000)
    explanation: str | None = Field(default=None, max_length=10_000)
    difficulty: Difficulty
    cognitive_demand: CognitiveDemand
    bloom_level: int = Field(ge=1, le=6)
    expected_time_seconds: int = Field(ge=10, le=3600)
    skills: list[str] = Field(default_factory=list, max_length=10)
    default_marks: float = Field(default=1, gt=0, le=100)
    numeric_answer: float | None = None
    numeric_tolerance: float | None = Field(default=None, ge=0)
    answer_unit: str | None = Field(default=None, max_length=32)
    options: list[OptionIn] = Field(default_factory=list, max_length=8)
    rubric: list[RubricItem] = Field(default_factory=list, max_length=20)
    accepted_answers: list[str] = Field(
        default_factory=list,
        max_length=20,
        description="Short answers that are marked right automatically (case and spacing don't matter)",
    )
    word_limit: int | None = Field(default=None, ge=5, le=5000)

    @model_validator(mode="after")
    def _answer_shape(self) -> Self:
        t = self.question_type
        correct = sum(o.is_correct for o in self.options)
        labels = [o.label for o in self.options]
        if len(labels) != len(set(labels)):
            raise ValueError("Option labels must be unique")
        if t in OPTION_TYPES:
            if len(self.options) < 2:
                raise ValueError("Multiple-choice questions need at least two options")
            if (
                t in {QuestionType.MCQ_SINGLE, QuestionType.TRUE_FALSE, QuestionType.ASSERTION_REASON}
                and correct != 1
            ):
                raise ValueError("This question type needs exactly one correct option")
            if t == QuestionType.MCQ_MULTI and correct < 1:
                raise ValueError("Multi-correct MCQs need at least one correct option")
            if t == QuestionType.TRUE_FALSE and len(self.options) != 2:
                raise ValueError("True/false questions have exactly two options")
            if t == QuestionType.ASSERTION_REASON and len(self.options) != 4:
                raise ValueError("Assertion–reason questions have the four standard options")
        elif self.options:
            raise ValueError("Only multiple-choice questions have options")
        if t == QuestionType.NUMERIC and self.numeric_answer is None:
            raise ValueError("Numeric questions need numeric_answer")
        if self.rubric and t not in WRITTEN_TYPES:
            raise ValueError("Only written answers (short or long) have a marking rubric")
        if self.accepted_answers and t != QuestionType.SHORT_ANSWER:
            raise ValueError("Only short answers have accepted answers")
        if self.word_limit is not None and t not in WRITTEN_TYPES:
            raise ValueError("Only written answers have a word limit")
        ids = [r.id for r in self.rubric]
        if len(ids) != len(set(ids)):
            raise ValueError("Rubric item ids must be unique")
        criteria = [r for r in self.rubric if r.kind == "criterion"]
        if any(r.points <= 0 for r in criteria):
            raise ValueError("Each rubric criterion must be worth some points")
        # Long answers: a rubric is encouraged (the editor asks for one), not required. Paper exams are
        # often marked question-wise without one.
        if self.rubric and not criteria:
            raise ValueError("A rubric needs at least one criterion")
        self.accepted_answers = [a.strip() for a in self.accepted_answers if a.strip()]
        return self


class QuestionCreate(_QuestionFields):
    course_id: uuid.UUID


class QuestionUpdate(_QuestionFields):
    """Full replacement of the editable fields; bumps the version."""


class QuestionOut(ApiModel):
    id: uuid.UUID
    course_id: uuid.UUID
    topic_id: uuid.UUID
    course_outcome_id: uuid.UUID | None
    author_id: uuid.UUID
    question_type: QuestionType
    stem: str
    explanation: str | None
    difficulty: Difficulty
    cognitive_demand: CognitiveDemand
    bloom_level: int
    expected_time_seconds: int
    skills: list[str]
    default_marks: float
    numeric_answer: float | None
    numeric_tolerance: float | None
    answer_unit: str | None
    rubric: list[RubricItem]
    accepted_answers: list[str]
    word_limit: int | None
    source: QuestionSource
    status: QuestionStatus
    version: int
    options: list[OptionOut]
    created_at: datetime
    updated_at: datetime


class QuestionStatusChange(ApiModel):
    status: QuestionStatus
