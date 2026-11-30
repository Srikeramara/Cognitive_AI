"""Institution administration: setup overview that drives the admin onboarding checklist."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from sqlalchemy import func, select
from sqlalchemy.sql import Select

from pathwise.api.deps import AdminActor, DbSession
from pathwise.core.schemas import ApiModel
from pathwise.modules.academics.models import (
    AcademicTerm,
    Course,
    CourseOffering,
    Enrolment,
    Programme,
    StudentAccommodation,
)
from pathwise.modules.analytics.models import AssessmentReport
from pathwise.modules.assessments.models import Assessment, AssessmentStatus
from pathwise.modules.identity.models import User, UserRole
from pathwise.modules.privacy.models import ConsentPurpose, ConsentRecord, PrivacyNotice

router = APIRouter(prefix="/admin", tags=["admin"])


class SetupOverview(ApiModel):
    programmes: int
    terms: int
    courses: int
    faculty: int
    students: int
    inactive_users: int
    offerings: int
    enrolments: int
    accommodations: int
    privacy_notices: int
    assessments_live: int
    assessments_total: int
    consent_rate_pct: float | None


@router.get("/overview", response_model=SetupOverview, summary="Counts for the admin setup checklist")
async def overview(actor: AdminActor, db: DbSession) -> SetupOverview:
    inst = actor.institution_id

    async def count(stmt: Select[Any]) -> int:
        return int(await db.scalar(stmt) or 0)

    offering_ids = (
        select(CourseOffering.id)
        .join(Course, Course.id == CourseOffering.course_id)
        .where(Course.institution_id == inst)
    )
    students = await count(
        select(func.count()).where(User.institution_id == inst, User.role == UserRole.STUDENT, User.is_active)
    )
    consenting = await count(
        select(func.count(func.distinct(ConsentRecord.user_id)))
        .join(User, User.id == ConsentRecord.user_id)
        .where(
            User.institution_id == inst,
            ConsentRecord.purpose == ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE,
            ConsentRecord.withdrawn_at.is_(None),
        )
    )
    return SetupOverview(
        programmes=await count(select(func.count()).where(Programme.institution_id == inst)),
        terms=await count(select(func.count()).where(AcademicTerm.institution_id == inst)),
        courses=await count(select(func.count()).where(Course.institution_id == inst)),
        faculty=await count(
            select(func.count()).where(
                User.institution_id == inst, User.role == UserRole.FACULTY, User.is_active
            )
        ),
        students=students,
        inactive_users=await count(select(func.count()).where(User.institution_id == inst, ~User.is_active)),
        offerings=await count(select(func.count()).select_from(offering_ids.subquery())),
        enrolments=await count(select(func.count()).where(Enrolment.offering_id.in_(offering_ids))),
        accommodations=await count(
            select(func.count())
            .select_from(StudentAccommodation)
            .join(User, User.id == StudentAccommodation.student_id)
            .where(User.institution_id == inst)
        ),
        privacy_notices=await count(select(func.count()).where(PrivacyNotice.institution_id == inst)),
        assessments_live=await count(
            select(func.count()).where(
                Assessment.offering_id.in_(offering_ids), Assessment.status == AssessmentStatus.PUBLISHED
            )
        ),
        assessments_total=await count(select(func.count()).where(Assessment.offering_id.in_(offering_ids))),
        consent_rate_pct=round(100 * consenting / students, 1) if students else None,
    )


class AssessmentQualityRow(ApiModel):
    assessment_id: str
    course_code: str
    title: str
    short_code: str | None
    analysed_at: str | None
    students: int
    kr20: float | None
    sem_marks: float | None
    max_marks: float | None
    speededness: float | None
    low_effort_share: float | None
    capture_coverage: float | None
    items_needing_review: int
    pwd_students: int
    pwd_time_trouble_rate: float | None
    others_time_trouble_rate: float | None
    top_move: str | None
    verdict: str


def _verdict(kr20: float | None, speededness: float | None, low_effort: float | None) -> str:
    if kr20 is not None and kr20 < 0.5:
        return "Low reliability: marks are imprecise"
    if speededness is not None and speededness >= 0.25:
        return "Too long for the time allowed"
    if low_effort is not None and low_effort >= 0.15:
        return "Many low-effort attempts"
    if kr20 is not None and kr20 >= 0.7:
        return "Sound"
    if kr20 is not None:
        return "Weak reliability: combine with other evidence"
    return "Not enough data"


@router.get(
    "/assessment-quality",
    response_model=list[AssessmentQualityRow],
    summary="Quality of every analysed assessment across the institute",
)
async def assessment_quality(actor: AdminActor, db: DbSession) -> list[AssessmentQualityRow]:
    rows = await db.execute(
        select(Assessment, Course.code, AssessmentReport)
        .join(CourseOffering, CourseOffering.id == Assessment.offering_id)
        .join(Course, Course.id == CourseOffering.course_id)
        .join(AssessmentReport, AssessmentReport.assessment_id == Assessment.id)
        .where(Course.institution_id == actor.institution_id)
        .order_by(Assessment.opens_at.desc().nulls_last())
    )
    out = []
    for assessment, course_code, report_row in rows.all():
        r = report_row.report
        q, pwd = r.get("quality", {}), r.get("pwd", {})
        moves = r.get("teaching_moves") or []
        out.append(
            AssessmentQualityRow(
                assessment_id=str(assessment.id),
                course_code=course_code,
                title=assessment.title,
                short_code=assessment.short_code,
                analysed_at=assessment.analysed_at.isoformat() if assessment.analysed_at else None,
                students=int(r.get("students") or 0),
                kr20=q.get("kr20"),
                sem_marks=q.get("sem_marks"),
                max_marks=r.get("max_marks"),
                speededness=q.get("speededness"),
                low_effort_share=q.get("low_effort_share"),
                capture_coverage=q.get("capture_coverage"),
                items_needing_review=int(q.get("items_needing_review") or 0),
                pwd_students=int(pwd.get("students") or 0),
                pwd_time_trouble_rate=pwd.get("time_trouble_rate"),
                others_time_trouble_rate=pwd.get("others_time_trouble_rate"),
                top_move=moves[0]["title"] if moves else None,
                verdict=_verdict(q.get("kr20"), q.get("speededness"), q.get("low_effort_share")),
            )
        )
    return out
