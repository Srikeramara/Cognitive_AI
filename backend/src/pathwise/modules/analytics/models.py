"""Persisted results of the cognitive analytics engine, and private faculty mentoring notes."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class LearningPattern(enum.StrEnum):
    FLUENT = "fluent"
    CORRECT_BUT_SLOW = "correct_but_slow"
    FAST_BUT_ERROR_PRONE = "fast_but_error_prone"
    SLOW_AND_INCORRECT = "slow_and_incorrect"
    LOW_EFFORT = "low_effort"  # most answers were rapid guesses: marks don't reflect knowledge
    INSUFFICIENT_DATA = "insufficient_data"


class InsightFeedback(enum.StrEnum):
    MATCHES = "matches"
    PARTLY = "partly"
    DOES_NOT_FIT = "does_not_fit"


class ItemStatistic(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Classical item analysis for one assessment item (difficulty index, discrimination, timing)."""

    __tablename__ = "item_statistics"
    __table_args__ = (UniqueConstraint("item_id"),)

    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assessment_items.id", ondelete="CASCADE"))
    responses_count: Mapped[int] = mapped_column(Integer)
    difficulty_index: Mapped[float | None] = mapped_column(Float)  # p-value: proportion correct
    discrimination_index: Mapped[float | None] = mapped_column(Float)  # upper 27% − lower 27%
    median_time_ratio: Mapped[float | None] = mapped_column(
        Float
    )  # time spent / expected (accommodation-adjusted)
    option_distribution: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    flags: Mapped[list[str]] = mapped_column(ARRAY(String(48)), default=list)
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    engine_version: Mapped[str] = mapped_column(String(32))


class StudentInsight(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Evidence-based indicators for one attempt. Framed as hypotheses for faculty review, not diagnoses."""

    __tablename__ = "student_insights"
    __table_args__ = (UniqueConstraint("attempt_id"),)

    attempt_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"))
    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)

    pattern: Mapped[LearningPattern] = mapped_column(
        str_enum(LearningPattern, "learning_pattern"), index=True
    )
    accuracy: Mapped[float | None] = mapped_column(Float)
    time_ratio: Mapped[float | None] = mapped_column(Float)
    baseline_time_ratio: Mapped[float | None] = mapped_column(Float)  # student's own earlier attempts
    # topic/CO breakdowns, strengths, focus areas, confidence calibration, supporting evidence
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    summary_for_student: Mapped[str] = mapped_column(Text)
    summary_for_faculty: Mapped[str] = mapped_column(Text)
    engine_version: Mapped[str] = mapped_column(String(32))
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    faculty_feedback: Mapped[InsightFeedback | None] = mapped_column(
        str_enum(InsightFeedback, "insight_feedback")
    )
    faculty_feedback_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    faculty_feedback_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    student_flagged_inaccurate: Mapped[bool] = mapped_column(default=False)


class MentoringNote(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Private faculty notes about a student. Never shown to students or fed to AI without consent."""

    __tablename__ = "mentoring_notes"

    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    offering_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="SET NULL")
    )
    body: Mapped[str] = mapped_column(Text)


class AssessmentReport(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Class-level analysis for one assessment: teaching moves, re-teach groups, test and item quality."""

    __tablename__ = "assessment_reports"
    __table_args__ = (UniqueConstraint("assessment_id"),)

    assessment_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assessments.id", ondelete="CASCADE"))
    engine_version: Mapped[str] = mapped_column(String(32))
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    report: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)


class AiGenerationStatus(enum.StrEnum):
    GENERATED = "generated"
    REJECTED_BY_GUARD = "rejected_by_guard"  # template used instead
    BUDGET_EXCEEDED = "budget_exceeded"
    PROVIDER_ERROR = "provider_error"


class AiGeneration(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Every AI call (or refusal) with its packet hash and token usage. Doubles as the output cache."""

    __tablename__ = "ai_generations"
    __table_args__ = (UniqueConstraint("scope", "packet_hash", "model"),)

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    scope: Mapped[str] = mapped_column(String(32))  # student_narrative | class_briefing | misconception_note
    subject_id: Mapped[uuid.UUID | None] = mapped_column()
    packet_hash: Mapped[str] = mapped_column(String(64))
    provider: Mapped[str] = mapped_column(String(32))
    model: Mapped[str] = mapped_column(String(64))
    status: Mapped[AiGenerationStatus] = mapped_column(str_enum(AiGenerationStatus, "ai_generation_status"))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
