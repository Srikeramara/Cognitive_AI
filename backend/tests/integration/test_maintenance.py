"""Storage housekeeping: archive old raw events without changing any report, prune ended sessions,
compress API responses, and keep health probes out of the access log."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.cli import maintenance
from pathwise.core.config import Settings
from pathwise.modules.assessments.models import Assessment
from pathwise.modules.attempts.models import Attempt, InteractionEvent
from pathwise.modules.identity.models import AuthSession
from tests.conftest import login
from tests.integration.test_assessment_lifecycle import _setup

pytestmark = pytest.mark.integration
API = "/api/v1"


async def _released_attempt(client: AsyncClient, db: AsyncSession) -> tuple[dict[str, Any], str, str]:
    ctx = await _setup(client, db, n_students=1)
    fac, questions = ctx["fac"], ctx["questions"]
    now = datetime.now(UTC)
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "Quiz on stoichiometry",
                "assessment_type": "quiz",
                "duration_minutes": 30,
                "opens_at": (now - timedelta(minutes=5)).isoformat(),
                "closes_at": (now + timedelta(hours=1)).isoformat(),
            },
        )
    ).json()
    await client.put(
        f"{API}/assessments/{a['id']}/items",
        headers=fac,
        json={"items": [{"question_id": q["id"]} for q in questions]},
    )
    for q in questions:
        await client.post(f"{API}/questions/{q['id']}/status", headers=fac, json={"status": "approved"})
    await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)
    s = await login(client, "AIT", "s0@ait.example")
    paper = (
        await client.post(
            f"{API}/assessments/{a['id']}/attempts",
            headers={**s, "User-Agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile"},
            json={"interaction_capture_consent": True},
        )
    ).json()
    events = []
    for n, item in enumerate(paper["items"], start=1):
        events += [
            {
                "sequence_no": 2 * n - 1,
                "event_type": "item_view",
                "item_id": item["item_id"],
                "client_offset_ms": n * 40_000,
            },
            {
                "sequence_no": 2 * n,
                "event_type": "answer_select",
                "item_id": item["item_id"],
                "client_offset_ms": n * 40_000 + 20_000,
                "payload": {"option_ids": [item["options"][0]["id"]]},
            },
        ]
        await client.put(
            f"{API}/attempts/{paper['attempt_id']}/responses/{item['item_id']}",
            headers=s,
            json={
                "selected_option_ids": [item["options"][0]["id"]],
                "numeric_value": None,
                "text_value": None,
            },
        )
    batch = await client.post(
        f"{API}/attempts/{paper['attempt_id']}/events",
        headers={**s, "User-Agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile"},
        json={"events": events},
    )
    assert batch.status_code == 200, batch.text
    await client.post(f"{API}/attempts/{paper['attempt_id']}/submit", headers=s)
    await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)
    await client.post(f"{API}/assessments/{a['id']}/release-results", headers=fac)
    return ctx, a["id"], paper["attempt_id"]


async def test_old_raw_events_are_archived_without_changing_the_analysis(
    client: AsyncClient, db: AsyncSession, settings: Settings
) -> None:
    ctx, assessment_id, attempt_id = await _released_attempt(client, db)
    fac = ctx["fac"]
    attempt = await db.scalar(select(Attempt).where(Attempt.id == attempt_id))
    assert attempt is not None and attempt.active_time_ms == 220_000  # saved at submission
    assert attempt.client_info and "Android" in attempt.client_info
    with_device = await db.scalar(
        select(func.count()).select_from(InteractionEvent).where(InteractionEvent.client_info.is_not(None))
    )
    assert with_device == 1  # the device is stored once, not on every event

    before = (await client.post(f"{API}/assessments/{assessment_id}/analysis", headers=fac)).json()
    insight_before = (await client.get(f"{API}/attempts/{attempt_id}/insight", headers=fac)).json()

    # A year and a day after results were released, the raw events are archived.
    await db.execute(
        update(Assessment)
        .where(Assessment.id == assessment_id)
        .values(results_released_at=datetime.now(UTC) - timedelta(days=366))
    )
    await db.commit()
    dry = await maintenance.run(db, settings, dry_run=True)
    assert dry["events"] == 10
    assert (await maintenance.run(db, settings, dry_run=False))["events"] == 10
    remaining = await db.scalar(select(func.count()).select_from(InteractionEvent))
    assert remaining == 0

    after = (await client.post(f"{API}/assessments/{assessment_id}/analysis", headers=fac)).json()
    insight_after = (await client.get(f"{API}/attempts/{attempt_id}/insight", headers=fac)).json()
    assert after["attempts_analysed"] == before["attempts_analysed"]
    for key in ("pattern", "accuracy", "time_ratio"):
        assert insight_after[key] == insight_before[key]
    assert insight_after["details"]["pacing"] == insight_before["details"]["pacing"]
    replay = (await client.get(f"{API}/attempts/{attempt_id}/replay", headers=fac)).json()
    assert replay["archived"] is True and replay["segments"] == []


async def test_ended_sessions_are_pruned_and_live_ones_kept(
    client: AsyncClient, db: AsyncSession, settings: Settings
) -> None:
    await _setup(client, db, n_students=1)
    await login(client, "AIT", "s0@ait.example")
    now = datetime.now(UTC)
    sessions = list(await db.scalars(select(AuthSession)))
    assert len(sessions) >= 2
    old, *live = sessions
    await db.execute(
        update(AuthSession).where(AuthSession.id == old.id).values(revoked_at=now - timedelta(days=31))
    )
    await db.commit()
    assert (await maintenance.run(db, settings, dry_run=False))["sessions"] == 1
    left = {s.id for s in await db.scalars(select(AuthSession))}
    assert old.id not in left and {s.id for s in live} <= left


async def test_large_responses_are_compressed_and_health_probes_stay_quiet(
    client: AsyncClient, db: AsyncSession, caplog: pytest.LogCaptureFixture
) -> None:
    ctx = await _setup(client, db, n_students=1)
    r = await client.get(
        f"{API}/questions",
        headers={**ctx["fac"], "Accept-Encoding": "gzip"},
        params={"course_id": ctx["course"]["id"]},
    )
    assert r.status_code == 200 and r.headers.get("content-encoding") == "gzip"
    small = await client.get("/health/live", headers={"Accept-Encoding": "gzip"})
    assert "content-encoding" not in small.headers  # tiny responses aren't worth compressing

    caplog.set_level(logging.INFO, logger="pathwise.access")
    caplog.clear()
    await client.get("/health/live")
    await client.get(f"{API}/auth/me")  # 401: still logged
    paths = [getattr(rec, "msg", {}) for rec in caplog.records]
    text = " ".join(str(p) for p in paths)
    assert "/health/live" not in text and "/api/v1/auth/me" in text
