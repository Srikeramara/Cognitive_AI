"""AI narration orchestration: preview, cache, budget, provider call, guard, fallback, usage log."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.core.config import Settings
from pathwise.core.logging import get_logger
from pathwise.modules.analytics.ai import guard, packets, prompts
from pathwise.modules.analytics.ai.providers import LLMProvider, get_provider
from pathwise.modules.analytics.models import AiGeneration, AiGenerationStatus

log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class Scope:
    system: str
    text_key: str
    list_key: str
    ref_key: str
    max_words: int


SCOPES = {
    "student_feedback": Scope(prompts.STUDENT_SYSTEM, "summary", "actions", "finding", 90),
    "class_briefing": Scope(prompts.CLASS_SYSTEM, "briefing", "plan", "move", 120),
}


@dataclass(frozen=True, slots=True)
class Preview:
    enabled: bool
    provider: str
    model: str
    scope: str
    packet: dict[str, Any]
    system_tokens: int
    packet_tokens: int
    max_output_tokens: int
    estimated_cost: float
    note: str


def preview(settings: Settings, packet: dict[str, Any]) -> Preview:
    scope = SCOPES[packet["scope"]]
    system_tokens = packets.estimate_tokens(scope.system)
    packet_tokens = packets.estimate_tokens(packets.canonical(packet))
    cost = (
        (system_tokens + packet_tokens) * settings.ai_input_cost_per_mtok
        + settings.ai_max_output_tokens * settings.ai_output_cost_per_mtok
    ) / 1_000_000
    enabled = settings.ai_provider != "disabled"
    return Preview(
        enabled=enabled,
        provider=settings.ai_provider,
        model=settings.ai_model or "none",
        scope=packet["scope"],
        packet=packet,
        system_tokens=system_tokens,
        packet_tokens=packet_tokens,
        max_output_tokens=settings.ai_max_output_tokens,
        estimated_cost=round(cost, 6),
        note=(
            "AI narration is on. Output is checked against this packet before use."
            if enabled
            else "AI narration is off. Nothing is sent anywhere; students and faculty see the deterministic wording."
        ),
    )


async def _tokens_this_month(db: AsyncSession, institution_id: uuid.UUID) -> int:
    start = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    total = await db.scalar(
        select(func.coalesce(func.sum(AiGeneration.input_tokens + AiGeneration.output_tokens), 0)).where(
            AiGeneration.institution_id == institution_id, AiGeneration.created_at >= start
        )
    )
    return int(total or 0)


async def narrate(  # noqa: PLR0911 - each early return is a documented fallback
    db: AsyncSession,
    settings: Settings,
    *,
    institution_id: uuid.UUID,
    subject_id: uuid.UUID | None,
    packet: dict[str, Any],
    provider: LLMProvider | None = None,
) -> dict[str, Any] | None:
    """Return a guarded AI narrative, or None (caller uses the deterministic template)."""
    try:
        provider = provider or get_provider(settings)
    except Exception as exc:  # not signed in, misconfigured: the deterministic wording is used
        log.warning("ai_unavailable", error=f"{type(exc).__name__}: {str(exc)[:200]}")
        return None
    if provider.name == "disabled":
        return None
    scope = SCOPES[packet["scope"]]
    digest = packets.packet_hash(packet)
    cached = await db.scalar(
        select(AiGeneration).where(
            AiGeneration.scope == packet["scope"],
            AiGeneration.packet_hash == digest,
            AiGeneration.model == provider.model,
            AiGeneration.status == AiGenerationStatus.GENERATED,
        )
    )
    if cached:
        return cached.output  # unchanged findings cost nothing

    def record(
        status: AiGenerationStatus,
        input_tokens: int = 0,
        output_tokens: int = 0,
        output: dict[str, Any] | None = None,
    ) -> None:
        db.add(
            AiGeneration(
                institution_id=institution_id,
                scope=packet["scope"],
                subject_id=subject_id,
                packet_hash=digest,
                provider=provider.name,
                model=provider.model,
                status=status,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                output=output or {},
            )
        )

    estimate = (
        packets.estimate_tokens(scope.system + packets.canonical(packet)) + settings.ai_max_output_tokens
    )
    if await _tokens_this_month(db, institution_id) + estimate > settings.ai_monthly_token_budget:
        record(AiGenerationStatus.BUDGET_EXCEEDED)
        await db.flush()
        log.warning("ai_budget_exceeded", institution_id=str(institution_id), scope=packet["scope"])
        return None
    try:
        completion = await provider.complete(
            system=scope.system, user=packets.canonical(packet), max_tokens=settings.ai_max_output_tokens
        )
    except Exception as exc:
        record(AiGenerationStatus.PROVIDER_ERROR, output={"error": f"{type(exc).__name__}: {str(exc)[:300]}"})
        await db.flush()
        log.warning("ai_provider_error", scope=packet["scope"], error=type(exc).__name__)
        return None
    result = guard.check(
        completion.text,
        packet,
        text_key=scope.text_key,
        list_key=scope.list_key,
        ref_key=scope.ref_key,
        max_words=scope.max_words,
        student=packet["scope"] == "student_feedback",
    )
    if not result.ok or result.parsed is None:
        record(
            AiGenerationStatus.REJECTED_BY_GUARD,
            completion.input_tokens,
            completion.output_tokens,
            {"reasons": result.reasons},
        )
        await db.flush()  # rejected answers still used tokens: the budget sees them at once
        log.info("ai_output_rejected", scope=packet["scope"], reasons=result.reasons[:3])
        return None
    record(AiGenerationStatus.GENERATED, completion.input_tokens, completion.output_tokens, result.parsed)
    await db.flush()  # visible to the cache (and the budget) for the rest of this unit of work
    return result.parsed
