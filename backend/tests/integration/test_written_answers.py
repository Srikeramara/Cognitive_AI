"""Written answers end to end: a university-style paper, faculty marking with a rubric, results release.

Mirrors how Indian college exams actually run: objective questions are auto-marked (with negative marking
where the paper says so), short answers auto-match an answer key when they can, long answers are marked
question by question against a rubric on anonymous scripts, and no result goes out until every answer
script is evaluated.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import login
from tests.integration.test_assessment_lifecycle import _setup

pytestmark = pytest.mark.integration
API = "/api/v1"

RUBRIC = [
    {"id": "c1", "label": "States the limiting reagent correctly", "kind": "criterion", "points": 4},
    {"id": "c2", "label": "Uses the mole ratio from the balanced equation", "kind": "criterion", "points": 4},
    {"id": "c3", "label": "Final answer with units", "kind": "criterion", "points": 2},
    {"id": "e-ratio", "label": "Ignores the mole ratio", "kind": "error", "points": 0},
    {"id": "e-units", "label": "Missing units", "kind": "error", "points": 1},
]


async def _question(
    client: AsyncClient, fac: dict[str, str], ctx: dict[str, Any], **fields: Any
) -> dict[str, Any]:
    body = {
        "course_id": ctx["course"]["id"],
        "topic_id": ctx["topic"]["id"],
        "difficulty": "medium",
        "cognitive_demand": "application",
        "bloom_level": 3,
        "expected_time_seconds": 120,
        **fields,
    }
    r = await client.post(f"{API}/questions", headers=fac, json=body)
    assert r.status_code == 201, r.text
    await client.post(f"{API}/questions/{r.json()['id']}/status", headers=fac, json={"status": "approved"})
    return r.json()


async def test_written_paper_is_marked_with_a_rubric_before_results_go_out(
    client: AsyncClient, db: AsyncSession
) -> None:
    """Guard, from the test-failure ledger (29 Nov 2026): this test once chose options by *position*, but
    option order is shuffled per student, so it passed only when three shuffles happened to line up
    (about 1 in 16). Options are chosen by their text."""
    ctx = await _setup(client, db, n_students=2)
    fac = ctx["fac"]

    # Validation reflects the exam formats.
    bad = await client.post(
        f"{API}/questions",
        headers=fac,
        json={
            "course_id": ctx["course"]["id"],
            "topic_id": ctx["topic"]["id"],
            "question_type": "long_answer",
            "stem": "Explain the limiting reagent concept.",
            "difficulty": "medium",
            "cognitive_demand": "concept",
            "bloom_level": 2,
            "expected_time_seconds": 600,
        },
    )
    # A rubric is encouraged, not required: paper exams are often marked question-wise without one.
    assert bad.status_code == 201, bad.text
    no_criteria = await client.post(
        f"{API}/questions",
        headers=fac,
        json={
            "course_id": ctx["course"]["id"],
            "topic_id": ctx["topic"]["id"],
            "question_type": "long_answer",
            "stem": "Explain the limiting reagent concept again.",
            "difficulty": "medium",
            "cognitive_demand": "concept",
            "bloom_level": 2,
            "expected_time_seconds": 600,
            "rubric": [{"id": "e1", "label": "Sign error", "kind": "error", "points": 0}],
        },
    )
    assert no_criteria.status_code == 422 and "at least one criterion" in no_criteria.text

    tf = await _question(
        client,
        fac,
        ctx,
        question_type="true_false",
        stem="The limiting reagent is always the reactant present in the smallest mass.",
        options=[
            {"label": "A", "body": "True", "distractor_rationale": "confuses mass with moles"},
            {"label": "B", "body": "False", "is_correct": True},
        ],
    )
    ar = await _question(
        client,
        fac,
        ctx,
        question_type="assertion_reason",
        stem="Assertion (A): Adding excess O2 does not increase the CO2 formed.\n"
        "Reason (R): The amount of product is fixed by the limiting reagent.",
        options=[
            {"label": "A", "body": "Both A and R are true, and R explains A", "is_correct": True},
            {"label": "B", "body": "Both A and R are true, but R does not explain A"},
            {"label": "C", "body": "A is true, R is false"},
            {"label": "D", "body": "A is false, R is true"},
        ],
    )
    short = await _question(
        client,
        fac,
        ctx,
        question_type="short_answer",
        stem="Name the reactant that is used up first in a reaction.",
        accepted_answers=["limiting reagent", "limiting reactant"],
    )
    long = await _question(
        client,
        fac,
        ctx,
        question_type="long_answer",
        stem="12.0 g of carbon burns in 16.0 g of oxygen. Find the limiting reagent and the mass of CO2 formed.",
        explanation="O2 is limiting (0.5 mol); 0.5 mol CO2 = 22.0 g.",
        rubric=RUBRIC,
        word_limit=250,
    )

    now = datetime.now(UTC)
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "Internal Assessment 2",
                "assessment_type": "unit_test",
                "duration_minutes": 90,
                "opens_at": (now - timedelta(minutes=5)).isoformat(),
                "closes_at": (now + timedelta(hours=3)).isoformat(),
                "shuffle_items": False,
            },
        )
    ).json()
    items = [
        {"question_id": tf["id"], "marks": 2, "negative_marks": 0.5},
        {"question_id": ar["id"], "marks": 2, "negative_marks": 0.5},
        {"question_id": short["id"], "marks": 2},
        {"question_id": long["id"], "marks": 13, "negative_marks": 3},  # ignored: written answers
    ]
    detail = (
        await client.put(f"{API}/assessments/{a['id']}/items", headers=fac, json={"items": items})
    ).json()
    assert [i["negative_marks"] for i in detail["items"]] == [0.5, 0.5, 0, 0]
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200

    async def sit(idx: int, answers: dict[str, Any]) -> None:
        s = await login(client, "AIT", f"s{idx}@ait.example")
        paper = (
            await client.post(
                f"{API}/assessments/{a['id']}/attempts",
                headers=s,
                json={"interaction_capture_consent": False},
            )
        ).json()
        assert [i["question_type"] for i in paper["items"]] == [
            "true_false",
            "assertion_reason",
            "short_answer",
            "long_answer",
        ]
        assert paper["items"][0]["negative_marks"] == 0.5 and paper["items"][3]["word_limit"] == 250
        by_type = {i["question_type"]: i for i in paper["items"]}
        for kind, value in answers.items():
            item = by_type[kind]
            body: dict[str, Any] = {"selected_option_ids": [], "numeric_value": None, "text_value": None}
            if kind in {"true_false", "assertion_reason"}:
                # Options are shuffled per student (to stop copying): choose by text, never by position.
                body["selected_option_ids"] = [next(o["id"] for o in item["options"] if o["body"] == value)]
            else:
                body["text_value"] = value
            r = await client.put(
                f"{API}/attempts/{paper['attempt_id']}/responses/{item['item_id']}", headers=s, json=body
            )
            assert r.status_code == 200, r.text
        receipt = (await client.post(f"{API}/attempts/{paper['attempt_id']}/submit", headers=s)).json()
        assert receipt["status"] == "submitted"

    # s0: wrong true/false (-0.5), right A–R, short answer in the key, a decent long answer.
    await sit(
        0,
        {
            "true_false": "True",
            "assertion_reason": "Both A and R are true, and R explains A",
            "short_answer": "Limiting Reactant",
            "long_answer": "O2 is limiting: 16/32 = 0.5 mol. C + O2 -> CO2 so 0.5 mol CO2 = 22",
        },
    )
    # s1: right true/false, short answer in their own words (needs a human), a weak long answer.
    await sit(
        1,
        {
            "true_false": "False",
            "short_answer": "the one that runs out first",
            "long_answer": "Carbon is limiting so 44 g",
        },
    )

    # Results can't go out while scripts are being evaluated.
    await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)
    blocked = await client.post(f"{API}/assessments/{a['id']}/release-results", headers=fac)
    assert blocked.status_code == 422 and blocked.json()["pending_marking"] == 3
    # The faculty's list says what's left, so the next step reads "Mark 3 answers", not "release".
    listed = (
        await client.get(f"{API}/assessments", headers=fac, params={"offering_id": a["offering_id"]})
    ).json()
    assert next(x for x in listed if x["id"] == a["id"])["pending_marking"] == 3

    overview = (await client.get(f"{API}/assessments/{a['id']}/marking", headers=fac)).json()
    assert [(i["question_type"], i["answers"], i["marked"]) for i in overview["items"]] == [
        ("short_answer", 2, 1),  # s0's answer matched the key
        ("long_answer", 2, 0),
    ]
    assert overview["remaining"] == 3

    long_item = overview["items"][1]["item_id"]
    scripts = (await client.get(f"{API}/assessments/{a['id']}/marking/{long_item}", headers=fac)).json()
    assert scripts["explanation"].startswith("O2 is limiting")
    assert sorted(s["script"] for s in scripts["scripts"]) == [1, 2]
    assert "s0@" not in str(scripts) and "Student" not in str(scripts)  # anonymous scripts
    strong = next(s for s in scripts["scripts"] if "0.5 mol" in s["text_value"])
    weak = next(s for s in scripts["scripts"] if "Carbon" in s["text_value"])

    marked = await client.put(
        f"{API}/responses/{strong['response_id']}/marks",
        headers=fac,
        json={
            "rubric_item_ids": ["c1", "c2", "c3", "e-units"],
            "comment": "Good method. Always write g after 22.",
        },
    )
    assert marked.status_code == 200, marked.text
    assert marked.json()["marks_awarded"] == 11.7  # 13 x (10 - 1) / 10
    weak_mark = await client.put(
        f"{API}/responses/{weak['response_id']}/marks",
        headers=fac,
        json={"rubric_item_ids": ["c3", "e-ratio"]},
    )
    assert weak_mark.json()["marks_awarded"] == 2.6
    unknown = await client.put(
        f"{API}/responses/{weak['response_id']}/marks", headers=fac, json={"rubric_item_ids": ["nope"]}
    )
    assert unknown.status_code == 422

    short_item = overview["items"][0]["item_id"]
    short_scripts = (
        await client.get(f"{API}/assessments/{a['id']}/marking/{short_item}", headers=fac)
    ).json()
    auto = next(s for s in short_scripts["scripts"] if s["auto_matched"])
    assert auto["marks_awarded"] == 2
    own_words = next(s for s in short_scripts["scripts"] if not s["marked"])
    no_rubric = await client.put(f"{API}/responses/{own_words['response_id']}/marks", headers=fac, json={})
    assert no_rubric.status_code == 422 and "enter the marks" in no_rubric.text
    ok = await client.put(f"{API}/responses/{own_words['response_id']}/marks", headers=fac, json={"marks": 2})
    assert ok.json()["marks_awarded"] == 2

    assert (await client.get(f"{API}/assessments/{a['id']}/marking", headers=fac)).json()["remaining"] == 0
    listed = (
        await client.get(f"{API}/assessments", headers=fac, params={"offering_id": a["offering_id"]})
    ).json()
    assert next(x for x in listed if x["id"] == a["id"])["pending_marking"] == 0
    assert (await client.post(f"{API}/assessments/{a['id']}/release-results", headers=fac)).status_code == 200

    # The student sees marks, negative marking, and how their written answer was marked.
    s0 = await login(client, "AIT", "s0@ait.example")
    mine = (await client.get(f"{API}/me/assessments", headers=s0)).json()
    attempt_id = next(m for m in mine if m["assessment_id"] == a["id"])["latest_attempt_id"]
    result = (await client.get(f"{API}/attempts/{attempt_id}/result", headers=s0)).json()
    assert result["pending_manual_evaluation"] == 0
    assert result["marks_obtained"] == pytest.approx(-0.5 + 2 + 2 + 11.7)
    tf_item, *_, long_result = result["items"]
    assert tf_item["marks_awarded"] == -0.5 and tf_item["negative_marks"] == 0.5
    assert long_result["marker_comment"] == "Good method. Always write g after 22."
    feedback = {f["label"]: (f["kind"], f["met"]) for f in long_result["rubric_feedback"]}
    assert feedback["Uses the mole ratio from the balanced equation"] == ("criterion", True)
    assert feedback["Missing units"] == ("error", True)
    assert "Ignores the mole ratio" not in feedback  # errors the student didn't make aren't listed
