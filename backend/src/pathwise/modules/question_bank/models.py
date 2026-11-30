"""Question bank: questions with their assessment profile, and answer options."""

from __future__ import annotations

import enum
import uuid
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class QuestionType(enum.StrEnum):
    MCQ_SINGLE = "mcq_single"
    MCQ_MULTI = "mcq_multi"
    NUMERIC = "numeric"
    SHORT_ANSWER = "short_answer"  # matched against accepted answers, else marked by faculty
    TRUE_FALSE = "true_false"
    ASSERTION_REASON = "assertion_reason"  # CBSE/NEET style: Assertion (A) and Reason (R), four fixed options
    LONG_ANSWER = "long_answer"  # descriptive / derivation / essay, marked by faculty against a rubric


class Difficulty(enum.StrEnum):
    EASY = "easy"
    MEDIUM = "medium"
    HARD = "hard"


class CognitiveDemand(enum.StrEnum):
    """Whether the item tests recall/understanding (concept) or multi-step use (application)."""

    CONCEPT = "concept"
    APPLICATION = "application"


class QuestionSource(enum.StrEnum):
    FACULTY = "faculty"
    AI_GENERATED = "ai_generated"  # reserved for the AI phase
    IMPORTED = "imported"


class QuestionStatus(enum.StrEnum):
    DRAFT = "draft"
    IN_REVIEW = "in_review"
    APPROVED = "approved"
    RETIRED = "retired"


OPTION_TYPES = frozenset(
    {QuestionType.MCQ_SINGLE, QuestionType.MCQ_MULTI, QuestionType.TRUE_FALSE, QuestionType.ASSERTION_REASON}
)
# Answered in the student's own words; faculty mark them (short answers may also auto-match).
WRITTEN_TYPES = frozenset({QuestionType.SHORT_ANSWER, QuestionType.LONG_ANSWER})


class Question(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "questions"
    __table_args__ = (
        CheckConstraint("expected_time_seconds BETWEEN 10 AND 3600", name="expected_time_range"),
        CheckConstraint("bloom_level BETWEEN 1 AND 6", name="bloom_level_range"),
        CheckConstraint("default_marks > 0", name="positive_marks"),
    )

    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    topic_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("topics.id", ondelete="RESTRICT"), index=True)
    course_outcome_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("course_outcomes.id", ondelete="SET NULL"), index=True
    )
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))

    question_type: Mapped[QuestionType] = mapped_column(str_enum(QuestionType, "question_type"))
    stem: Mapped[str] = mapped_column(Text)
    explanation: Mapped[str | None] = mapped_column(Text)  # worked solution shown after release

    # Assessment profile — the metadata that makes post-assessment analysis meaningful
    difficulty: Mapped[Difficulty] = mapped_column(str_enum(Difficulty, "difficulty"))
    cognitive_demand: Mapped[CognitiveDemand] = mapped_column(str_enum(CognitiveDemand, "cognitive_demand"))
    bloom_level: Mapped[int] = mapped_column(SmallInteger)
    expected_time_seconds: Mapped[int] = mapped_column(Integer)
    skills: Mapped[list[str]] = mapped_column(ARRAY(String(64)), default=list)
    default_marks: Mapped[float] = mapped_column(Float, default=1)

    # Numeric answers
    numeric_answer: Mapped[float | None] = mapped_column(Float)
    numeric_tolerance: Mapped[float | None] = mapped_column(Float)
    answer_unit: Mapped[str | None] = mapped_column(String(32))
    # Written answers. Rubric items: {id, label, points, kind: "criterion" | "error"}. Criteria earn
    # points; errors are common mistakes the marker ticks (optionally deducting points). Error labels
    # are to written answers what distractor rationales are to MCQs: the engine finds recurring ones.
    rubric: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default="[]")
    accepted_answers: Mapped[list[str]] = mapped_column(ARRAY(String(200)), default=list, server_default="{}")
    word_limit: Mapped[int | None] = mapped_column(Integer)

    source: Mapped[QuestionSource] = mapped_column(
        str_enum(QuestionSource, "question_source"), default=QuestionSource.FACULTY
    )
    status: Mapped[QuestionStatus] = mapped_column(
        str_enum(QuestionStatus, "question_status"), default=QuestionStatus.DRAFT, index=True
    )
    version: Mapped[int] = mapped_column(Integer, default=1)

    options: Mapped[list[QuestionOption]] = relationship(
        back_populates="question",
        order_by="QuestionOption.label",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class QuestionOption(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "question_options"
    __table_args__ = (UniqueConstraint("question_id", "label"),)

    question_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(4))  # A, B, C, D
    body: Mapped[str] = mapped_column(Text)
    is_correct: Mapped[bool] = mapped_column(Boolean, default=False)
    # Why a student might pick this distractor (e.g. "ignores mole ratio"). Powers distractor analysis.
    distractor_rationale: Mapped[str | None] = mapped_column(String(255))

    question: Mapped[Question] = relationship(back_populates="options")
