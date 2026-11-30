from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status

from pathwise.api.deps import DbSession, StaffActor
from pathwise.core.pagination import Page, PageParams, page_params
from pathwise.modules.question_bank import service
from pathwise.modules.question_bank.models import QuestionStatus
from pathwise.modules.question_bank.schemas import (
    QuestionCreate,
    QuestionOut,
    QuestionStatusChange,
    QuestionUpdate,
)

router = APIRouter(prefix="/questions", tags=["question bank"])


@router.post("", response_model=QuestionOut, status_code=status.HTTP_201_CREATED)
async def create_question(body: QuestionCreate, actor: StaffActor, db: DbSession) -> QuestionOut:
    return QuestionOut.model_validate(await service.create_question(db, actor, body))


@router.get("", response_model=Page[QuestionOut])
async def list_questions(
    course_id: uuid.UUID,
    actor: StaffActor,
    db: DbSession,
    page: Annotated[PageParams, Depends(page_params)],
    topic_id: uuid.UUID | None = None,
    status: QuestionStatus | None = None,
) -> Page[QuestionOut]:
    rows, total = await service.list_questions(
        db, actor, course_id=course_id, topic_id=topic_id, status=status, limit=page.limit, offset=page.offset
    )
    return Page(
        items=[QuestionOut.model_validate(q) for q in rows], total=total, limit=page.limit, offset=page.offset
    )


@router.get("/{question_id}", response_model=QuestionOut)
async def get_question(question_id: uuid.UUID, actor: StaffActor, db: DbSession) -> QuestionOut:
    return QuestionOut.model_validate(await service.get_question(db, actor, question_id))


@router.put("/{question_id}", response_model=QuestionOut, summary="Edit a question (bumps version)")
async def update_question(
    question_id: uuid.UUID, body: QuestionUpdate, actor: StaffActor, db: DbSession
) -> QuestionOut:
    return QuestionOut.model_validate(await service.update_question(db, actor, question_id, body))


@router.post(
    "/{question_id}/status", response_model=QuestionOut, summary="Move through draft → review → approved"
)
async def change_status(
    question_id: uuid.UUID, body: QuestionStatusChange, actor: StaffActor, db: DbSession
) -> QuestionOut:
    return QuestionOut.model_validate(await service.change_status(db, actor, question_id, body.status))
