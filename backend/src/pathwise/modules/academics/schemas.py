from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Self

from pydantic import Field, model_validator

from pathwise.core.schemas import ApiModel
from pathwise.modules.academics.models import AccommodationKind, EnrolmentStatus, MaterialStatus, TermType


class ProgrammeCreate(ApiModel):
    code: str = Field(min_length=2, max_length=32, examples=["BTECH-CSE"])
    name: str = Field(min_length=2, max_length=200, examples=["B.Tech Computer Science & Engineering"])
    degree: str = Field(min_length=1, max_length=32, examples=["B.Tech"])
    duration_years: int = Field(ge=1, le=6)
    department_id: uuid.UUID | None = None


class ProgrammeOut(ProgrammeCreate):
    id: uuid.UUID


class ProgrammeOutcomeCreate(ApiModel):
    code: str = Field(pattern=r"^(PO|PSO)\d{1,2}$", examples=["PO1"])
    title: str = Field(min_length=2, max_length=200)
    statement: str = Field(min_length=5)


class ProgrammeOutcomeOut(ProgrammeOutcomeCreate):
    id: uuid.UUID
    programme_id: uuid.UUID


class TermCreate(ApiModel):
    name: str = Field(min_length=3, max_length=64, examples=["Odd Semester 2026-27"])
    academic_year: str = Field(pattern=r"^\d{4}-\d{2}$", examples=["2026-27"])
    term_type: TermType
    starts_on: date
    ends_on: date

    @model_validator(mode="after")
    def _ordered(self) -> Self:
        if self.ends_on <= self.starts_on:
            raise ValueError("ends_on must be after starts_on")
        return self


class TermOut(TermCreate):
    id: uuid.UUID


class CourseCreate(ApiModel):
    code: str = Field(min_length=2, max_length=16, examples=["CY1101"])
    title: str = Field(min_length=2, max_length=200, examples=["Fundamentals of Chemistry"])
    department_id: uuid.UUID | None = None
    lecture_hours: int = Field(default=3, ge=0, le=10)
    tutorial_hours: int = Field(default=0, ge=0, le=10)
    practical_hours: int = Field(default=0, ge=0, le=10)
    credits: float = Field(default=3, ge=0, le=20)
    semester_number: int | None = Field(default=None, ge=1, le=12)


class CourseOut(CourseCreate):
    id: uuid.UUID
    ltpc: str


class UnitCreate(ApiModel):
    sequence: int = Field(ge=1, le=20, description="Unit number (Unit I = 1)")
    title: str = Field(min_length=2, max_length=200)
    planned_hours: int | None = Field(default=None, ge=0, le=200)


class TopicCreate(ApiModel):
    sequence: int = Field(ge=1, le=100)
    title: str = Field(min_length=2, max_length=200)
    approved: bool = True
    course_outcome_ids: list[uuid.UUID] = Field(default_factory=list)


class TopicOut(ApiModel):
    id: uuid.UUID
    unit_id: uuid.UUID
    sequence: int
    title: str
    approved: bool
    course_outcome_ids: list[uuid.UUID] = Field(default_factory=list)
    prerequisite_topic_ids: list[uuid.UUID] = Field(default_factory=list)


class UnitOut(ApiModel):
    id: uuid.UUID
    sequence: int
    title: str
    planned_hours: int | None
    roman: str
    topics: list[TopicOut] = Field(default_factory=list)


class CourseOutcomeCreate(ApiModel):
    code: str = Field(pattern=r"^CO\d{1,2}$", examples=["CO2"])
    statement: str = Field(min_length=5)
    bloom_level: int = Field(ge=1, le=6, description="Bloom's Taxonomy Level (BTL-1 … BTL-6)")
    approved: bool = True


class TopicUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    approved: bool | None = None


class CourseOutcomeUpdate(ApiModel):
    statement: str | None = Field(default=None, min_length=5)
    bloom_level: int | None = Field(default=None, ge=1, le=6)
    approved: bool | None = None


class CourseOutcomeOut(CourseOutcomeCreate):
    id: uuid.UUID
    bloom_label: str


class CoPoMappingIn(ApiModel):
    course_outcome_id: uuid.UUID
    programme_outcome_id: uuid.UUID
    strength: int = Field(ge=1, le=3, description="1 = low, 2 = medium, 3 = high")


class CoPoMappingOut(CoPoMappingIn):
    pass


class PrerequisiteIn(ApiModel):
    prerequisite_topic_id: uuid.UUID


class CourseDetail(CourseOut):
    units: list[UnitOut]
    outcomes: list[CourseOutcomeOut]
    co_po_mappings: list[CoPoMappingOut]


class CourseReadiness(ApiModel):
    """How well a course is mapped for analysis (drives the 'course setup health' card)."""

    units: int
    topics: int
    topics_approved_pct: float
    outcomes: int
    outcomes_approved_pct: float
    questions: int
    questions_fully_tagged_pct: float


class OfferingCreate(ApiModel):
    course_id: uuid.UUID
    term_id: uuid.UUID
    section: str = Field(min_length=1, max_length=8, examples=["A"])
    faculty_id: uuid.UUID
    programme_id: uuid.UUID | None = None


class OfferingOut(ApiModel):
    id: uuid.UUID
    course_id: uuid.UUID
    course_code: str
    course_title: str
    term_id: uuid.UUID
    term_name: str
    section: str
    faculty_id: uuid.UUID
    faculty_name: str
    programme_id: uuid.UUID | None
    student_count: int


class EnrolByRollNumbers(ApiModel):
    roll_numbers: list[str] = Field(min_length=1, max_length=500)


class EnrolmentResult(ApiModel):
    enrolled: int
    already_enrolled: int
    not_found: list[str]


class EnrolledStudentOut(ApiModel):
    student_id: uuid.UUID
    full_name: str
    roll_number: str
    email: str
    status: EnrolmentStatus


class MaterialOut(ApiModel):
    id: uuid.UUID
    course_id: uuid.UUID
    original_filename: str
    media_type: str
    size_bytes: int
    sha256: str
    status: MaterialStatus
    created_at: datetime


class AccommodationCreate(ApiModel):
    kind: AccommodationKind
    time_multiplier: float = Field(
        default=1.0, ge=1.0, le=3.0, description="UGC compensatory time of 20 min/hour = 1.333"
    )
    valid_from: date
    valid_to: date | None = None
    source: str = Field(default="PwD Cell", max_length=100)
    notes: str | None = None

    @model_validator(mode="after")
    def _dates_ordered(self) -> Self:
        if self.valid_to is not None and self.valid_to < self.valid_from:
            raise ValueError("valid_to must be on or after valid_from")
        return self


class AccommodationOut(AccommodationCreate):
    id: uuid.UUID
    student_id: uuid.UUID
