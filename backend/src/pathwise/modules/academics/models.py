"""Academics: programmes, terms, courses and offerings, syllabus (units/topics),
Outcome-Based Education (COs, POs, CO-PO mapping), course material, and PwD provisions."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class TermType(enum.StrEnum):
    ODD = "odd"  # July–December
    EVEN = "even"  # January–June
    SUMMER = "summer"


class BloomLevel(enum.IntEnum):
    """Revised Bloom's Taxonomy levels (BTL-1 … BTL-6), as used in Indian OBE syllabi."""

    REMEMBER = 1
    UNDERSTAND = 2
    APPLY = 3
    ANALYSE = 4
    EVALUATE = 5
    CREATE = 6


class EnrolmentStatus(enum.StrEnum):
    ACTIVE = "active"
    WITHDRAWN = "withdrawn"
    COMPLETED = "completed"


class MaterialStatus(enum.StrEnum):
    UPLOADED = "uploaded"
    PROCESSED = "processed"  # set by the (future) AI syllabus extraction step
    FAILED = "failed"


class AccommodationKind(enum.StrEnum):
    COMPENSATORY_TIME = "compensatory_time"  # UGC norm: 20 minutes per hour
    SCRIBE = "scribe"
    SCREEN_READER = "screen_reader"
    LARGE_PRINT = "large_print"
    OTHER = "other"


class Programme(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "programmes"
    __table_args__ = (UniqueConstraint("institution_id", "code"),)

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    code: Mapped[str] = mapped_column(String(32))  # e.g. BTECH-CSE
    name: Mapped[str] = mapped_column(String(200))  # e.g. B.Tech Computer Science & Engineering
    degree: Mapped[str] = mapped_column(String(32))  # e.g. B.Tech
    duration_years: Mapped[int] = mapped_column(SmallInteger)


class ProgrammeOutcome(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """NBA Programme Outcomes (PO1–PO12) and Programme Specific Outcomes (PSOs)."""

    __tablename__ = "programme_outcomes"
    __table_args__ = (UniqueConstraint("programme_id", "code"),)

    programme_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("programmes.id", ondelete="CASCADE"), index=True
    )
    code: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(200))
    statement: Mapped[str] = mapped_column(Text)


class AcademicTerm(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "academic_terms"
    __table_args__ = (
        UniqueConstraint("institution_id", "name"),
        CheckConstraint("ends_on > starts_on", name="term_dates_ordered"),
    )

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(64))  # e.g. Odd Semester 2026–27
    academic_year: Mapped[str] = mapped_column(String(16))  # e.g. 2026-27
    term_type: Mapped[TermType] = mapped_column(str_enum(TermType, "term_type"))
    starts_on: Mapped[date] = mapped_column(Date)
    ends_on: Mapped[date] = mapped_column(Date)


class Course(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "courses"
    __table_args__ = (UniqueConstraint("institution_id", "code"),)

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    code: Mapped[str] = mapped_column(String(16))  # e.g. CY1101
    title: Mapped[str] = mapped_column(String(200))
    # L-T-P-C: lecture, tutorial, practical hours per week and credits
    lecture_hours: Mapped[int] = mapped_column(SmallInteger, default=3)
    tutorial_hours: Mapped[int] = mapped_column(SmallInteger, default=0)
    practical_hours: Mapped[int] = mapped_column(SmallInteger, default=0)
    credits: Mapped[float] = mapped_column(Numeric(3, 1, asdecimal=False), default=3)
    semester_number: Mapped[int | None] = mapped_column(SmallInteger)

    units: Mapped[list[SyllabusUnit]] = relationship(
        back_populates="course", order_by="SyllabusUnit.sequence", cascade="all, delete-orphan"
    )
    outcomes: Mapped[list[CourseOutcome]] = relationship(
        back_populates="course", order_by="CourseOutcome.code", cascade="all, delete-orphan"
    )


class CourseOffering(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A course taught in a specific term and section by a faculty member (a 'class')."""

    __tablename__ = "course_offerings"
    __table_args__ = (UniqueConstraint("course_id", "term_id", "section"),)

    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    term_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("academic_terms.id", ondelete="RESTRICT"), index=True
    )
    programme_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("programmes.id", ondelete="SET NULL"))
    section: Mapped[str] = mapped_column(String(8))
    faculty_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    # Course-exit survey (indirect CO attainment): students can answer between these two moments.
    exit_survey_opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    exit_survey_closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    course: Mapped[Course] = relationship()


class Enrolment(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "enrolments"
    __table_args__ = (UniqueConstraint("offering_id", "student_id"),)

    offering_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("course_offerings.id", ondelete="CASCADE"), index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[EnrolmentStatus] = mapped_column(
        str_enum(EnrolmentStatus, "enrolment_status"), default=EnrolmentStatus.ACTIVE
    )


class SyllabusUnit(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "syllabus_units"
    __table_args__ = (UniqueConstraint("course_id", "sequence"),)

    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    sequence: Mapped[int] = mapped_column(SmallInteger)  # Unit I = 1
    title: Mapped[str] = mapped_column(String(200))
    planned_hours: Mapped[int | None] = mapped_column(SmallInteger)

    course: Mapped[Course] = relationship(back_populates="units")
    topics: Mapped[list[Topic]] = relationship(
        back_populates="unit", order_by="Topic.sequence", cascade="all, delete-orphan"
    )


class Topic(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "topics"
    __table_args__ = (UniqueConstraint("unit_id", "sequence"),)

    unit_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("syllabus_units.id", ondelete="CASCADE"), index=True
    )
    sequence: Mapped[int] = mapped_column(SmallInteger)
    title: Mapped[str] = mapped_column(String(200))
    approved: Mapped[bool] = mapped_column(default=True)

    unit: Mapped[SyllabusUnit] = relationship(back_populates="topics")


class TopicPrerequisite(Base):
    """Directed edge: ``prerequisite_topic_id`` should be understood before ``topic_id``."""

    __tablename__ = "topic_prerequisites"
    __table_args__ = (CheckConstraint("topic_id <> prerequisite_topic_id", name="no_self_prerequisite"),)

    topic_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("topics.id", ondelete="CASCADE"), primary_key=True
    )
    prerequisite_topic_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("topics.id", ondelete="CASCADE"), primary_key=True
    )


class CourseOutcome(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "course_outcomes"
    __table_args__ = (
        UniqueConstraint("course_id", "code"),
        CheckConstraint("bloom_level BETWEEN 1 AND 6", name="bloom_level_range"),
    )

    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(8))  # CO1
    statement: Mapped[str] = mapped_column(Text)
    bloom_level: Mapped[int] = mapped_column(SmallInteger)
    approved: Mapped[bool] = mapped_column(default=True)

    course: Mapped[Course] = relationship(back_populates="outcomes")


class CoPoMapping(Base):
    """CO-PO articulation matrix. Strength: 1 = low, 2 = medium, 3 = high (NBA convention)."""

    __tablename__ = "co_po_mappings"
    __table_args__ = (CheckConstraint("strength BETWEEN 1 AND 3", name="strength_range"),)

    course_outcome_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("course_outcomes.id", ondelete="CASCADE"), primary_key=True
    )
    programme_outcome_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("programme_outcomes.id", ondelete="CASCADE"), primary_key=True
    )
    strength: Mapped[int] = mapped_column(SmallInteger)


class TopicOutcomeLink(Base):
    __tablename__ = "topic_outcome_links"

    topic_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("topics.id", ondelete="CASCADE"), primary_key=True
    )
    course_outcome_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("course_outcomes.id", ondelete="CASCADE"), primary_key=True
    )


class CourseMaterial(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Syllabus / slides / notes stored on the local filesystem (``var/storage``)."""

    __tablename__ = "course_materials"

    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    uploaded_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    original_filename: Mapped[str] = mapped_column(String(255))
    storage_key: Mapped[str] = mapped_column(String(255), unique=True)
    media_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    status: Mapped[MaterialStatus] = mapped_column(
        str_enum(MaterialStatus, "material_status"), default=MaterialStatus.UPLOADED
    )


class StudentAccommodation(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """PwD (Divyangjan) provisions. Time multipliers also rescale expected-time analytics."""

    __tablename__ = "student_accommodations"
    __table_args__ = (
        CheckConstraint("time_multiplier >= 1 AND time_multiplier <= 3", name="multiplier_range"),
    )

    student_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[AccommodationKind] = mapped_column(str_enum(AccommodationKind, "accommodation_kind"))
    time_multiplier: Mapped[float] = mapped_column(Numeric(4, 3, asdecimal=False), default=1)
    valid_from: Mapped[date] = mapped_column(Date)
    valid_to: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(100), default="PwD Cell")
    notes: Mapped[str | None] = mapped_column(Text)
