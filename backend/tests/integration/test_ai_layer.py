"""AI layer: packet hygiene, guard, cache, budget and fallback, with a fake provider (no external calls)."""

from __future__ import annotations

import json
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.core.config import Settings
from pathwise.modules.analytics.ai import guard, packets
from pathwise.modules.analytics.ai import service as ai
from pathwise.modules.analytics.ai.providers import Completion, DisabledProvider
from pathwise.modules.analytics.models import AiGeneration, AiGenerationStatus
from tests.conftest import make_institution

pytestmark = pytest.mark.integration

DETAILS: dict[str, Any] = {
    "findings": [
        {
            "id": "F1",
            "code": "MISCONCEPTION",
            "audience": ["student", "faculty"],
            "impact_marks": 4.0,
            "items": [3, 7, 9, 12],
            "positive": False,
            "student_text": "You picked…",
            "evidence": {
                "tag": "ignores the mole ratio",
                "hits": 4,
                "exposures": 5,
                "high_confidence": 3,
                "item_ids": ["secret-id"],
            },
        },
        {
            "id": "F2",
            "code": "UNUSUAL_PATTERN",
            "audience": ["faculty"],
            "impact_marks": 0.0,
            "items": [],
            "positive": False,
            "student_text": "",
            "evidence": {"lz": -2.1},
        },
    ],
    "marks_impact": {
        "total_lost": 9.0,
        "recoverable": 4.0,
        "causes": [{"cause": "misconception", "marks": 4.0, "items": [3, 7, 9, 12]}],
    },
    "mastery": [{"topic": "Molar mass", "label": "secure", "now": 1.0}],
}


def _packet() -> dict[str, Any]:
    return packets.student_packet(
        course_code="CY1101",
        assessment_code="UT-3",
        marks="19/28",
        details=DETAILS,
        pattern="fast_but_error_prone",
    )


def test_packet_is_small_anonymous_and_student_safe() -> None:
    packet = _packet()
    text = packets.canonical(packet)
    assert packets.estimate_tokens(text) < 400
    assert "secret-id" not in text  # ids dropped
    assert "UNUSUAL_PATTERN" not in text  # faculty-only findings never reach a student narrative
    assert packet["findings"][0]["facts"]["tag"] == "ignores the mole ratio"
    # Lesson from the first real Gemini run: pattern names and raw statistics leaked into students' paragraphs.
    assert "pattern" not in packet and "fast_but_error_prone" not in text
    assert not any(
        isinstance(v, float) and v.is_integer() for v in packet["marks_lost"].values() if v is not None
    )


def _check(raw: str) -> guard.GuardResult:
    return guard.check(
        raw, _packet(), text_key="summary", list_key="actions", ref_key="finding", max_words=90, student=True
    )


def test_student_text_may_not_name_the_pattern_or_quote_statistics() -> None:
    """Seen in the first real run: 'a fast but error-prone pattern', 'accuracy of 0.69', '6.0 marks'."""
    for text in (
        "The test showed a fast but error-prone pattern.",
        "Your accuracy was 0.69 when you were sure.",
        "You gained 4.0 marks by reviewing.",
        "Responses were slow and incorrect.",
        "A positive bias showed when confident.",
    ):
        assert any(
            "engine term or statistic" in r
            for r in _check(json.dumps({"summary": text, "actions": []})).reasons
        ), text
    assert _check(json.dumps({"summary": "Reviewing your answers helped on 4 questions.", "actions": []})).ok


def test_guard_accepts_faithful_output_and_rejects_invention() -> None:
    good = json.dumps(
        {
            "summary": "You chose the trap that ignores the mole ratio on 4 of 5 questions; "
            "fixing it is worth 4 marks.",
            "actions": [{"finding": "F1", "text": "Redo questions 3, 7, 9 and 12 slowly."}],
        }
    )
    assert _check(good).ok
    invented = json.dumps({"summary": "You lost 15 marks to this.", "actions": []})
    assert "number not in the packet: 15" in _check(invented).reasons
    labelled = json.dumps({"summary": "You are a careless person.", "actions": []})
    assert any("labelling" in r for r in _check(labelled).reasons)
    unknown = json.dumps({"summary": "Fine.", "actions": [{"finding": "F9", "text": "x"}]})
    assert any("unknown finding" in r for r in _check(unknown).reasons)
    assert _check("not json").reasons == ["not valid JSON"]


class FakeProvider:
    name, model = "fake", "fake-1"

    def __init__(self, reply: str) -> None:
        self.reply, self.calls = reply, 0

    async def complete(self, *, system: str, user: str, max_tokens: int) -> Completion:
        self.calls += 1
        assert "ONLY facts in the packet" in system and "CY1101" in user
        return Completion(self.reply, input_tokens=420, output_tokens=120)


async def test_narrate_caches_respects_budget_and_falls_back(db: AsyncSession) -> None:
    inst, _ = await make_institution(db)
    settings = Settings(
        ai_provider="gemini",  # any enabled provider; the test passes its own fake one to narrate()
        ai_monthly_token_budget=5_000,
        jwt_secret="test-secret-test-secret-test-secret-123",
    )  # type: ignore[arg-type]
    good = json.dumps(
        {
            "summary": "Fixing the mole ratio trap is worth 4 marks.",
            "actions": [{"finding": "F1", "text": "Redo question 7."}],
        }
    )
    provider = FakeProvider(good)
    first = await ai.narrate(
        db, settings, institution_id=inst.id, subject_id=None, packet=_packet(), provider=provider
    )
    second = await ai.narrate(
        db, settings, institution_id=inst.id, subject_id=None, packet=_packet(), provider=provider
    )
    assert first == second and first is not None and provider.calls == 1  # cached

    bad = FakeProvider(json.dumps({"summary": "You lost 99 marks.", "actions": []}))
    changed = {**_packet(), "marks": "18/28"}
    assert (
        await ai.narrate(db, settings, institution_id=inst.id, subject_id=None, packet=changed, provider=bad)
        is None
    )

    tight = settings.model_copy(update={"ai_monthly_token_budget": 600})
    other = {**_packet(), "marks": "17/28"}
    assert (
        await ai.narrate(db, tight, institution_id=inst.id, subject_id=None, packet=other, provider=provider)
        is None
    )
    assert provider.calls == 1  # budget stopped the call

    off = await ai.narrate(
        db, settings, institution_id=inst.id, subject_id=None, packet=_packet(), provider=DisabledProvider()
    )
    assert off is None
    statuses = dict(
        (await db.execute(select(AiGeneration.status, func.count()).group_by(AiGeneration.status))).all()
    )
    assert statuses == {
        AiGenerationStatus.GENERATED: 1,
        AiGenerationStatus.REJECTED_BY_GUARD: 1,
        AiGenerationStatus.BUDGET_EXCEEDED: 1,
    }


def test_preview_estimates_cost_without_calling_anything() -> None:
    settings = Settings(
        ai_input_cost_per_mtok=1.0,
        ai_output_cost_per_mtok=5.0,
        jwt_secret="test-secret-test-secret-test-secret-123",
    )  # type: ignore[arg-type]
    p = ai.preview(settings, _packet())
    assert not p.enabled and "Nothing is sent" in p.note
    expected = ((p.system_tokens + p.packet_tokens) * 1.0 + p.max_output_tokens * 5.0) / 1_000_000
    assert p.estimated_cost == pytest.approx(expected, rel=1e-3)


def test_no_ai_text_may_assume_the_readers_gender() -> None:
    """Seen in the first real class briefing: it opened with 'Sir, here is the summary'."""
    for text in ("Sir, here is the summary.", "Dear Madam, the class did well.", "Thank you ma'am."):
        reasons = _check(json.dumps({"summary": text, "actions": []})).reasons
        assert any("gendered form of address" in r for r in reasons), text
    assert _check(json.dumps({"summary": "Here is the summary of your test.", "actions": []})).ok
    assert _check(json.dumps({"summary": "Check each step so you don't miss easy marks.", "actions": []})).ok
