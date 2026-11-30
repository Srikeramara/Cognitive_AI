from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query

from pathwise.api.deps import AdminActor, DbSession
from pathwise.core.pagination import Page, PageParams, page_params
from pathwise.core.schemas import ApiModel
from pathwise.modules.audit import service

router = APIRouter(prefix="/audit-logs", tags=["audit"])


class AuditLogOut(ApiModel):
    id: int
    actor_id: uuid.UUID | None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    details: dict[str, Any]
    request_id: str | None
    ip_address: str | None
    created_at: datetime


@router.get("", response_model=Page[AuditLogOut], summary="Institution audit trail (admin)")
async def list_audit_logs(
    actor: AdminActor,
    db: DbSession,
    page: Annotated[PageParams, Depends(page_params)],
    action: Annotated[str | None, Query(max_length=64)] = None,
) -> Page[AuditLogOut]:
    rows, total = await service.list_logs(
        db, actor.institution_id, limit=page.limit, offset=page.offset, action=action
    )
    return Page(
        items=[AuditLogOut.model_validate(r) for r in rows], total=total, limit=page.limit, offset=page.offset
    )
