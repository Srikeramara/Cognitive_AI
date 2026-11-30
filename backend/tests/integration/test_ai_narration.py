"""AI wording of student feedback and the class briefing, with a fake model (no network).

The model only ever receives the anonymised findings packet; its output is used only if it passes the guard,
is cached by packet, and counts against the institute's monthly budget.
"""

from __future__ import annotations

from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.config import Environment, Settings
from pathwise.modules.analytics import service
from pathwise.modules.analytics.ai import service as ai_service
from pathwise.modules.analytics.ai.providers import Completion
from pathwise.modules.analytics.models import AiGeneration, AiGenerationStatus
from pathwise.modules.attempts.models import Attempt
from pathwise.modules.identity.models import User
from tests.integration.test_maintenance import _released_attempt

pytestmark = pytest.mark.integration
API = "/api/v1"


class FakeGemini:
    name = "gemini"
    model = "gemini-test-flash"

    def __init__(self, text: str) -> None:
        self.text = text
        self.packets: list[str] = []

    async def complete(self, *, system: str, user: str, max_tokens: int) -> Completion:
        self.packets.append(user)
        return Completion(text=self.text, input_tokens=300, output_tokens=80)


def _ai_settings(settings: Settings) -> Settings:
    return settings.model_copy(
        update={
            "ai_provider": "gemini",
            "ai_model": "gemini-test-flash",
            "ai_monthly_token_budget": 100_000,
            "environment": Environment.LOCAL,
        }
    )


async def _student(db: AsyncSession, attempt_id: str) -> Actor:
    attempt = await db.scalar(select(Attempt).where(Attempt.id == attempt_id))
    assert attempt is not None
    user = await db.get(User, attempt.student_id)
    assert user is not None
    return Actor(
        id=user.id,
        institution_id=user.institution_id,
        role=user.role,
        full_name=user.full_name,
        request_id=None,
        ip_address=None,
        user_agent=None,
    )


async def test_feedback_is_worded_by_the_model_when_it_passes_the_guard(
    client: AsyncClient, db: AsyncSession, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx, assessment_id, attempt_id = await _released_attempt(client, db)
    await client.post(f"{API}/assessments/{assessment_id}/analysis", headers=ctx["fac"])
    student = await _student(db, attempt_id)
    fake = FakeGemini(
        '{"summary": "You handled this test with care. Keep practising the topics still to learn.", "actions": []}'
    )
    monkeypatch.setattr(ai_service, "get_provider", lambda _settings: fake)

    first = await service.student_insight(db, student, attempt_id, _ai_settings(settings))
    assert first.summary_source == "ai" and first.summary.startswith("You handled this test with care")
    sent = fake.packets[0]
    assert student.full_name not in sent and "s0@ait.example" not in sent  # anonymised packet only
    again = await service.student_insight(db, student, attempt_id, _ai_settings(settings))
    assert (
        again.summary == first.summary and len(fake.packets) == 1
    )  # cached: unchanged findings cost nothing
    used = await db.scalar(
        select(func.count())
        .select_from(AiGeneration)
        .where(AiGeneration.status == AiGenerationStatus.GENERATED)
    )
    assert used == 1


async def test_labelling_or_invented_numbers_fall_back_to_the_template(
    client: AsyncClient, db: AsyncSession, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    ctx, assessment_id, attempt_id = await _released_attempt(client, db)
    await client.post(f"{API}/assessments/{assessment_id}/analysis", headers=ctx["fac"])
    student = await _student(db, attempt_id)
    template = (await service.student_insight(db, student, attempt_id, settings)).summary
    bad = FakeGemini('{"summary": "You were lazy and lost 37 marks.", "actions": []}')
    monkeypatch.setattr(ai_service, "get_provider", lambda _settings: bad)
    out = await service.student_insight(db, student, attempt_id, _ai_settings(settings))
    assert out.summary_source == "template" and out.summary == template
    rejected: Any = await db.scalar(
        select(AiGeneration).where(AiGeneration.status == AiGenerationStatus.REJECTED_BY_GUARD)
    )
    assert rejected is not None and any("lazy" in r for r in rejected.output["reasons"])


async def test_class_briefing_says_plainly_when_ai_is_off(client: AsyncClient, db: AsyncSession) -> None:
    ctx, assessment_id, _ = await _released_attempt(client, db)
    await client.post(f"{API}/assessments/{assessment_id}/analysis", headers=ctx["fac"])
    r = await client.post(f"{API}/assessments/{assessment_id}/ai-briefing", headers=ctx["fac"])
    assert r.status_code == 200 and r.json()["available"] is False and "turned off" in r.json()["note"]
