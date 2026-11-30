"""Assessments (unit tests, mid-semester / end-semester exams, quizzes, assignments) and their items."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class AssessmentType(enum.StrEnum):
    UNIT_TEST = "unit_test"
    QUIZ = "quiz"
    MID_SEMESTER = "mid_semester"
    END_SEMESTER = "end_semester"
    ASSIGNMENT = "assignment"
    PRACTICE = "practice"  # ungraded


class AssessmentDelivery(enum.StrEnum):
    ONLINE = "online"  # students take it in Pathwise
    PAPER = "paper"  # written on paper; faculty enter question-wise marks (most college internals)


class AssessmentStatus(enum.StrEnum):
    DRAFT = "draft"
    PUBLISHED = "published"  # scheduled; students can start between opens_at and closes_at
    CLOSED = "closed"  # window over, analysis can run
    RESULTS_RELEASED = "results_released"  # marks and student-facing insights visible


class InsightReleasePolicy(enum.StrEnum):
    AFTER_RESULTS = "after_results"
    IMMEDIATELY = "immediately"
    NEVER = "never"


class Assessment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "assessments"
    __table_args__ = (
        CheckConstraint("duration_minutes BETWEEN 1 AND 600", name="duration_range"),
        CheckConstraint("max_attempts >= 1", name="max_attempts_positive"),
        CheckConstraint(
            "closes_at IS NULL OR opens_at IS NULL OR closes_at > opens_at", name="window_ordered"
        ),
    )

    offering_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    # Moderation: a colleague who second-marks a sample of written answers (not the teacher).
    moderator_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    title: Mapped[str] = mapped_column(String(200))
    short_code: Mapped[str | None] = mapped_column(String(16))  # e.g. MSE-1, UT-2
    assessment_type: Mapped[AssessmentType] = mapped_column(str_enum(AssessmentType, "assessment_type"))
    status: Mapped[AssessmentStatus] = mapped_column(
        str_enum(AssessmentStatus, "assessment_status"), default=AssessmentStatus.DRAFT, index=True
    )
    instructions: Mapped[str | None] = mapped_column(String(4000))
    duration_minutes: Mapped[int] = mapped_column(SmallInteger)
    # JEE Advanced style partial credit on multi-correct questions (see attempts.grading.grade).
    multi_correct_partial: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    delivery: Mapped[AssessmentDelivery] = mapped_column(
        str_enum(AssessmentDelivery, "assessment_delivery"),
        default=AssessmentDelivery.ONLINE,
        server_default=AssessmentDelivery.ONLINE.value,
    )
    opens_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closes_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    max_attempts: Mapped[int] = mapped_column(SmallInteger, default=1)

    # Delivery settings
    shuffle_items: Mapped[bool] = mapped_column(default=True)
    shuffle_options: Mapped[bool] = mapped_column(default=True)
    allow_back_navigation: Mapped[bool] = mapped_column(default=True)
    confidence_rating_enabled: Mapped[bool] = mapped_column(default=True)
    insight_release_policy: Mapped[InsightReleasePolicy] = mapped_column(
        str_enum(InsightReleasePolicy, "insight_release_policy"), default=InsightReleasePolicy.AFTER_RESULTS
    )
    # Blueprint: desired difficulty mix, unit coverage etc. Free-form, validated by the service layer.
    blueprint: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)

    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    results_released_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    analysed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # last analytics run

    items: Mapped[list[AssessmentItem]] = relationship(
        back_populates="assessment", order_by="AssessmentItem.position", cascade="all, delete-orphan"
    )


class AssessmentItem(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "assessment_items"
    __table_args__ = (
        UniqueConstraint("assessment_id", "position"),
        UniqueConstraint("assessment_id", "question_id"),
        CheckConstraint("marks > 0", name="positive_marks"),
        CheckConstraint("negative_marks >= 0", name="negative_marks_range"),
    )

    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    question_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questions.id", ondelete="RESTRICT"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    marks: Mapped[float] = mapped_column(Float)
    # Lost for a wrong *answered* objective question (NEET +4/-1, JEE Main +4/-1). 0 = no negative marking.
    negative_marks: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    # Internal choice: items sharing a group are alternatives ("answer 11(a) OR 11(b)"). Only the best
    # answered one counts towards the total, and the one not chosen isn't treated as left blank.
    choice_group: Mapped[str | None] = mapped_column(String(16))
    # Snapshot of the question version at publish time so later edits don't change a live paper.
    question_version: Mapped[int] = mapped_column(Integer, default=1)

    assessment: Mapped[Assessment] = relationship(back_populates="items")
