"""Acceptance test: 10 student scenarios (plus 40 ordinary classmates) through the real API.

Every student starts an attempt, saves answers and uploads interaction events exactly like the web
app. The faculty then closes the test and runs the analysis, and each scenario's diagnosis is checked
against its ground truth (see pathwise/cli/scenarios.py).
"""

from __future__ import annotations

import random
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.cli import scenarios as sc
from pathwise.cli.simulation import Behaviour, SimItem, SimOption, plan_attempt
from tests.conftest import PASSWORD, login, make_institution

pytestmark = pytest.mark.integration
API = "/api/v1"
COHORT = 40

TOPICS = {  # unit sequence → topics, in syllabus order
    2: ["Avogadro's number & the mole", "Molar mass", "Mass–mole–particle conversions"],
    3: ["Balancing equations", "Mole ratios & multi-step conversions", "Limiting reagent"],
    5: ["Types of chemical reactions"],
}
PREREQUISITES = [
    ("Mole ratios & multi-step conversions", "Mass–mole–particle conversions"),
    ("Limiting reagent", "Mole ratios & multi-step conversions"),
]


async def _setup_course(client: AsyncClient, db: AsyncSession, students: list[str]) -> dict[str, Any]:
    await make_institution(db)
    admin = await login(client, "AIT", "admin@ait.example")
    await client.post(
        f"{API}/privacy/notices",
        headers=admin,
        json={
            "purpose": "assessment_interaction_capture",
            "version": "1.0",
            "body": "We record time per question, navigation and answer changes to give you feedback.",
        },
    )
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
        await client.post(f"{API}/courses", headers=admin, json={"code": "CY1101", "title": "Chemistry"})
    ).json()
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
    bulk = await client.post(
        f"{API}/users/bulk",
        headers=admin,
        json={
            "users": [
                {
                    "email": f"{key}@ait.example",
                    "full_name": key.replace("_", " ").title(),
                    "role": "student",
                    "password": PASSWORD,
                    "student_profile": {"roll_number": f"24CSE{3000 + i}", "admission_year": 2024},
                }
                for i, key in enumerate(students)
            ]
        },
    )
    assert bulk.json()["created"] == len(students), bulk.text
    users = {r["email"].split("@")[0]: r["user_id"] for r in bulk.json()["rows"]}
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
    pwd_scenario = next(s for s in sc.SCENARIOS if s.key == "pwd")
    await client.post(
        f"{API}/students/{users['pwd']}/accommodations",
        headers=admin,
        json={
            "kind": "compensatory_time",
            "time_multiplier": pwd_scenario.behaviour.multiplier,
            "valid_from": datetime.now(UTC).date().isoformat(),
        },
    )

    fac = await login(client, "AIT", "meera@ait.example")
    await client.post(
        f"{API}/offerings/{offering['id']}/enrolments",
        headers=fac,
        json={"roll_numbers": [f"24CSE{3000 + i}" for i in range(len(students))]},
    )
    co = (
        await client.post(
            f"{API}/courses/{course['id']}/outcomes",
            headers=fac,
            json={"code": "CO3", "statement": "Solve stoichiometric problems.", "bloom_level": 3},
        )
    ).json()
    topic_ids: dict[str, str] = {}
    for seq, titles in TOPICS.items():
        unit = (
            await client.post(
                f"{API}/courses/{course['id']}/units",
                headers=fac,
                json={"sequence": seq, "title": f"Unit {seq}"},
            )
        ).json()
        for tseq, title in enumerate(titles, start=1):
            topic = (
                await client.post(
                    f"{API}/units/{unit['id']}/topics",
                    headers=fac,
                    json={"sequence": tseq, "title": title, "course_outcome_ids": [co["id"]]},
                )
            ).json()
            topic_ids[title] = topic["id"]
    for topic, prereq in PREREQUISITES:
        await client.post(
            f"{API}/topics/{topic_ids[topic]}/prerequisites",
            headers=fac,
            json={"prerequisite_topic_id": topic_ids[prereq]},
        )
    return {
        "admin": admin,
        "fac": fac,
        "course": course,
        "offering": offering,
        "topics": topic_ids,
        "co": co,
        "users": users,
    }


async def _build_paper(client: AsyncClient, ctx: dict[str, Any]) -> dict[str, Any]:
    fac, rng = ctx["fac"], random.Random(7)  # noqa: S311 - simulation, not security
    question_ids = []
    for g in sc.diagnostic_paper(rng):
        body = {
            "course_id": ctx["course"]["id"],
            "topic_id": ctx["topics"][g.topic],
            "course_outcome_id": ctx["co"]["id"],
            "question_type": g.question_type,
            "stem": g.stem,
            "explanation": g.explanation,
            "difficulty": g.difficulty,
            "cognitive_demand": g.demand,
            "bloom_level": g.bloom,
            "expected_time_seconds": g.expected_seconds,
            "default_marks": 1,
            "skills": g.skills,
            "numeric_answer": g.numeric_answer,
            "numeric_tolerance": g.numeric_tolerance,
            "answer_unit": g.unit,
            "options": [
                {
                    "label": o.label,
                    "body": o.body,
                    "is_correct": o.is_correct,
                    "distractor_rationale": o.rationale,
                }
                for o in g.options
            ],
        }
        r = await client.post(f"{API}/questions", headers=fac, json=body)
        assert r.status_code == 201, r.text
        question_ids.append(r.json()["id"])
        await client.post(
            f"{API}/questions/{r.json()['id']}/status", headers=fac, json={"status": "approved"}
        )
    now = datetime.now(UTC)
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": sc.DIAGNOSTIC_TITLE,
                "short_code": sc.DIAGNOSTIC_CODE,
                "assessment_type": "unit_test",
                "duration_minutes": sc.DIAGNOSTIC_MINUTES,
                "shuffle_items": False,
                "shuffle_options": False,
                "opens_at": (now - timedelta(minutes=5)).isoformat(),
                "closes_at": (now + timedelta(hours=3)).isoformat(),
            },
        )
    ).json()
    detail = (
        await client.put(
            f"{API}/assessments/{a['id']}/items",
            headers=fac,
            json={"items": [{"question_id": q} for q in question_ids]},
        )
    ).json()
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200
    sim_items = []
    for item in detail["items"]:
        q = (await client.get(f"{API}/questions/{item['question_id']}", headers=fac)).json()
        topic = next(t for t, tid in ctx["topics"].items() if tid == q["topic_id"])
        sim_items.append(
            SimItem(
                item_id=item["id"],
                number=item["position"],
                topic=topic,
                difficulty=q["difficulty"],
                demand=q["cognitive_demand"],
                expected_seconds=q["expected_time_seconds"],
                question_type=q["question_type"],
                options=tuple(
                    SimOption(o["id"], o["is_correct"], (o["distractor_rationale"] or "").lower() or None)
                    for o in q["options"]
                ),
                numeric_answer=q["numeric_answer"],
            )
        )
    return {"assessment": a, "items": {s.item_id: s for s in sim_items}}


async def _take(
    client: AsyncClient,
    email: str,
    assessment_id: str,
    items: dict[str, SimItem],
    behaviour: Behaviour,
    rng: random.Random,
) -> dict[str, Any]:
    s = await login(client, "AIT", email)
    paper = (
        await client.post(
            f"{API}/assessments/{assessment_id}/attempts",
            headers=s,
            json={"interaction_capture_consent": True},
        )
    ).json()
    allowed = int(
        (
            datetime.fromisoformat(paper["deadline_at"]) - datetime.fromisoformat(paper["started_at"])
        ).total_seconds()
        * 1000
    )
    ordered = [items[i["item_id"]] for i in paper["items"]]
    plan = plan_attempt(ordered, behaviour, rng, allowed)
    attempt = paper["attempt_id"]
    for item_id, ans in plan.answers.items():
        body = {
            "selected_option_ids": ans.option_ids,
            "numeric_value": ans.value,
            "confidence": ans.confidence,
        }
        r = await client.put(f"{API}/attempts/{attempt}/responses/{item_id}", headers=s, json=body)
        assert r.status_code == 200, r.text
    events = [
        {"sequence_no": i, "event_type": e, "item_id": item, "client_offset_ms": off, "payload": payload}
        for i, (e, item, off, payload) in enumerate(plan.events)
    ]
    r = await client.post(f"{API}/attempts/{attempt}/events", headers=s, json={"events": events})
    assert r.json()["accepted"] == len(events), r.text
    assert (await client.post(f"{API}/attempts/{attempt}/submit", headers=s)).status_code == 200
    return {"attempt_id": attempt, "multiplier": paper["time_multiplier"], "timed_out": plan.timed_out}


async def test_ten_student_scenarios_reach_the_expected_diagnosis(
    client: AsyncClient, db: AsyncSession
) -> None:
    keys = [s.key for s in sc.SCENARIOS] + [f"cohort_{i}" for i in range(COHORT)]
    ctx = await _setup_course(client, db, keys)
    paper = await _build_paper(client, ctx)
    aid = paper["assessment"]["id"]
    rng = random.Random(2026)  # noqa: S311
    taken: dict[str, dict[str, Any]] = {}
    for i in range(COHORT):
        taken[f"cohort_{i}"] = await _take(
            client, f"cohort_{i}@ait.example", aid, paper["items"], sc.cohort_behaviour(rng, i), rng
        )
    for scenario in sc.SCENARIOS:
        taken[scenario.key] = await _take(
            client,
            f"{scenario.key}@ait.example",
            aid,
            paper["items"],
            scenario.behaviour,
            random.Random(sum(map(ord, scenario.key))),  # noqa: S311
        )

    fac = ctx["fac"]
    assert (await client.post(f"{API}/assessments/{aid}/close", headers=fac)).status_code == 200
    run = (await client.post(f"{API}/assessments/{aid}/analysis", headers=fac)).json()
    assert run["attempts_analysed"] == COHORT + len(sc.SCENARIOS)

    failures: dict[str, list[str]] = {}
    summary = []
    for scenario in sc.SCENARIOS:
        insight = (
            await client.get(f"{API}/attempts/{taken[scenario.key]['attempt_id']}/insight", headers=fac)
        ).json()
        problems = sc.evaluate(scenario, insight, taken[scenario.key]["multiplier"])
        codes = [f["code"] for f in insight["details"]["findings"]]
        impact = insight["details"]["marks_impact"]
        summary.append(
            f"{scenario.title:<36} {insight['pattern']:<22} {', '.join(codes)} | lost {impact['total_lost']} "
            f"(recoverable {impact['recoverable']})"
        )
        if problems:
            failures[scenario.key] = problems
    print("\n" + "\n".join(summary))

    report = (await client.get(f"{API}/assessments/{aid}/report", headers=fac)).json()
    groups = {g["tag"]: g for g in report["report"]["groups"]}
    assert sc.MOLE_RATIO_TRAP in groups
    assert ctx["users"]["misconception"] in {s["student_id"] for s in groups[sc.MOLE_RATIO_TRAP]["students"]}
    talk = {t["student_id"] for t in report["report"]["talk_to_first"]}
    assert ctx["users"]["rapid"] in talk
    assert report["report"]["quality"]["kr20"] is not None
    quality = (await client.get(f"{API}/admin/assessment-quality", headers=ctx["admin"])).json()
    assert quality[0]["short_code"] == sc.DIAGNOSTIC_CODE and quality[0]["pwd_students"] == 1
    preview = (await client.get(f"{API}/assessments/{aid}/ai-preview", headers=fac)).json()
    assert preview["enabled"] is False and preview["assessment_estimate"]["calls"] == 51
    student_preview = (
        await client.get(f"{API}/attempts/{taken['misconception']['attempt_id']}/ai-preview", headers=fac)
    ).json()
    assert student_preview["packet_tokens"] < 400 and "Misconception" not in str(
        student_preview["packet"]
    ).replace("MISCONCEPTION", "")
    assert report["students"][ctx["users"]["rapid"]]["full_name"] == "Rapid"

    # The student sees their own, student-safe version (after release).
    await client.post(f"{API}/assessments/{aid}/release-results", headers=fac)
    s = await login(client, "AIT", "misconception@ait.example")
    feedback = (
        await client.get(f"{API}/me/attempts/{taken['misconception']['attempt_id']}/feedback", headers=s)
    ).json()
    assert any(m["tag"] == sc.MOLE_RATIO_TRAP for m in feedback["misconceptions"])
    assert feedback["marks_impact"]["total_lost"] > 0
    assert "theta" not in str(feedback) and "lz" not in feedback["habits"]

    assert not failures, failures
