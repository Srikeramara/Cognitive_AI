from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, status
from pydantic import Field

from pathwise.api.deps import AdminActor, CurrentActor, DbSession
from pathwise.core.schemas import ApiModel, Message
from pathwise.modules.privacy import service
from pathwise.modules.privacy.models import ConsentPurpose

router = APIRouter(prefix="/privacy", tags=["privacy (DPDP)"])


class NoticeOut(ApiModel):
    id: uuid.UUID
    purpose: ConsentPurpose
    version: str
    language: str
    body: str
    effective_from: datetime


class ConsentOut(ApiModel):
    id: uuid.UUID
    purpose: ConsentPurpose
    notice_id: uuid.UUID
    granted_at: datetime
    withdrawn_at: datetime | None


class ConsentIn(ApiModel):
    purpose: ConsentPurpose


@router.get("/notices/{purpose}", response_model=NoticeOut, summary="Current consent notice for a purpose")
async def get_notice(purpose: ConsentPurpose, actor: CurrentActor, db: DbSession) -> NoticeOut:
    return NoticeOut.model_validate(await service.current_notice(db, actor.institution_id, purpose))


@router.get("/me/consents", response_model=list[ConsentOut])
async def my_consents(actor: CurrentActor, db: DbSession) -> list[ConsentOut]:
    return [ConsentOut.model_validate(c) for c in await service.list_consents(db, actor)]


@router.post("/me/consents", response_model=ConsentOut, status_code=status.HTTP_201_CREATED)
async def grant_consent(body: ConsentIn, actor: CurrentActor, db: DbSession) -> ConsentOut:
    return ConsentOut.model_validate(await service.grant(db, actor, body.purpose))


@router.delete("/me/consents/{purpose}", response_model=Message, summary="Withdraw consent")
async def withdraw_consent(purpose: ConsentPurpose, actor: CurrentActor, db: DbSession) -> Message:
    await service.withdraw(db, actor, purpose)
    return Message(
        message="Consent withdrawn. Future assessments will not record interaction data for this purpose."
    )


@router.get("/me/export", summary="Download everything Pathwise holds about you (right to access)")
async def export_my_data(actor: CurrentActor, db: DbSession) -> dict[str, Any]:
    return await service.export_my_data(db, actor)


class NoticeCreate(ApiModel):
    purpose: ConsentPurpose
    version: str = Field(min_length=1, max_length=16, examples=["2026.2"])
    body: str = Field(min_length=20, max_length=10_000)
    language: str = Field(default="en-IN", max_length=8)


@router.get("/notices", response_model=list[NoticeOut], summary="All notice versions (admin)")
async def list_notices(actor: AdminActor, db: DbSession) -> list[NoticeOut]:
    return [NoticeOut.model_validate(n) for n in await service.list_notices(db, actor)]


@router.post(
    "/notices",
    response_model=NoticeOut,
    status_code=status.HTTP_201_CREATED,
    summary="Publish a new consent notice version (admin)",
)
async def publish_notice(body: NoticeCreate, actor: AdminActor, db: DbSession) -> NoticeOut:
    notice = await service.publish_notice(
        db, actor, body.purpose, version=body.version, body=body.body, language=body.language
    )
    return NoticeOut.model_validate(notice)
