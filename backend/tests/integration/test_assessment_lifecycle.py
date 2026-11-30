"""End-to-end: course setup → question bank → publish → student attempt with events → analysis → release."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.modules.attempts.models import InteractionEvent
from pathwise.modules.privacy.models import ConsentPurpose, PrivacyNotice
from tests.conftest import PASSWORD, login, make_institution

pytestmark = pytest.mark.integration
API = "/api/v1"


async def _setup(client: AsyncClient, db: AsyncSession, n_students: int = 3) -> dict[str, Any]:
    inst, _ = await make_institution(db)
    db.add(
        PrivacyNotice(
            institution_id=inst.id,
            purpose=ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE,
            version="2026.1",
            body="We record timing and navigation during assessments.",
        )
    )
    await db.commit()
    admin = await login(client, "AIT", "admin@ait.example")

    term = (
        await client.post(
            f"{API}/terms",
            headers=admin,
            json={
                "name": "Odd Semester 2026-27",
                "academic_year": "2026-27",
                "term_type": "odd",
                "starts_on": "2026-07-15",
                "ends_on": "2026-12-20",
            },
        )
    ).json()
    course = (
        await client.post(
            f"{API}/courses",
            headers=admin,
            json={
                "code": "CY1101",
                "title": "Fundamentals of Chemistry",
                "lecture_hours": 3,
                "tutorial_hours": 1,
                "credits": 4,
            },
        )
    ).json()
    assert course["ltpc"] == "3-1-0-4"
    faculty = (
        await client.post(
            f"{API}/users",
            headers=admin,
            json={
                "email": "meera@ait.example",
                "full_name": "Dr. Meera Iyer",
                "role": "faculty",
                "password": PASSWORD,
                "faculty_profile": {"designation": "Assistant Professor"},
            },
        )
    ).json()
    rolls = []
    for i in range(n_students):
        roll = f"24CSE10{i:02d}"
        rolls.append(roll)
        r = await client.post(
            f"{API}/users",
            headers=admin,
            json={
                "email": f"s{i}@ait.example",
                "full_name": f"Student {i}",
                "role": "student",
                "password": PASSWORD,
                "student_profile": {"roll_number": roll, "admission_year": 2024},
            },
        )
        assert r.status_code == 201, r.text
    offering = (
        await client.post(
            f"{API}/offerings",
            headers=admin,
            json={
                "course_id": course["id"],
                "term_id": term["id"],
                "section": "A",
                "faculty_id": faculty["id"],
            },
        )
    ).json()

    fac = await login(client, "AIT", "meera@ait.example")
    enrol = (
        await client.post(
            f"{API}/offerings/{offering['id']}/enrolments",
            headers=fac,
            json={"roll_numbers": [*rolls, "24CSE9999"]},
        )
    ).json()
    assert enrol == {"enrolled": n_students, "already_enrolled": 0, "not_found": ["24CSE9999"]}

    co = (
        await client.post(
            f"{API}/courses/{course['id']}/outcomes",
            headers=fac,
            json={"code": "CO3", "statement": "Solve stoichiometric problems.", "bloom_level": 3},
        )
    ).json()
    assert co["bloom_label"] == "BTL-3 Apply"
    unit = (
        await client.post(
            f"{API}/courses/{course['id']}/units",
            headers=fac,
            json={"sequence": 3, "title": "Stoichiometry & Limiting Reagent"},
        )
    ).json()
    assert unit["roman"] == "III"
    topic = (
        await client.post(
            f"{API}/units/{unit['id']}/topics",
            headers=fac,
            json={"sequence": 1, "title": "Limiting reagent", "course_outcome_ids": [co["id"]]},
        )
    ).json()

    questions = []
    for i in range(5):
        q = await client.post(
            f"{API}/questions",
            headers=fac,
            json={
                "course_id": course["id"],
                "topic_id": topic["id"],
                "course_outcome_id": co["id"],
                "question_type": "mcq_single",
                "stem": f"Which reactant is limiting in case {i}?",
                "difficulty": "medium",
                "cognitive_demand": "application",
                "bloom_level": 4,
                "expected_time_seconds": 60,
                "default_marks": 2,
                "options": [
                    {"label": "A", "body": "N2", "is_correct": True},
                    {"label": "B", "body": "H2", "distractor_rationale": "ignores coefficients"},
                ],
            },
        )
        assert q.status_code == 201, q.text
        questions.append(q.json())
    return {
        "admin": admin,
        "fac": fac,
        "course": course,
        "offering": offering,
        "questions": questions,
        "rolls": rolls,
        "topic": topic,
    }


async def test_full_assessment_lifecycle(client: AsyncClient, db: AsyncSession) -> None:
    ctx = await _setup(client, db)
    fac, questions = ctx["fac"], ctx["questions"]
    now = datetime.now(UTC)

    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "Mid-Semester Examination 1",
                "short_code": "MSE-1",
                "assessment_type": "mid_semester",
                "duration_minutes": 30,
                "opens_at": (now - timedelta(minutes=5)).isoformat(),
                "closes_at": (now + timedelta(hours=2)).isoformat(),
                "shuffle_items": False,
                "blueprint": {"min_application_share": 0.3},
            },
        )
    ).json()
    detail = (
        await client.put(
            f"{API}/assessments/{a['id']}/items",
            headers=fac,
            json={"items": [{"question_id": q["id"]} for q in questions]},
        )
    ).json()
    assert detail["total_marks"] == 10

    check = (await client.get(f"{API}/assessments/{a['id']}/blueprint-check", headers=fac)).json()
    assert check["item_count"] == 5 and check["application_share"] == 1.0
    assert any("not yet approved" in w for w in check["warnings"])

    blocked = await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)
    assert blocked.status_code == 422 and "approved" in blocked.json()["detail"]
    for q in questions:
        r = await client.post(f"{API}/questions/{q['id']}/status", headers=fac, json={"status": "approved"})
        assert r.json()["status"] == "approved"
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).json()[
        "status"
    ] == "published"
    assert (
        await client.put(
            f"{API}/assessments/{a['id']}/items",
            headers=fac,
            json={"items": [{"question_id": questions[0]["id"]}]},
        )
    ).status_code == 422

    # Student 0 consents and answers 4/5 correctly with events; student 1 declines capture.
    attempts = {}
    for idx, consent in [(0, True), (1, False)]:
        s = await login(client, "AIT", f"s{idx}@ait.example")
        mine = (await client.get(f"{API}/me/assessments", headers=s)).json()
        assert mine[0]["can_start"] is True
        paper = (
            await client.post(
                f"{API}/assessments/{a['id']}/attempts",
                headers=s,
                json={"interaction_capture_consent": consent},
            )
        ).json()
        assert paper["interaction_capture_enabled"] is consent
        assert all("is_correct" not in o for item in paper["items"] for o in item["options"])
        resumed = (
            await client.post(
                f"{API}/assessments/{a['id']}/attempts",
                headers=s,
                json={"interaction_capture_consent": consent},
            )
        ).json()
        assert resumed["attempt_id"] == paper["attempt_id"]  # resume, not a second attempt

        events, seq, t = [], 0, 0
        for n, item in enumerate(paper["items"]):
            right = next(o for o in item["options"] if o["body"] == "N2")
            wrong = next(o for o in item["options"] if o["body"] == "H2")
            choice = wrong if n == 4 else right
            r = await client.put(
                f"{API}/attempts/{paper['attempt_id']}/responses/{item['item_id']}",
                headers=s,
                json={"selected_option_ids": [choice["id"]], "confidence": "high"},
            )
            assert r.status_code == 200, r.text
            events += [
                {
                    "sequence_no": seq,
                    "event_type": "item_view",
                    "item_id": item["item_id"],
                    "client_offset_ms": t,
                },
                {
                    "sequence_no": seq + 1,
                    "event_type": "answer_select",
                    "item_id": item["item_id"],
                    "client_offset_ms": t + 30_000,
                },
            ]
            seq, t = seq + 2, t + 100_000  # 100 s per item vs 60 s expected → slow
        events.append({"sequence_no": seq, "event_type": "submit", "client_offset_ms": t})
        batch = (
            await client.post(
                f"{API}/attempts/{paper['attempt_id']}/events", headers=s, json={"events": events}
            )
        ).json()
        if consent:
            assert batch == {"accepted": len(events), "duplicates": 0, "capture_enabled": True}
            again = (
                await client.post(
                    f"{API}/attempts/{paper['attempt_id']}/events", headers=s, json={"events": events[:3]}
                )
            ).json()
            assert again["accepted"] == 0 and again["duplicates"] == 3  # idempotent retries
        else:
            assert batch["capture_enabled"] is False
        receipt = (await client.post(f"{API}/attempts/{paper['attempt_id']}/submit", headers=s)).json()
        assert receipt["answered"] == 5 and receipt["status"] == "submitted"
        hidden = await client.get(f"{API}/attempts/{paper['attempt_id']}/result", headers=s)
        assert hidden.status_code == 403  # marks hidden until release
        attempts[idx] = (paper["attempt_id"], s)

    stored = await db.scalar(select(func.count()).select_from(InteractionEvent))
    assert stored == 11  # only the consenting student's events

    # Student 2 starts but never submits: closing auto-submits.
    s2 = await login(client, "AIT", "s2@ait.example")
    open_attempt = (
        await client.post(
            f"{API}/assessments/{a['id']}/attempts", headers=s2, json={"interaction_capture_consent": True}
        )
    ).json()
    assert (await client.post(f"{API}/assessments/{a['id']}/analysis", headers=fac)).status_code == 422
    assert (await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)).json()["status"] == "closed"
    assert (
        await client.post(f"{API}/attempts/{open_attempt['attempt_id']}/submit", headers=s2)
    ).status_code == 422

    run = (await client.post(f"{API}/assessments/{a['id']}/analysis", headers=fac)).json()
    assert run["attempts_analysed"] == 3 and run["engine_version"] == "engine-v2"

    ci = (await client.get(f"{API}/assessments/{a['id']}/class-insights", headers=fac)).json()
    assert ci["submissions"] == 3 and ci["enrolled"] == 3
    assert ci["pattern_counts"]["correct_but_slow"] == 1
    assert ci["co_attainment"][0]["code"] == "CO3"

    attempt0, s0 = attempts[0]
    insight = (await client.get(f"{API}/attempts/{attempt0}/insight", headers=fac)).json()
    assert insight["pattern"] == "correct_but_slow" and insight["accuracy"] == 0.8
    assert insight["time_ratio"] == pytest.approx(100 / 60, abs=0.01)
    assert "not a diagnosis" in insight["summary_for_faculty"]
    assert insight["details"]["alternative_explanations"]

    declined = (await client.get(f"{API}/attempts/{attempts[1][0]}/insight", headers=fac)).json()
    assert declined["pattern"] == "insufficient_data" and declined["time_ratio"] is None

    replay = (await client.get(f"{API}/attempts/{attempt0}/replay", headers=fac)).json()
    assert len(replay["segments"]) == 5 and replay["segments"][0]["end_ms"] == 100_000

    assert (await client.get(f"{API}/me/attempts/{attempt0}/feedback", headers=s0)).status_code == 403
    assert (await client.post(f"{API}/assessments/{a['id']}/release-results", headers=fac)).status_code == 200
    feedback = (await client.get(f"{API}/me/attempts/{attempt0}/feedback", headers=s0)).json()
    assert "speed gap, not a knowledge gap" in feedback["summary"]
    assert "Time on each question vs expected time" in feedback["signals_used"]
    assert "summary_for_faculty" not in feedback
    result = (await client.get(f"{API}/attempts/{attempt0}/result", headers=s0)).json()
    assert result["marks_obtained"] == 8 and result["percentage"] == 80.0

    fb = await client.post(
        f"{API}/insights/{insight['id']}/feedback", headers=fac, json={"feedback": "matches"}
    )
    assert fb.status_code == 200
    rerun = await client.post(f"{API}/assessments/{a['id']}/analysis", headers=fac)
    assert rerun.status_code == 200
    kept = (await client.get(f"{API}/attempts/{attempt0}/insight", headers=fac)).json()
    assert kept["faculty_feedback"] == "matches"  # re-running preserves human feedback

    export = (await client.get(f"{API}/privacy/me/export", headers=s0)).json()
    assert export["consents"][0]["purpose"] == "assessment_interaction_capture"
    assert len(export["responses"]) == 5

    logs = (await client.get(f"{API}/audit-logs", headers=ctx["admin"], params={"limit": 200})).json()
    actions = {entry["action"] for entry in logs["items"]}
    assert {
        "assessment.published",
        "attempt.submitted",
        "analysis.run",
        "insight.viewed",
        "consent.granted",
        "privacy.data_exported",
    } <= actions


async def test_course_structure_rules(client: AsyncClient, db: AsyncSession) -> None:
    ctx = await _setup(client, db, n_students=1)
    fac, course = ctx["fac"], ctx["course"]
    detail = (await client.get(f"{API}/courses/{course['id']}", headers=fac)).json()
    unit = detail["units"][0]
    second = (
        await client.post(
            f"{API}/units/{unit['id']}/topics", headers=fac, json={"sequence": 2, "title": "Percent yield"}
        )
    ).json()
    first = ctx["topic"]
    ok = await client.post(
        f"{API}/topics/{second['id']}/prerequisites", headers=fac, json={"prerequisite_topic_id": first["id"]}
    )
    assert ok.status_code == 201
    cycle = await client.post(
        f"{API}/topics/{first['id']}/prerequisites", headers=fac, json={"prerequisite_topic_id": second["id"]}
    )
    assert cycle.status_code == 422 and "cycle" in cycle.json()["detail"]

    readiness = (await client.get(f"{API}/courses/{course['id']}/readiness", headers=fac)).json()
    assert readiness["questions"] == 5 and readiness["questions_fully_tagged_pct"] == 100.0

    bad_q = await client.post(
        f"{API}/questions",
        headers=fac,
        json={
            "course_id": course["id"],
            "topic_id": first["id"],
            "question_type": "mcq_single",
            "stem": "Two keys?",
            "difficulty": "easy",
            "cognitive_demand": "concept",
            "bloom_level": 1,
            "expected_time_seconds": 30,
            "options": [
                {"label": "A", "body": "x", "is_correct": True},
                {"label": "B", "body": "y", "is_correct": True},
            ],
        },
    )
    assert bad_q.status_code == 422

    upload = await client.post(
        f"{API}/courses/{course['id']}/materials",
        headers=fac,
        files={"file": ("CY1101_Syllabus.txt", b"Unit I: Atomic structure", "text/plain")},
    )
    assert upload.status_code == 201 and upload.json()["size_bytes"] == 24
    exe = await client.post(
        f"{API}/courses/{course['id']}/materials",
        headers=fac,
        files={"file": ("run.exe", b"MZ", "application/octet-stream")},
    )
    assert exe.status_code == 422
