"""Identity: institutions, departments, users and role-specific profiles."""

from __future__ import annotations

import enum
import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum

# Typical Indian college patterns: 30-minute quizzes, 1-hour unit tests, 2-hour mid-sems, 3-hour end-sems.
DEFAULT_EXAM_MINUTES: dict[str, int] = {
    "quiz": 30,
    "unit_test": 60,
    "mid_semester": 120,
    "end_semester": 180,
    "assignment": 60,
    "practice": 30,
}
_DEFAULTS_JSON = json.dumps(DEFAULT_EXAM_MINUTES)


class UserRole(enum.StrEnum):
    ADMIN = "admin"  # institution administrator / IQAC / Dean Academics
    FACULTY = "faculty"
    STUDENT = "student"


class Institution(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "institutions"
    __table_args__ = (
        CheckConstraint("max_exam_minutes BETWEEN 30 AND 600", name="max_exam_minutes_range"),
        CheckConstraint("remember_me_days BETWEEN 0 AND 90", name="remember_me_days_range"),
        CheckConstraint("idle_timeout_minutes BETWEEN 10 AND 720", name="idle_timeout_range"),
    )

    name: Mapped[str] = mapped_column(String(200))
    code: Mapped[str] = mapped_column(String(32), unique=True)
    city: Mapped[str | None] = mapped_column(String(100))
    state: Mapped[str | None] = mapped_column(String(100))
    affiliating_university: Mapped[str | None] = mapped_column(String(200))
    aishe_code: Mapped[str | None] = mapped_column(String(32))  # All India Survey on Higher Education id
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata")
    grievance_officer_email: Mapped[str | None] = mapped_column(String(254))  # DPDP Act, 2023

    # --- Exam and sign-in policy (set by the institute admin) -----------------------------------
    # Longest test faculty may set (before PwD compensatory time, which always comes on top).
    max_exam_minutes: Mapped[int] = mapped_column(Integer, default=240, server_default="240")
    # Suggested length per assessment type, pre-filled in the builder (faculty can change it).
    default_exam_minutes: Mapped[dict[str, int]] = mapped_column(
        JSONB, default=lambda: dict(DEFAULT_EXAM_MINUTES), server_default=text(f"'{_DEFAULTS_JSON}'::jsonb")
    )
    # "Keep me signed in" on a personal device lasts this many days since last use (0 = not offered).
    remember_me_days: Mapped[int] = mapped_column(Integer, default=30, server_default="30")
    # Without it (shared or lab computer): signed out after this long without activity.
    idle_timeout_minutes: Mapped[int] = mapped_column(Integer, default=60, server_default="60")
    # Students may ask for an answer to be re-marked for this many days after results (0 = off).
    revaluation_days: Mapped[int] = mapped_column(Integer, default=7, server_default="7")
    # CO / PO attainment rules (see attainment.calc.Rules); empty means the usual NBA-style defaults.
    attainment_rules: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )


class Department(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "departments"
    __table_args__ = (UniqueConstraint("institution_id", "code"),)

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    code: Mapped[str] = mapped_column(String(16))


class User(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("institution_id", "email"),)

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    email: Mapped[str] = mapped_column(String(254))
    full_name: Mapped[str] = mapped_column(String(200))
    role: Mapped[UserRole] = mapped_column(str_enum(UserRole, "user_role"), index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    student_profile: Mapped[StudentProfile | None] = relationship(back_populates="user", uselist=False)
    faculty_profile: Mapped[FacultyProfile | None] = relationship(back_populates="user", uselist=False)


class StudentProfile(TimestampMixin, Base):
    __tablename__ = "student_profiles"
    __table_args__ = (UniqueConstraint("institution_id", "roll_number"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    institution_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutions.id", ondelete="CASCADE"))
    roll_number: Mapped[str] = mapped_column(String(32))
    programme_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("programmes.id", ondelete="SET NULL"))
    admission_year: Mapped[int] = mapped_column(Integer)
    current_semester: Mapped[int] = mapped_column(Integer, default=1)
    section: Mapped[str | None] = mapped_column(String(8))

    user: Mapped[User] = relationship(back_populates="student_profile")


class FacultyProfile(TimestampMixin, Base):
    __tablename__ = "faculty_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    designation: Mapped[str] = mapped_column(String(100))  # e.g. Assistant Professor
    employee_code: Mapped[str | None] = mapped_column(String(32))

    user: Mapped[User] = relationship(back_populates="faculty_profile")


class AuthSession(UUIDPrimaryKeyMixin, Base):
    """One signed-in browser. Holds the current refresh token, hashed; it rotates on every refresh.

    The previous token is remembered for a short grace window (two tabs refreshing at once). Presenting
    it later means it was copied: the whole session is revoked.
    """

    __tablename__ = "auth_sessions"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    institution_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("institutions.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    previous_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))  # hard limit
    # Sliding limit: pushed forward on every refresh (i.e. while the user is active).
    idle_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # While a test is running the session can't end before the test does (both limits are held).
    hold_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    remembered: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(32))
    user_agent: Mapped[str | None] = mapped_column(String(255))
    ip_address: Mapped[str | None] = mapped_column(String(64))

    def ends_at(self) -> datetime:
        """When this session stops working, unless it's refreshed (which moves the idle limit)."""
        natural = min(self.expires_at, self.idle_expires_at)
        return max(natural, self.hold_until) if self.hold_until else natural
