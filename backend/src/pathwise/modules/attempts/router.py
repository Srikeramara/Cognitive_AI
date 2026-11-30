from __future__ import annotations

import uuid

from fastapi import APIRouter, status
from fastapi.responses import Response as HttpResponse

from pathwise.api.deps import AdminActor, CurrentActor, DbSession, StaffActor, StudentActor
from pathwise.modules.attempts import exports, integrity, marking, moderation, paper, revaluation, service
from pathwise.modules.attempts.schemas import (
    AttemptPaper,
    AttemptResult,
    Colleague,
    EventBatch,
    EventBatchResult,
    IntegrityReport,
    IntegritySummaryRow,
    MarkIn,
    MarkingOverview,
    MarkingScript,
    MarksSheet,
    MarksSheetIn,
    ModerationAssignment,
    ModerationDecisionIn,
    ModerationOverview,
    ModerationScript,
    ModerationScripts,
    ModeratorIn,
    MyAssessment,
    ResponseIn,
    RevaluationBrief,
    RevaluationIn,
    RevaluationOut,
    RevaluationResolveIn,
    SavedResponse,
    ScriptsOut,
    SecondMarkIn,
    StartAttemptRequest,
    SubmissionReceipt,
)

router = APIRouter(tags=["attempts"])


@router.get(
    "/me/assessments", response_model=list[MyAssessment], summary="Assessments available to the student"
)
async def my_assessments(actor: StudentActor, db: DbSession) -> list[MyAssessment]:
    return await service.list_my_assessments(db, actor)


@router.post(
    "/assessments/{assessment_id}/attempts",
    response_model=AttemptPaper,
    status_code=status.HTTP_201_CREATED,
    summary="Start (or resume) an attempt",
)
async def start_attempt(
    assessment_id: uuid.UUID, body: StartAttemptRequest, actor: StudentActor, db: DbSession
) -> AttemptPaper:
    return await service.start_attempt(
        db, actor, assessment_id, capture_consent=body.interaction_capture_consent
    )


@router.get("/attempts/{attempt_id}", response_model=AttemptPaper, summary="Question paper and saved answers")
async def get_paper(attempt_id: uuid.UUID, actor: StudentActor, db: DbSession) -> AttemptPaper:
    return await service.get_paper(db, actor, attempt_id)


@router.put(
    "/attempts/{attempt_id}/responses/{item_id}", response_model=SavedResponse, summary="Save an answer"
)
async def save_response(
    attempt_id: uuid.UUID, item_id: uuid.UUID, body: ResponseIn, actor: StudentActor, db: DbSession
) -> SavedResponse:
    return await service.save_response(db, actor, attempt_id, item_id, body)


@router.post(
    "/attempts/{attempt_id}/events",
    response_model=EventBatchResult,
    summary="Upload a batch of interaction events (idempotent by sequence_no)",
)
async def ingest_events(
    attempt_id: uuid.UUID, body: EventBatch, actor: StudentActor, db: DbSession
) -> EventBatchResult:
    return await service.ingest_events(db, actor, attempt_id, body.events)


@router.post("/attempts/{attempt_id}/submit", response_model=SubmissionReceipt)
async def submit(attempt_id: uuid.UUID, actor: StudentActor, db: DbSession) -> SubmissionReceipt:
    return await service.submit(db, actor, attempt_id)


@router.get(
    "/attempts/{attempt_id}/result", response_model=AttemptResult, summary="Marks (after results release)"
)
async def get_result(attempt_id: uuid.UUID, actor: CurrentActor, db: DbSession) -> AttemptResult:
    return await service.get_result(db, actor, attempt_id)


@router.get(
    "/assessments/{assessment_id}/marking",
    response_model=MarkingOverview,
    summary="Written questions to mark, with progress",
)
async def marking_overview(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> MarkingOverview:
    return await marking.overview(db, actor, assessment_id)


@router.get(
    "/assessments/{assessment_id}/marking/{item_id}",
    response_model=ScriptsOut,
    summary="Every student's answer to one written question (anonymous scripts)",
)
async def marking_scripts(
    assessment_id: uuid.UUID, item_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> ScriptsOut:
    return await marking.scripts(db, actor, assessment_id, item_id)


@router.put(
    "/responses/{response_id}/marks",
    response_model=MarkingScript,
    summary="Mark a written answer against the rubric",
)
async def mark_response(
    response_id: uuid.UUID, body: MarkIn, actor: StaffActor, db: DbSession
) -> MarkingScript:
    return await marking.mark(db, actor, response_id, body)


@router.get(
    "/assessments/{assessment_id}/marks-sheet",
    response_model=MarksSheet,
    summary="Paper test: every student's question-wise marks",
)
async def marks_sheet(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> MarksSheet:
    return await paper.sheet(db, actor, assessment_id)


@router.put(
    "/assessments/{assessment_id}/marks-sheet",
    response_model=MarksSheet,
    summary="Paper test: save question-wise marks (rows not sent are left as they are)",
)
async def save_marks_sheet(
    assessment_id: uuid.UUID, body: MarksSheetIn, actor: StaffActor, db: DbSession
) -> MarksSheet:
    return await paper.save(db, actor, assessment_id, body)


def _download(file: exports.CsvFile) -> HttpResponse:
    return HttpResponse(
        content=file.content.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{file.filename}"'},
    )


@router.get(
    "/assessments/{assessment_id}/exports/marks.csv",
    summary="Question-wise marks register (CSV for Excel / the university or ERP)",
    response_class=HttpResponse,
    responses={200: {"content": {"text/csv": {}}}},
)
async def export_marks(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> HttpResponse:
    return _download(await exports.marks_register(db, actor, assessment_id))


@router.get(
    "/assessments/{assessment_id}/exports/co-attainment.csv",
    summary="CO attainment sheet for NBA / NAAC files (CSV)",
    response_class=HttpResponse,
    responses={200: {"content": {"text/csv": {}}}},
)
async def export_co_attainment(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> HttpResponse:
    return _download(await exports.co_attainment_sheet(db, actor, assessment_id))


# --- Revaluation ----------------------------------------------------------------------------


@router.post(
    "/attempts/{attempt_id}/items/{item_id}/revaluation",
    response_model=RevaluationBrief,
    status_code=status.HTTP_201_CREATED,
    summary="Student: ask for an answer to be re-marked (within the institute's window after results)",
)
async def request_revaluation(
    attempt_id: uuid.UUID, item_id: uuid.UUID, body: RevaluationIn, actor: StudentActor, db: DbSession
) -> RevaluationBrief:
    return await revaluation.request(db, actor, attempt_id, item_id, body)


@router.get("/assessments/{assessment_id}/revaluations", response_model=list[RevaluationOut])
async def list_revaluations(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> list[RevaluationOut]:
    return await revaluation.list_for_assessment(db, actor, assessment_id)


@router.put(
    "/revaluations/{request_id}",
    response_model=RevaluationBrief,
    summary="Re-mark the answer and reply to the student",
)
async def resolve_revaluation(
    request_id: uuid.UUID, body: RevaluationResolveIn, actor: StaffActor, db: DbSession
) -> RevaluationBrief:
    return await revaluation.resolve(db, actor, request_id, body)


# --- Moderation -----------------------------------------------------------------------------


@router.get("/assessments/{assessment_id}/moderators", response_model=list[Colleague])
async def moderator_choices(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> list[Colleague]:
    return await moderation.colleagues(db, actor, assessment_id)


@router.put("/assessments/{assessment_id}/moderator", response_model=Colleague | None)
async def set_moderator(
    assessment_id: uuid.UUID, body: ModeratorIn, actor: StaffActor, db: DbSession
) -> Colleague | None:
    return await moderation.set_moderator(db, actor, assessment_id, body)


@router.get("/assessments/{assessment_id}/moderation", response_model=ModerationOverview)
async def moderation_overview(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> ModerationOverview:
    return await moderation.overview(db, actor, assessment_id)


@router.get(
    "/assessments/{assessment_id}/moderation/{item_id}",
    response_model=ModerationScripts,
    summary="Moderator: the sample for one question, without the first marks (blind)",
)
async def moderation_scripts(
    assessment_id: uuid.UUID, item_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> ModerationScripts:
    return await moderation.scripts(db, actor, assessment_id, item_id)


@router.put("/responses/{response_id}/second-mark", response_model=ModerationScript)
async def second_mark(
    response_id: uuid.UUID, body: SecondMarkIn, actor: StaffActor, db: DbSession
) -> ModerationScript:
    return await moderation.second_mark(db, actor, response_id, body)


@router.post(
    "/responses/{response_id}/moderation-decision",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Teacher: keep the first mark or use the moderator's",
)
async def moderation_decision(
    response_id: uuid.UUID, body: ModerationDecisionIn, actor: StaffActor, db: DbSession
) -> None:
    await moderation.decide(db, actor, response_id, body)


@router.get("/me/moderation", response_model=list[ModerationAssignment])
async def my_moderation(actor: StaffActor, db: DbSession) -> list[ModerationAssignment]:
    return await moderation.assignments(db, actor)


# --- Writing integrity ----------------------------------------------------------------------


@router.get(
    "/assessments/{assessment_id}/integrity",
    response_model=IntegrityReport,
    summary="Signals that written answers weren't written in the exam box (evidence for a conversation, not proof)",
)
async def integrity_report(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> IntegrityReport:
    return await integrity.report(db, actor, assessment_id)


@router.get("/institution/integrity", response_model=list[IntegritySummaryRow])
async def integrity_summary(actor: AdminActor, db: DbSession) -> list[IntegritySummaryRow]:
    return await integrity.summary(db, actor)
