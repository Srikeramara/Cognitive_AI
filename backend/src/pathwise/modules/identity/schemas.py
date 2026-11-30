from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal, Self

from pydantic import EmailStr, Field, model_validator

from pathwise.core.schemas import ApiModel
from pathwise.modules.attainment.schemas import AttainmentRules
from pathwise.modules.identity.models import UserRole

# Mirrors assessments.models.AssessmentType (identity must not import the assessments module).
AssessmentTypeKey = Literal["quiz", "unit_test", "mid_semester", "end_semester", "assignment", "practice"]


class LoginRequest(ApiModel):
    institution_code: str = Field(min_length=2, max_length=32, examples=["AIT"])
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    remember: bool = Field(
        default=False, description="Keep me signed in on this device (personal devices only)"
    )


class TokenResponse(ApiModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105 - OAuth2 token type, not a secret
    expires_at: datetime = Field(description="When this access token expires (refresh before then)")
    session_expires_at: datetime | None = Field(
        default=None, description="When the session ends unless it's used (refreshing moves this forward)"
    )
    remembered: bool = Field(default=False, description="Whether this device stays signed in")
    user: UserOut


class SessionOut(ApiModel):
    """A device the user is signed in on."""

    id: uuid.UUID
    device: str = Field(examples=["Chrome on Android"])
    ip_address: str | None
    signed_in_at: datetime
    last_active_at: datetime
    remembered: bool
    current: bool = Field(description="The device making this request")
    in_test: bool = Field(description="A test is running on this device")


class StudentProfileIn(ApiModel):
    roll_number: str = Field(min_length=3, max_length=32, examples=["24CSE1047"])
    programme_id: uuid.UUID | None = None
    admission_year: int = Field(ge=2000, le=2100)
    current_semester: int = Field(default=1, ge=1, le=12)
    section: str | None = Field(default=None, max_length=8)


class FacultyProfileIn(ApiModel):
    department_id: uuid.UUID | None = None
    designation: str = Field(min_length=2, max_length=100, examples=["Assistant Professor"])
    employee_code: str | None = Field(default=None, max_length=32)


class UserCreate(ApiModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=200)
    role: UserRole
    password: str = Field(min_length=10, max_length=256)
    student_profile: StudentProfileIn | None = None
    faculty_profile: FacultyProfileIn | None = None

    @model_validator(mode="after")
    def _profile_matches_role(self) -> Self:
        if self.role == UserRole.STUDENT and self.student_profile is None:
            raise ValueError("student_profile is required for students")
        if self.role == UserRole.FACULTY and self.faculty_profile is None:
            raise ValueError("faculty_profile is required for faculty")
        return self


class StudentProfileOut(ApiModel):
    roll_number: str
    programme_id: uuid.UUID | None
    admission_year: int
    current_semester: int
    section: str | None


class FacultyProfileOut(ApiModel):
    department_id: uuid.UUID | None
    designation: str
    employee_code: str | None


class UserOut(ApiModel):
    id: uuid.UUID
    institution_id: uuid.UUID
    email: EmailStr
    full_name: str
    role: UserRole
    is_active: bool
    last_login_at: datetime | None
    student_profile: StudentProfileOut | None = None
    faculty_profile: FacultyProfileOut | None = None


class InstitutionOut(ApiModel):
    id: uuid.UUID
    name: str
    code: str
    city: str | None
    state: str | None
    affiliating_university: str | None
    timezone: str
    grievance_officer_email: str | None
    max_exam_minutes: int
    default_exam_minutes: dict[str, int]
    remember_me_days: int
    idle_timeout_minutes: int
    revaluation_days: int
    attainment_rules: AttainmentRules


class InstitutionPolicyUpdate(ApiModel):
    """Exam length limits and sign-in rules for the whole institute (admin)."""

    max_exam_minutes: int = Field(
        ge=30, le=600, description="Longest test faculty may set; PwD extra time comes on top"
    )
    default_exam_minutes: dict[AssessmentTypeKey, int] = Field(
        description="Suggested length per assessment type, pre-filled for faculty"
    )
    remember_me_days: int = Field(
        ge=0, le=90, description="'Keep me signed in' lasts this many days since last use; 0 turns it off"
    )
    idle_timeout_minutes: int = Field(
        ge=10, le=720, description="Shared or lab computers sign out after this long without activity"
    )
    revaluation_days: int = Field(
        default=7,
        ge=0,
        le=60,
        description="Days after results students may ask for a re-mark; 0 turns it off",
    )
    attainment_rules: AttainmentRules | None = Field(
        default=None,
        description="How CO and PO attainment is calculated; left out, the rules stay as they are",
    )

    @model_validator(mode="after")
    def _defaults_within_limit(self) -> Self:
        for kind, minutes in self.default_exam_minutes.items():
            if not 5 <= minutes <= self.max_exam_minutes:
                raise ValueError(
                    f"default length for {kind} must be between 5 and {self.max_exam_minutes} minutes"
                )
        return self


TokenResponse.model_rebuild()


class UserUpdate(ApiModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    is_active: bool | None = None
    password: str | None = Field(
        default=None, min_length=10, max_length=256, description="Admin password reset"
    )


class PasswordChange(ApiModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


class BulkUserCreate(ApiModel):
    users: list[UserCreate] = Field(min_length=1, max_length=500)


class BulkRowResult(ApiModel):
    row: int
    email: str
    ok: bool
    error: str | None = None
    user_id: uuid.UUID | None = None


class BulkUserResult(ApiModel):
    created: int
    failed: int
    rows: list[BulkRowResult]


class InstitutionUpdate(ApiModel):
    name: str = Field(min_length=3, max_length=200)
    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=100)
    affiliating_university: str | None = Field(default=None, max_length=200)
    grievance_officer_email: EmailStr | None = None
