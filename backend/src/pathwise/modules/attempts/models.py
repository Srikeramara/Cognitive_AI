"""Attempts, per-item responses, and the append-only interaction event log."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class AttemptStatus(enum.StrEnum):
    IN_PROGRESS = "in_progress"
    SUBMITTED = "submitted"
    AUTO_SUBMITTED = "auto_submitted"  # time ran out


class Confidence(enum.StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class InteractionEventType(enum.StrEnum):
    """Permitted, disclosed interaction events. Nothing outside the assessment is captured."""

    SESSION_START = "session_start"
    ITEM_VIEW = "item_view"
    ANSWER_SELECT = "answer_select"
    ANSWER_CHANGE = "answer_change"
    ANSWER_CLEAR = "answer_clear"
    FLAG = "flag"
    UNFLAG = "unflag"
    CONFIDENCE_SET = "confidence_set"
    SUBMIT = "submit"


class Attempt(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "attempts"
    __table_args__ = (
        UniqueConstraint("assessment_id", "student_id", "attempt_number"),
        CheckConstraint("time_multiplier >= 1", name="time_multiplier_min"),
    )

    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # DPDP: interaction capture needs consent. Without it the student still takes the assessment,
    # but no behavioural events are stored and analytics fall back to accuracy only.
    consent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("consent_records.id", ondelete="SET NULL")
    )
    interaction_capture_enabled: Mapped[bool] = mapped_column(default=True)
    attempt_number: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[AttemptStatus] = mapped_column(
        str_enum(AttemptStatus, "attempt_status"), default=AttemptStatus.IN_PROGRESS, index=True
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deadline_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    time_multiplier: Mapped[float] = mapped_column(Float, default=1.0)  # PwD compensatory time
    item_order: Mapped[list[uuid.UUID]] = mapped_column(ARRAY(UUID(as_uuid=True)), default=list)
    option_order: Mapped[dict[str, list[str]]] = mapped_column(JSONB, default=dict)

    marks_obtained: Mapped[float | None] = mapped_column(Float)
    max_marks: Mapped[float | None] = mapped_column(Float)
    pending_manual_evaluation: Mapped[int] = mapped_column(Integer, default=0)
    # The device the attempt was taken on (stored once here; events carry it only if it changes).
    client_info: Mapped[str | None] = mapped_column(String(255))
    # Time used on the client clock, saved at submission, so re-analysis never needs the raw events.
    active_time_ms: Mapped[int | None] = mapped_column(Integer)

    responses: Mapped[list[Response]] = relationship(back_populates="attempt", cascade="all, delete-orphan")


class Response(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Current answer per item plus behaviour aggregates derived from the event log at submission."""

    __tablename__ = "responses"
    __table_args__ = (UniqueConstraint("attempt_id", "item_id"),)

    attempt_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessment_items.id", ondelete="CASCADE"), index=True
    )

    selected_option_ids: Mapped[list[uuid.UUID]] = mapped_column(ARRAY(UUID(as_uuid=True)), default=list)
    numeric_value: Mapped[float | None] = mapped_column(Float)
    text_value: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[Confidence | None] = mapped_column(str_enum(Confidence, "confidence"))
    flagged: Mapped[bool] = mapped_column(default=False)

    is_correct: Mapped[bool | None] = mapped_column()  # None = not answered or awaiting manual evaluation
    marks_awarded: Mapped[float | None] = mapped_column(Float)  # negative under negative marking
    # Share of the item's marks earned (1 full, 0.5 half, < 0 negative marking); None = not yet marked.
    score: Mapped[float | None] = mapped_column(Float)
    # Faculty marking of written answers: rubric item ids ticked, own adjustment, comment for the student.
    rubric_selection: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    marking_adjustment: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    marker_comment: Mapped[str | None] = mapped_column(Text)
    marked_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    marked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # How a written answer was produced in the exam box (counts only, never keystroke content):
    # typed / pasted / deleted characters, number of pastes, the largest paste. Only with capture consent.
    writing: Mapped[dict[str, int] | None] = mapped_column(JSONB)

    time_spent_ms: Mapped[int] = mapped_column(Integer, default=0)
    visit_count: Mapped[int] = mapped_column(Integer, default=0)
    change_count: Mapped[int] = mapped_column(Integer, default=0)
    first_answered_at_ms: Mapped[int | None] = mapped_column(Integer)  # ms since attempt start
    first_answer_latency_ms: Mapped[int | None] = mapped_column(Integer)  # first view → first answer
    # Answer trajectory, replayed from event payloads at submission
    initial_is_correct: Mapped[bool | None] = mapped_column()
    wrong_to_right: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    right_to_wrong: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    wrong_to_wrong: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

    attempt: Mapped[Attempt] = relationship(back_populates="responses")


class InteractionEvent(Base):
    """Append-only event log. ``(attempt_id, sequence_no)`` makes client batch uploads idempotent."""

    __tablename__ = "interaction_events"
    __table_args__ = (
        # The unique constraint's index serves every lookup by (attempt, sequence); a second identical
        # index only made each event write slower and the table bigger.
        UniqueConstraint("attempt_id", "sequence_no"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    attempt_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"))
    item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("assessment_items.id", ondelete="CASCADE"))
    sequence_no: Mapped[int] = mapped_column(Integer)
    event_type: Mapped[InteractionEventType] = mapped_column(
        str_enum(InteractionEventType, "interaction_event_type")
    )
    client_offset_ms: Mapped[int] = mapped_column(Integer)  # ms since attempt start, client clock
    server_received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    client_info: Mapped[str | None] = mapped_column(String(255))  # only when the device changed


class RevaluationStatus(enum.StrEnum):
    PENDING = "pending"
    RESOLVED = "resolved"


class RevaluationRequest(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A student asks for one answer to be looked at again after results are out (one request per answer)."""

    __tablename__ = "revaluation_requests"
    __table_args__ = (UniqueConstraint("response_id"),)

    response_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("responses.id", ondelete="CASCADE"))
    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    reason: Mapped[str] = mapped_column(String(1000))
    status: Mapped[RevaluationStatus] = mapped_column(
        str_enum(RevaluationStatus, "revaluation_status"), default=RevaluationStatus.PENDING
    )
    marks_before: Mapped[float | None] = mapped_column(Float)
    marks_after: Mapped[float | None] = mapped_column(Float)
    reply: Mapped[str | None] = mapped_column(String(1000))
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SecondMark(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Moderation: a colleague re-marks a sample of scripts blind; disagreements are settled by the teacher."""

    __tablename__ = "second_marks"
    __table_args__ = (UniqueConstraint("response_id"),)

    response_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("responses.id", ondelete="CASCADE"))
    marker_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    marks_awarded: Mapped[float] = mapped_column(Float)
    rubric_selection: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    adjustment: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    first_marks: Mapped[float | None] = mapped_column(Float)  # the first mark when the second was given
    decision: Mapped[str | None] = mapped_column(String(16))  # kept_first / used_second
    decided_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
