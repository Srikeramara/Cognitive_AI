from __future__ import annotations

import uuid

from fastapi import APIRouter, status
from fastapi.responses import Response as HttpResponse

from pathwise.api.deps import AdminActor, DbSession, StaffActor, StudentActor
from pathwise.core.schemas import Message
from pathwise.modules.attainment import service
from pathwise.modules.attainment.schemas import (
    ActionIn,
    ActionOut,
    CourseAttainment,
    EndSemesterIn,
    EndSemesterResult,
    EndSemesterSheet,
    InstitutionAttainment,
    MySurvey,
    SurveyResponseIn,
    SurveyStatus,
)

router = APIRouter(tags=["attainment"])


@router.get(
    "/offerings/{offering_id}/attainment",
    response_model=CourseAttainment,
    summary="CO and PO attainment for a class, across its tests, the end-semester exam and the exit survey",
)
async def course_attainment(offering_id: uuid.UUID, actor: StaffActor, db: DbSession) -> CourseAttainment:
    return await service.course_attainment(db, actor, offering_id)


@router.get(
    "/offerings/{offering_id}/exports/attainment.csv",
    summary="Course attainment sheet for the course file (CSV)",
    response_class=HttpResponse,
    responses={200: {"content": {"text/csv": {}}}},
)
async def export_attainment(offering_id: uuid.UUID, actor: StaffActor, db: DbSession) -> HttpResponse:
    file = await service.attainment_sheet(db, actor, offering_id)
    return HttpResponse(
        content=file.content.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{file.filename}"'},
    )


@router.get("/offerings/{offering_id}/end-semester-marks", response_model=EndSemesterSheet)
async def end_semester_sheet(offering_id: uuid.UUID, actor: StaffActor, db: DbSession) -> EndSemesterSheet:
    return await service.end_semester_sheet(db, actor, offering_id)


@router.put(
    "/offerings/{offering_id}/end-semester-marks",
    response_model=EndSemesterResult,
    summary="Enter the end-semester (university) totals by roll number",
)
async def save_end_semester(
    offering_id: uuid.UUID, body: EndSemesterIn, actor: StaffActor, db: DbSession
) -> EndSemesterResult:
    return await service.save_end_semester(db, actor, offering_id, body)


@router.post("/offerings/{offering_id}/exit-survey/open", response_model=SurveyStatus)
async def open_survey(offering_id: uuid.UUID, actor: StaffActor, db: DbSession) -> SurveyStatus:
    return await service.set_survey(db, actor, offering_id, open_=True)


@router.post("/offerings/{offering_id}/exit-survey/close", response_model=SurveyStatus)
async def close_survey(offering_id: uuid.UUID, actor: StaffActor, db: DbSession) -> SurveyStatus:
    return await service.set_survey(db, actor, offering_id, open_=False)


@router.post(
    "/offerings/{offering_id}/attainment-actions",
    response_model=ActionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Record what was done about an attainment gap",
)
async def add_action(offering_id: uuid.UUID, body: ActionIn, actor: StaffActor, db: DbSession) -> ActionOut:
    return await service.add_action(db, actor, offering_id, body)


@router.put("/attainment-actions/{action_id}", response_model=ActionOut)
async def update_action(action_id: uuid.UUID, body: ActionIn, actor: StaffActor, db: DbSession) -> ActionOut:
    return await service.update_action(db, actor, action_id, body)


@router.delete("/attainment-actions/{action_id}", response_model=Message)
async def delete_action(action_id: uuid.UUID, actor: StaffActor, db: DbSession) -> Message:
    await service.delete_action(db, actor, action_id)
    return Message(message="Removed.")


@router.get(
    "/me/exit-surveys", response_model=list[MySurvey], summary="Course-exit surveys open for the student"
)
async def my_surveys(actor: StudentActor, db: DbSession) -> list[MySurvey]:
    return await service.my_surveys(db, actor)


@router.post(
    "/offerings/{offering_id}/exit-survey/responses",
    response_model=Message,
    status_code=status.HTTP_201_CREATED,
    summary="Student: answer (or change) the course-exit survey while it is open",
)
async def answer_survey(
    offering_id: uuid.UUID, body: SurveyResponseIn, actor: StudentActor, db: DbSession
) -> Message:
    await service.answer_survey(db, actor, offering_id, body)
    return Message(message="Thank you. Your answers are counted, not shown against your name.")


@router.get(
    "/institution/attainment",
    response_model=InstitutionAttainment,
    summary="Admin: attainment of every class, and each programme's POs across its courses",
)
async def institution_attainment(actor: AdminActor, db: DbSession) -> InstitutionAttainment:
    return await service.institution_attainment(db, actor)
