"""What course-level attainment needs beyond the tests themselves: the end-semester (university) marks,
the course-exit survey, and the record of what was done about a gap ("closing the loop")."""

from __future__ import annotations

import enum
import uuid
from datetime import date
from typing import Any

from sqlalchemy import CheckConstraint, Date, Float, ForeignKey, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class ActionStatus(enum.StrEnum):
    PLANNED = "planned"
    DONE = "done"


class EndSemesterMark(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A student's total in the end-semester exam, as the university (or exam cell) reports it.

    Affiliated colleges get totals, not question-wise marks, so this part of attainment applies to every
    CO alike. An autonomous college that sets its own paper enters it as a paper test of type
    end-semester instead, and gets CO-wise figures.
    """

    __tablename__ = "end_semester_marks"
    __table_args__ = (
        UniqueConstraint("offering_id", "student_id"),
        CheckConstraint("max_marks > 0 AND marks >= 0 AND marks <= max_marks", name="marks_in_range"),
    )

    offering_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    marks: Mapped[float] = mapped_column(Float)
    max_marks: Mapped[float] = mapped_column(Float)
    entered_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class ExitSurveyResponse(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """One student's course-exit survey: a 1-5 rating per course outcome.

    Stored against the student only so each answers once; faculty and admin see counts and shares, never
    who said what.
    """

    __tablename__ = "exit_survey_responses"
    __table_args__ = (UniqueConstraint("offering_id", "student_id"),)

    offering_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    ratings: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)  # course outcome id -> 1..5


class AttainmentAction(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """What the faculty saw and did about it: the "action taken" evaluators look for."""

    __tablename__ = "attainment_actions"

    offering_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    course_outcome_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("course_outcomes.id", ondelete="SET NULL")
    )
    observation: Mapped[str] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text)
    status: Mapped[ActionStatus] = mapped_column(
        str_enum(ActionStatus, "attainment_action_status"), default=ActionStatus.PLANNED
    )
    done_on: Mapped[date | None] = mapped_column(Date)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
