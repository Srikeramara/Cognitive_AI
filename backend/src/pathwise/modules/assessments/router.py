from __future__ import annotations

import uuid

from fastapi import APIRouter, status

from pathwise.api.deps import CurrentActor, DbSession, StaffActor
from pathwise.modules.assessments import printing, service
from pathwise.modules.assessments.models import AssessmentStatus
from pathwise.modules.assessments.schemas import (
    AssessmentCreate,
    AssessmentDetail,
    AssessmentOut,
    AssessmentUpdate,
    BlueprintCheck,
    ItemsReplace,
    PrintablePaper,
)
from pathwise.modules.attempts import marking, revaluation
from pathwise.modules.attempts import service as attempts_service

router = APIRouter(prefix="/assessments", tags=["assessments"])
MARKABLE = (AssessmentStatus.PUBLISHED, AssessmentStatus.CLOSED)


@router.post("", response_model=AssessmentOut, status_code=status.HTTP_201_CREATED)
async def create_assessment(body: AssessmentCreate, actor: StaffActor, db: DbSession) -> AssessmentOut:
    return AssessmentOut.model_validate(await service.create_assessment(db, actor, body))


@router.get("", response_model=list[AssessmentOut], summary="Assessments of a class")
async def list_assessments(offering_id: uuid.UUID, actor: CurrentActor, db: DbSession) -> list[AssessmentOut]:
    rows = [AssessmentOut.model_validate(a) for a in await service.list_assessments(db, actor, offering_id)]
    if not actor.is_student:  # so the list can say "Mark 22 answers" instead of "Analyse and release"
        pending = await marking.pending_counts(db, [a.id for a in rows if a.status in MARKABLE])
        requests = await revaluation.pending_counts(
            db, [a.id for a in rows if a.status == AssessmentStatus.RESULTS_RELEASED]
        )
        for a in rows:
            a.pending_marking = pending.get(a.id, 0)
            a.pending_revaluations = requests.get(a.id, 0)
    return rows


@router.get("/{assessment_id}", response_model=AssessmentDetail, summary="Assessment with items (staff)")
async def get_assessment(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> AssessmentDetail:
    return await service.get_detail(db, actor, assessment_id)


@router.get(
    "/{assessment_id}/print",
    response_model=PrintablePaper,
    summary="The question paper as printed (scheme=true adds answers and rubric; recorded in the audit trail)",
)
async def print_paper(
    assessment_id: uuid.UUID, actor: StaffActor, db: DbSession, scheme: bool = False
) -> PrintablePaper:
    return await printing.printable(db, actor, assessment_id, scheme=scheme)


@router.put("/{assessment_id}", response_model=AssessmentOut, summary="Edit a draft assessment")
async def update_assessment(
    assessment_id: uuid.UUID, body: AssessmentUpdate, actor: StaffActor, db: DbSession
) -> AssessmentOut:
    return AssessmentOut.model_validate(await service.update_assessment(db, actor, assessment_id, body))


@router.put("/{assessment_id}/items", response_model=AssessmentDetail, summary="Replace the question paper")
async def replace_items(
    assessment_id: uuid.UUID, body: ItemsReplace, actor: StaffActor, db: DbSession
) -> AssessmentDetail:
    await service.replace_items(db, actor, assessment_id, body.items)
    return await service.get_detail(db, actor, assessment_id)


@router.get(
    "/{assessment_id}/blueprint-check", response_model=BlueprintCheck, summary="Coverage & effort check"
)
async def blueprint_check(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> BlueprintCheck:
    return await service.blueprint_check(db, actor, assessment_id)


@router.post("/{assessment_id}/publish", response_model=AssessmentOut)
async def publish(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> AssessmentOut:
    return AssessmentOut.model_validate(await service.publish(db, actor, assessment_id))


@router.post("/{assessment_id}/close", response_model=AssessmentOut)
async def close(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> AssessmentOut:
    """Close the window and auto-submit any attempts still in progress."""
    assessment = await service.close(db, actor, assessment_id)
    await attempts_service.finalise_open_attempts(db, assessment_id)
    return AssessmentOut.model_validate(assessment)


@router.post("/{assessment_id}/release-results", response_model=AssessmentOut)
async def release_results(assessment_id: uuid.UUID, actor: StaffActor, db: DbSession) -> AssessmentOut:
    return AssessmentOut.model_validate(await service.release_results(db, actor, assessment_id))
