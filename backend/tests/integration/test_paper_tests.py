"""Paper tests: an internal assessment written on paper, marks entered question-wise, analysed like any test.

The pattern most Indian colleges use: Part A short answers, Part B long answers with internal choice
("answer 11(a) OR 11(b)"). NBA's CO attainment needs these question-wise marks.
"""

from __future__ import annotations

import csv
import io
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import login
from tests.integration.test_assessment_lifecycle import _setup

pytestmark = pytest.mark.integration
API = "/api/v1"


async def _written(
    client: AsyncClient, fac: dict[str, str], ctx: dict[str, Any], stem: str, kind: str
) -> str:
    r = await client.post(
        f"{API}/questions",
        headers=fac,
        json={
            "course_id": ctx["course"]["id"],
            "topic_id": ctx["topic"]["id"],
            # Tagged like a real university paper (the CO column is printed and feeds CO attainment).
            "course_outcome_id": ctx["topic"]["course_outcome_ids"][0],
            "question_type": kind,
            "stem": stem,
            "difficulty": "medium",
            "cognitive_demand": "application",
            "bloom_level": 3,
            "expected_time_seconds": 600,
        },
    )
    assert r.status_code == 201, r.text
    await client.post(f"{API}/questions/{r.json()['id']}/status", headers=fac, json={"status": "approved"})
    return str(r.json()["id"])


async def test_paper_test_marks_entry_with_internal_choice_feeds_the_analysis(
    client: AsyncClient, db: AsyncSession
) -> None:
    ctx = await _setup(client, db, n_students=3)
    fac = ctx["fac"]
    q1 = await _written(client, fac, ctx, "Part A 1. Define limiting reagent.", "short_answer")
    q2 = await _written(client, fac, ctx, "Part A 2. State the law of conservation of mass.", "short_answer")
    q11a = await _written(
        client, fac, ctx, "11 (a) Derive the mass of CO2 formed from 12 g C.", "long_answer"
    )
    q11b = await _written(client, fac, ctx, "11 (b) Explain excess reagent with an example.", "long_answer")

    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "Internal Assessment 1 (written)",
                "short_code": "IA-1",
                "assessment_type": "unit_test",
                "delivery": "paper",
                "duration_minutes": 90,
            },
        )
    ).json()
    assert a["delivery"] == "paper"
    items = [
        {"question_id": q1, "marks": 2},
        {"question_id": q2, "marks": 2},
        {"question_id": q11a, "marks": 13, "choice_group": "11"},
        {"question_id": q11b, "marks": 13, "choice_group": "11"},
    ]
    detail = (
        await client.put(f"{API}/assessments/{a['id']}/items", headers=fac, json={"items": items})
    ).json()
    assert detail["total_marks"] == 17  # 2 + 2 + 13: the internal choice counts once

    # Marks can't be entered before the paper is frozen; a paper test needs no online window.
    early = await client.get(f"{API}/assessments/{a['id']}/marks-sheet", headers=fac)
    assert early.status_code == 200 and early.json()["editable"] is False
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200

    # Students can't sit a paper test online.
    s0 = await login(client, "AIT", "s0@ait.example")
    mine = (await client.get(f"{API}/me/assessments", headers=s0)).json()
    assert next(m for m in mine if m["assessment_id"] == a["id"])["can_start"] is False
    start = await client.post(
        f"{API}/assessments/{a['id']}/attempts", headers=s0, json={"interaction_capture_consent": True}
    )
    assert start.status_code == 422 and "written on paper" in start.text

    sheet = (await client.get(f"{API}/assessments/{a['id']}/marks-sheet", headers=fac)).json()
    assert sheet["editable"] and sheet["max_total"] == 17  # 2 + 2 + 13 (one of 11a / 11b)
    students = {r["roll_number"]: r["student_id"] for r in sheet["rows"]}
    assert len(students) == 3
    ids = [i["item_id"] for i in sheet["items"]]
    rolls = sorted(students)
    # Numbered as printed on the paper: the alternatives are 3(a) and 3(b), not Q3 and Q4.
    assert [i["label"] for i in sheet["items"]] == ["1", "2", "3(a)", "3(b)"]

    bad = await client.put(
        f"{API}/assessments/{a['id']}/marks-sheet",
        headers=fac,
        json={"rows": [{"student_id": students[rolls[0]], "marks": {ids[0]: 3, ids[3]: 14}}]},
    )
    assert bad.status_code == 422 and "Q1: 3.0 is outside 0 to 2" in str(bad.json()["problems"])
    assert "Q3(b): 14.0 is outside 0 to 13" in str(bad.json()["problems"])

    saved = await client.put(
        f"{API}/assessments/{a['id']}/marks-sheet",
        headers=fac,
        json={
            "rows": [
                # Answered 11(a) only.
                {
                    "student_id": students[rolls[0]],
                    "marks": {ids[0]: 2, ids[1]: 1.5, ids[2]: 11, ids[3]: None},
                },
                # Answered both alternatives: the better one counts (NBA practice).
                {"student_id": students[rolls[1]], "marks": {ids[0]: 0, ids[1]: 2, ids[2]: 4, ids[3]: 9}},
                {"student_id": students[rolls[2]], "absent": True},
            ]
        },
    )
    assert saved.status_code == 200, saved.text
    totals = {r["roll_number"]: (r["total"], r["entered"], r["absent"]) for r in saved.json()["rows"]}
    assert totals[rolls[0]] == (14.5, True, False)
    assert totals[rolls[1]] == (11.0, True, False)
    assert totals[rolls[2]] == (None, False, True)

    # Close, release (nothing to mark by hand), analyse: the paper test becomes an ordinary report.
    await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)
    assert (await client.post(f"{API}/assessments/{a['id']}/release-results", headers=fac)).status_code == 200
    run = await client.post(f"{API}/assessments/{a['id']}/analysis", headers=fac)
    assert run.status_code == 200 and run.json()["attempts_analysed"] == 2

    class_view = (await client.get(f"{API}/assessments/{a['id']}/class-insights", headers=fac)).json()
    first = next(p for p in class_view["scatter"] if p["student_id"] == students[rolls[0]])
    insight = (await client.get(f"{API}/attempts/{first['attempt_id']}/insight", headers=fac)).json()
    lost = {c["cause"]: c for c in insight["details"]["marks_impact"]["causes"]}
    # 11(b) wasn't chosen: it is not "left blank", and the losses add up to 17 - 14.5.
    assert "left_blank" not in lost
    assert insight["details"]["marks_impact"]["total_lost"] == 2.5
    assert insight["pattern"] == "insufficient_data"  # no timing on paper: no timing-based pattern

    s0_result = (await client.get(f"{API}/attempts/{first['attempt_id']}/result", headers=s0)).json()
    assert s0_result["marks_obtained"] == 14.5 and s0_result["max_marks"] == 17
    by_label = {i["label"]: i for i in s0_result["items"]}
    assert by_label["3(b)"]["chosen_instead"] == "3(a)"  # not "wrong": the other alternative was chosen
    assert by_label["3(a)"]["chosen_instead"] is None and by_label["1"]["chosen_instead"] is None


async def test_question_paper_prints_and_marks_and_co_attainment_download(
    client: AsyncClient, db: AsyncSession
) -> None:
    """The exam-hall paper (answers only in the marking scheme, which is audited) and the Excel exports."""
    await test_paper_test_marks_entry_with_internal_choice_feeds_the_analysis(client, db)
    fac = await login(client, "AIT", "meera@ait.example")
    offering = (await client.get(f"{API}/offerings", headers=fac)).json()[0]
    listed = (
        await client.get(f"{API}/assessments", headers=fac, params={"offering_id": offering["id"]})
    ).json()
    a = next(x for x in listed if x["delivery"] == "paper")

    paper = (await client.get(f"{API}/assessments/{a['id']}/print", headers=fac)).json()
    assert [i["label"] for i in paper["items"]] == ["1", "2", "3(a)", "3(b)"] and paper["max_marks"] == 17
    assert all(i["answer"] is None and i["rubric"] == [] for i in paper["items"])  # never in the paper itself
    assert all(o["is_correct"] is None for i in paper["items"] for o in i["options"])
    assert paper["items"][0]["course_outcome"] and paper["items"][0]["bloom_level"] >= 1
    scheme = (
        await client.get(f"{API}/assessments/{a['id']}/print", headers=fac, params={"scheme": True})
    ).json()
    # This paper is all written answers: no answer key, the scheme is the rubric (unit-tested in test_printing).
    assert scheme["scheme"] is True and [i["label"] for i in scheme["items"]] == ["1", "2", "3(a)", "3(b)"]
    audit = (
        await client.get(f"{API}/audit-logs", headers=await login(client, "AIT", "admin@ait.example"))
    ).text
    assert "assessment.scheme_printed" in audit

    marks = await client.get(f"{API}/assessments/{a['id']}/exports/marks.csv", headers=fac)
    assert marks.status_code == 200 and marks.headers["content-type"].startswith("text/csv")
    assert 'filename="' in marks.headers["content-disposition"]
    text = marks.content.decode("utf-8")
    assert text.startswith("﻿")  # Excel reads UTF-8 names correctly
    header, *rows = [line.split(",") for line in text.lstrip("﻿").strip().split("\r\n")]
    assert header[:2] == ["Roll No", "Name"] and "Q3(a) (/13)" in header and header[-1] == "Status"
    assert sorted(r[-1] for r in rows) == ["Absent", "Submitted", "Submitted"]
    assert any(r[header.index("Total")] == "14.5" for r in rows)

    co = await client.get(f"{API}/assessments/{a['id']}/exports/co-attainment.csv", headers=fac)
    sheet = list(csv.reader(io.StringIO(co.content.decode("utf-8").lstrip("\ufeff"))))
    head = next(i for i, row in enumerate(sheet) if row[:3] == ["CO", "Statement", "Questions"])
    co3 = next(row for row in sheet[head:] if row[0] == "CO3")
    # 14.5/17 = 85.3 % and 11/17 = 64.7 % (the better of 3(a)/3(b)): both attain at 60 % -> level 3.
    assert co3[2:] == ["Q1, Q2, Q3(a), Q3(b)", "2", "75", "2", "100", "3"]
    student = await login(client, "AIT", "s0@ait.example")
    assert (
        await client.get(f"{API}/assessments/{a['id']}/exports/marks.csv", headers=student)
    ).status_code == 403
    assert (await client.get(f"{API}/assessments/{a['id']}/print", headers=student)).status_code == 403
