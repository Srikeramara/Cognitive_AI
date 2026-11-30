"""Audit trail writer and reader."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.modules.audit.models import AuditLog


async def record(
    db: AsyncSession,
    actor: Actor | None,
    action: str,
    entity_type: str,
    entity_id: uuid.UUID | None = None,
    *,
    institution_id: uuid.UUID | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    """Add an audit entry to the current unit of work (committed with the business change)."""
    db.add(
        AuditLog(
            institution_id=institution_id or (actor.institution_id if actor else None),
            actor_id=actor.id if actor else None,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details=details or {},
            request_id=actor.request_id if actor else None,
            ip_address=actor.ip_address if actor else None,
        )
    )


async def list_logs(
    db: AsyncSession, institution_id: uuid.UUID, *, limit: int, offset: int, action: str | None = None
) -> tuple[list[AuditLog], int]:
    stmt = select(AuditLog).where(AuditLog.institution_id == institution_id)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = await db.scalars(
        stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit).offset(offset)
    )
    return list(rows), total
