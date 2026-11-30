from __future__ import annotations

import uuid

from fastapi import APIRouter, status

from pathwise.api.deps import AppSettings, CurrentActor, DbSession, StaffActor, StudentActor
from pathwise.core.schemas import Message
from pathwise.modules.analytics import service
from pathwise.modules.analytics.schemas import (
    AiBriefingOut,
    AiPreviewOut,
    AnalysisRunResult,
    AssessmentReportOut,
    AttemptReplay,
    ClassInsights,
    FacultyInsightOut,
    FeedbackIn,
    ItemStatisticOut,
    MentoringNoteIn,
    MentoringNoteOut,
    StudentInsightOut,
    StudentProgress,
)

router = APIRouter(tags=["analytics"])


@router.post(
    "/assessments/{assessment_id}/analysis",
    response_model=AnalysisRunResult,
    summary="Run (or re-run) the cognitive analysis for a closed assessment",
)
async def run_analysis(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession, settings: AppSettings
) -> AnalysisRunResult:
    return await service.run_analysis(db, actor, assessment_id, settings)


@router.get("/assessments/{assessment_id}/class-insights", response_model=ClassInsights)
async def class_insights(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession, settings: AppSettings
) -> ClassInsights:
    return await service.class_insights(db, actor, assessment_id, settings)


@router.get(
    "/assessments/{assessment_id}/report",
    response_model=AssessmentReportOut,
    summary="Class report: teaching moves, re-teach groups, talk-to-first, test and item quality",
)
async def assessment_report(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> AssessmentReportOut:
    return await service.assessment_report(db, actor, assessment_id)


@router.get(
    "/assessments/{assessment_id}/item-statistics",
    response_model=list[ItemStatisticOut],
    summary="Item intelligence: difficulty, discrimination, timing, distractors",
)
async def item_statistics(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> list[ItemStatisticOut]:
    return await service.item_statistics(db, actor, assessment_id)


@router.get(
    "/attempts/{attempt_id}/insight", response_model=FacultyInsightOut, summary="Full insight (faculty)"
)
async def faculty_insight(attempt_id: uuid.UUID, actor: StaffActor, db: DbSession) -> FacultyInsightOut:
    return await service.faculty_insight(db, actor, attempt_id)


@router.get(
    "/me/attempts/{attempt_id}/feedback", response_model=StudentInsightOut, summary="My personal feedback"
)
async def my_feedback(
    attempt_id: uuid.UUID, actor: StudentActor, db: DbSession, settings: AppSettings
) -> StudentInsightOut:
    return await service.student_insight(db, actor, attempt_id, settings)


@router.post(
    "/insights/{insight_id}/feedback", response_model=Message, summary="Faculty: does this insight fit?"
)
async def insight_feedback(
    insight_id: uuid.UUID, body: FeedbackIn, actor: StaffActor, db: DbSession
) -> Message:
    await service.record_feedback(db, actor, insight_id, body.feedback)
    return Message(message="Thanks, your feedback has been recorded.")


@router.post(
    "/insights/{insight_id}/flag", response_model=Message, summary="Student: this doesn't sound like me"
)
async def flag_insight(insight_id: uuid.UUID, actor: StudentActor, db: DbSession) -> Message:
    await service.student_flag_inaccurate(db, actor, insight_id)
    return Message(message="Thanks for telling us. Your faculty will see this.")


@router.get(
    "/attempts/{attempt_id}/replay", response_model=AttemptReplay, summary="Attempt timeline (faculty)"
)
async def attempt_replay(attempt_id: uuid.UUID, actor: StaffActor, db: DbSession) -> AttemptReplay:
    return await service.attempt_replay(db, actor, attempt_id)


@router.get("/students/{student_id}/progress", response_model=StudentProgress)
async def student_progress(
    student_id: uuid.UUID, offering_id: uuid.UUID, actor: CurrentActor, db: DbSession
) -> StudentProgress:
    return await service.student_progress(db, actor, student_id, offering_id)


@router.post(
    "/students/{student_id}/mentoring-notes",
    response_model=MentoringNoteOut,
    status_code=status.HTTP_201_CREATED,
)
async def add_note(
    student_id: uuid.UUID, body: MentoringNoteIn, actor: StaffActor, db: DbSession
) -> MentoringNoteOut:
    return MentoringNoteOut.model_validate(
        await service.add_note(db, actor, student_id, body.body, body.offering_id)
    )


@router.get(
    "/students/{student_id}/mentoring-notes",
    response_model=list[MentoringNoteOut],
    summary="My private notes",
)
async def list_notes(student_id: uuid.UUID, actor: StaffActor, db: DbSession) -> list[MentoringNoteOut]:
    return [MentoringNoteOut.model_validate(n) for n in await service.list_notes(db, actor, student_id)]


@router.get(
    "/attempts/{attempt_id}/ai-preview",
    response_model=AiPreviewOut,
    summary="Exactly what an AI model would receive for this student's narrative (no call is made)",
)
async def ai_preview_attempt(
    attempt_id: uuid.UUID, actor: StaffActor, db: DbSession, settings: AppSettings
) -> AiPreviewOut:
    return await service.ai_preview_attempt(db, actor, attempt_id, settings)


@router.get(
    "/assessments/{assessment_id}/ai-preview",
    response_model=AiPreviewOut,
    summary="Class briefing packet and whole-assessment token estimate (no call is made)",
)
async def ai_preview_assessment(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession, settings: AppSettings
) -> AiPreviewOut:
    return await service.ai_preview_assessment(db, actor, assessment_id, settings)


@router.post(
    "/assessments/{assessment_id}/ai-briefing",
    response_model=AiBriefingOut,
    summary="Word the class briefing with the AI model (anonymised findings only; cached; checked)",
)
async def ai_briefing(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession, settings: AppSettings
) -> AiBriefingOut:
    return await service.ai_briefing(db, actor, assessment_id, settings)
