"""Regression tests for issues found while building the faculty and admin screens."""

from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.integration.test_assessment_lifecycle import _setup

pytestmark = pytest.mark.integration
API = "/api/v1"


async def test_editing_mcq_keeps_option_ids_and_handles_add_remove(
    client: AsyncClient, db: AsyncSession
) -> None:
    ctx = await _setup(client, db, n_students=1)
    fac, q = ctx["fac"], ctx["questions"][0]
    ids = {o["label"]: o["id"] for o in q["options"]}
    body = {
        k: q[k]
        for k in (
            "topic_id",
            "course_outcome_id",
            "question_type",
            "difficulty",
            "cognitive_demand",
            "bloom_level",
            "expected_time_seconds",
            "default_marks",
        )
    }
    body |= {
        "stem": "Which reactant is limiting? (edited)",
        "options": [
            {"label": "A", "body": "N2 (edited)", "is_correct": True},
            {"label": "C", "body": "NH3", "distractor_rationale": "product, not reactant"},
        ],
    }
    edited = await client.put(f"{API}/questions/{q['id']}", headers=fac, json=body)
    assert edited.status_code == 200, edited.text
    out = edited.json()
    assert out["version"] == 2
    assert [o["label"] for o in out["options"]] == ["A", "C"]
    a = next(o for o in out["options"] if o["label"] == "A")
    assert a["id"] == ids["A"] and a["body"] == "N2 (edited)"  # same row, updated in place

    body["options"] = [{"label": "A", "body": "N2", "is_correct": True}, {"label": "B", "body": "H2"}]
    again = await client.put(f"{API}/questions/{q['id']}", headers=fac, json=body)
    assert again.status_code == 200, again.text
    assert [o["label"] for o in again.json()["options"]] == ["A", "B"]


async def test_close_before_opening_empty_paper_analysed_at_and_topic_approval(
    client: AsyncClient, db: AsyncSession
) -> None:
    ctx = await _setup(client, db, n_students=1)
    fac, questions = ctx["fac"], ctx["questions"]
    later = datetime.now(UTC) + timedelta(days=2)
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "Unit Test 3",
                "assessment_type": "unit_test",
                "duration_minutes": 20,
                "opens_at": later.isoformat(),
                "closes_at": (later + timedelta(hours=2)).isoformat(),
            },
        )
    ).json()
    url = f"{API}/assessments/{a['id']}/items"
    assert (
        await client.put(url, headers=fac, json={"items": [{"question_id": questions[0]["id"]}]})
    ).status_code == 200
    cleared = await client.put(url, headers=fac, json={"items": []})
    assert cleared.status_code == 200 and cleared.json()["items"] == []

    await client.put(url, headers=fac, json={"items": [{"question_id": questions[0]["id"]}]})
    await client.post(
        f"{API}/questions/{questions[0]['id']}/status", headers=fac, json={"status": "approved"}
    )
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200
    closed = await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)
    assert closed.status_code == 200, closed.text
    body = closed.json()
    assert body["status"] == "closed" and body["opens_at"] < body["closes_at"]
    assert body["analysed_at"] is None

    await client.post(f"{API}/assessments/{a['id']}/analysis", headers=fac)
    detail = (await client.get(f"{API}/assessments/{a['id']}", headers=fac)).json()
    assert detail["analysed_at"] is not None

    topic = ctx["topic"]
    patched = await client.patch(
        f"{API}/topics/{topic['id']}", headers=fac, json={"approved": False, "title": "Limiting reagents"}
    )
    assert patched.json()["approved"] is False and patched.json()["title"] == "Limiting reagents"
    course = (await client.get(f"{API}/courses/{ctx['course']['id']}", headers=fac)).json()
    co = course["outcomes"][0]
    co_out = await client.patch(
        f"{API}/outcomes/{co['id']}", headers=fac, json={"bloom_level": 4, "approved": True}
    )
    assert co_out.json()["bloom_label"] == "BTL-4 Analyse"
