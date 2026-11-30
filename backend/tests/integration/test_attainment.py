"""The accreditation pack: course-level CO attainment, the end-semester exam, the course-exit survey,
PO attainment, the action-taken record, and the institute roll-up.

Marks below are chosen so every figure can be checked by hand (the way an NBA evaluator would):
a student attains a CO at 60% of its marks; the class is at level 1 / 2 / 3 when 50 / 60 / 70% attain.
"""

from __future__ import annotations

import csv
import io
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.modules.academics.models import CourseOffering
from tests.conftest import PASSWORD, login
from tests.integration.test_assessment_lifecycle import _setup

pytestmark = pytest.mark.integration
API = "/api/v1"


async def _question(client: AsyncClient, fac: dict[str, str], ctx: dict[str, Any], co: str, stem: str) -> str:
    r = await client.post(
        f"{API}/questions",
        headers=fac,
        json={
            "course_id": ctx["course"]["id"],
            "topic_id": ctx["topic"]["id"],
            "course_outcome_id": co,
            "question_type": "long_answer",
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


async def _paper(
    client: AsyncClient,
    fac: dict[str, str],
    ctx: dict[str, Any],
    *,
    code: str,
    kind: str,
    questions: list[tuple[str, float]],
    marks: dict[str, list[float] | None],
    close: bool = True,
) -> str:
    """A paper test with one question per CO; ``marks`` are per roll number (None = absent)."""
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": f"Internal {code}",
                "short_code": code,
                "assessment_type": kind,
                "delivery": "paper",
                "duration_minutes": 60,
            },
        )
    ).json()
    await client.put(
        f"{API}/assessments/{a['id']}/items",
        headers=fac,
        json={"items": [{"question_id": q, "marks": m} for q, m in questions]},
    )
    if not marks:
        return str(a["id"])  # left as a draft
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200
    sheet = (await client.get(f"{API}/assessments/{a['id']}/marks-sheet", headers=fac)).json()
    students = {r["roll_number"]: r["student_id"] for r in sheet["rows"]}
    ids = [i["item_id"] for i in sheet["items"]]
    rows = [
        {"student_id": students[roll], "absent": True}
        if given is None
        else {"student_id": students[roll], "marks": dict(zip(ids, given, strict=True))}
        for roll, given in marks.items()
    ]
    saved = await client.put(f"{API}/assessments/{a['id']}/marks-sheet", headers=fac, json={"rows": rows})
    assert saved.status_code == 200, saved.text
    if close:
        assert (await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)).status_code == 200
    return str(a["id"])


async def _class(client: AsyncClient, db: AsyncSession) -> dict[str, Any]:
    """Six students, two COs, a programme with two POs, and the CO-PO matrix."""
    ctx = await _setup(client, db, n_students=6)
    fac, admin, course = ctx["fac"], ctx["admin"], ctx["course"]
    co3 = ctx["topic"]["course_outcome_ids"][0]
    co4 = (
        await client.post(
            f"{API}/courses/{course['id']}/outcomes",
            headers=fac,
            json={"code": "CO4", "statement": "Calculate the concentration of solutions.", "bloom_level": 3},
        )
    ).json()["id"]
    programme = (
        await client.post(
            f"{API}/programmes",
            headers=admin,
            json={"code": "BTECH-CSE", "name": "B.Tech CSE", "degree": "B.Tech", "duration_years": 4},
        )
    ).json()
    pos = {}
    for code, title in (("PO1", "Engineering knowledge"), ("PO2", "Problem analysis")):
        r = await client.post(
            f"{API}/programmes/{programme['id']}/outcomes",
            headers=admin,
            json={"code": code, "title": title, "statement": f"{title} for complex problems."},
        )
        assert r.status_code == 201, r.text
        pos[code] = r.json()["id"]
    mapped = await client.put(
        f"{API}/courses/{course['id']}/co-po-mappings",
        headers=fac,
        json=[
            {"course_outcome_id": co3, "programme_outcome_id": pos["PO1"], "strength": 3},
            {"course_outcome_id": co4, "programme_outcome_id": pos["PO1"], "strength": 1},
            {"course_outcome_id": co4, "programme_outcome_id": pos["PO2"], "strength": 2},
        ],
    )
    assert mapped.status_code == 200, mapped.text
    offering = await db.scalar(
        select(CourseOffering).where(CourseOffering.id == uuid.UUID(ctx["offering"]["id"]))
    )
    assert offering is not None
    offering.programme_id = uuid.UUID(programme["id"])
    await db.commit()
    q3 = await _question(client, fac, ctx, co3, "Find the limiting reagent and the mass of product.")
    q4 = await _question(client, fac, ctx, co4, "Calculate the molarity after dilution.")
    return {
        **ctx,
        "co3": co3,
        "co4": co4,
        "q3": q3,
        "q4": q4,
        "url": f"{API}/offerings/{ctx['offering']['id']}",
    }


def _by_code(report: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {o["code"]: o for o in report["outcomes"]}


async def test_course_attainment_from_tests_end_semester_survey_to_programme_outcomes(
    client: AsyncClient, db: AsyncSession
) -> None:
    c = await _class(client, db)
    fac, admin, url, rolls = c["fac"], c["admin"], c["url"], c["rolls"]

    # Nothing closed yet: the page says what is missing instead of showing zeros.
    empty = (await client.get(f"{url}/attainment", headers=fac)).json()
    assert empty["outcomes_assessed"] == 0 and all(o["final"] is None for o in empty["outcomes"])
    assert any("No internal test is closed" in note for note in empty["provisional"])

    ia1 = await _paper(
        client,
        fac,
        c,
        code="IA-1",
        kind="unit_test",
        questions=[(c["q3"], 10), (c["q4"], 10)],
        marks=dict(zip(rolls, [[8, 9], [7, 3], [6, 5], [2, 6], [9, 2], None], strict=True)),
    )
    q3b = await _question(client, fac, c, c["co3"], "Balance the equation and find the mole ratio.")
    q4b = await _question(client, fac, c, c["co4"], "Convert molality to molarity.")
    await _paper(
        client,
        fac,
        c,
        code="IA-2",
        kind="quiz",
        questions=[(q3b, 5), (q4b, 5)],
        marks=dict(zip(rolls, [[2, 5], [3, 4], [1, 4], [5, 5], None, [4, 1]], strict=True)),
    )
    q3c = await _question(client, fac, c, c["co3"], "A planned question for the next test.")
    await _paper(client, fac, c, code="IA-3", kind="unit_test", questions=[(q3c, 5)], marks={})

    report = (await client.get(f"{url}/attainment", headers=fac)).json()
    tests = {t["code"]: t for t in report["tests"]}
    assert (
        tests["IA-1"]["counted"] and tests["IA-1"]["students_sat"] == 5 and tests["IA-1"]["max_marks"] == 20
    )
    assert tests["IA-1"]["average_pct"] == 57.0  # (17 + 10 + 11 + 8 + 11) / 5 of 20
    assert tests["IA-3"]["counted"] is False and tests["IA-3"]["reason"] == "Still a draft"
    co = _by_code(report)
    # CO3, test by test: IA-1 0.8 0.7 0.6 0.2 0.9 -> 4 of 5 attain; IA-2 0.4 0.6 0.2 1.0 0.8 -> 3 of 5.
    assert [(t["code"], t["attained_pct"], t["level"]) for t in co["CO3"]["tests"]] == [
        ("IA-1", 80.0, 3),
        ("IA-2", 60.0, 2),
    ]
    # Pooled per student across both tests (an absent student is judged on the test they sat):
    # CO3 10/15 10/15 7/15 7/15 9/10 4/5 -> 4 of 6; CO4 14/15 7/15 9/15 11/15 2/10 1/5 -> 3 of 6.
    assert co["CO3"]["internal"] == {"students": 6, "attained_pct": 66.7, "level": 2}
    assert co["CO4"]["internal"] == {"students": 6, "attained_pct": 50.0, "level": 1}
    assert co["CO3"]["marks_set"] == 15 and co["CO3"]["direct"] == 2.0 and co["CO3"]["final"] == 2.0
    assert (co["CO3"]["met"], co["CO4"]["met"], report["outcomes_met"]) == (True, False, 1)
    assert co["CO4"]["end_semester"] is None and co["CO4"]["survey"] is None
    assert any("End-semester marks are not entered" in n for n in report["provisional"])
    assert any("survey has not been opened" in n for n in report["provisional"])
    pos = {p["code"]: p for p in report["programme_outcomes"]}
    assert pos["PO1"]["mapped"] == [{"code": "CO3", "strength": 3}, {"code": "CO4", "strength": 1}]
    assert pos["PO1"]["attainment"] == 1.75 and pos["PO2"]["attainment"] == 1.0  # (3x2 + 1x1) / 4

    # --- End-semester totals from the university -------------------------------------------------
    sheet = (await client.get(f"{url}/end-semester-marks", headers=fac)).json()
    assert [r["roll_number"] for r in sheet["rows"]] == rolls and sheet["max_marks"] is None
    too_high = await client.put(
        f"{url}/end-semester-marks",
        headers=fac,
        json={"max_marks": 100, "rows": [{"roll_number": rolls[0], "marks": 120}]},
    )
    assert too_high.status_code == 422 and "above the maximum of 100" in too_high.text
    entered = await client.put(
        f"{url}/end-semester-marks",
        headers=fac,
        json={
            "max_marks": 100,
            "rows": [
                *(
                    {"roll_number": r.lower(), "marks": m}
                    for r, m in zip(rolls, [70, 65, 55, 40, 62, 80], strict=True)
                ),
                {"roll_number": "24CSE9999", "marks": 50},
            ],
        },
    )
    assert entered.json() == {"saved": 6, "cleared": 0, "not_found": ["24CSE9999"]}
    report = (await client.get(f"{url}/attainment", headers=fac)).json()
    co = _by_code(report)
    assert report["end_semester"] == {"source": "totals", "entered": 6, "max_marks": 100, "average_pct": 62.0}
    # 4 of 6 scored 60 or more -> level 2 for every CO; direct = 40% internal + 60% end-semester.
    assert co["CO4"]["end_semester"] == {"students": 6, "attained_pct": 66.7, "level": 2}
    assert (co["CO3"]["direct"], co["CO4"]["direct"]) == (2.0, 1.6)
    cleared = await client.put(
        f"{url}/end-semester-marks",
        headers=fac,
        json={"max_marks": 100, "rows": [{"roll_number": rolls[3], "marks": None}]},
    )
    assert cleared.json() == {"saved": 0, "cleared": 1, "not_found": []}
    partial = (await client.get(f"{url}/attainment", headers=fac)).json()
    assert any("entered for 5 of 6 students" in n for n in partial["provisional"])
    await client.put(
        f"{url}/end-semester-marks",
        headers=fac,
        json={"max_marks": 100, "rows": [{"roll_number": rolls[3], "marks": 40}]},
    )

    # --- Course-exit survey ------------------------------------------------------------------------
    students = [await login(client, "AIT", f"s{i}@ait.example") for i in range(6)]
    assert (await client.get(f"{API}/me/exit-surveys", headers=students[0])).json() == []
    not_open = await client.post(
        f"{url}/exit-survey/responses", headers=students[0], json={"ratings": {c["co3"]: 5, c["co4"]: 2}}
    )
    assert not_open.status_code == 422 and "isn't open" in not_open.text
    opened = await client.post(f"{url}/exit-survey/open", headers=fac)
    assert opened.json()["state"] == "open" and opened.json()["needed"] == 5
    mine = (await client.get(f"{API}/me/exit-surveys", headers=students[0])).json()
    assert [o["code"] for o in mine[0]["outcomes"]] == ["CO3", "CO4"] and mine[0]["answered"] is False
    half = await client.post(
        f"{url}/exit-survey/responses", headers=students[0], json={"ratings": {c["co3"]: 5}}
    )
    assert half.status_code == 422 and "rate every course outcome" in half.text
    for student, (r3, r4) in zip(students, [(1, 1), (4, 3), (4, 4), (3, 4)], strict=False):
        r = await client.post(
            f"{url}/exit-survey/responses", headers=student, json={"ratings": {c["co3"]: r3, c["co4"]: r4}}
        )
        assert r.status_code == 201, r.text
    # A student may change their answer while the survey is open; it stays one response.
    await client.post(
        f"{url}/exit-survey/responses", headers=students[0], json={"ratings": {c["co3"]: 5, c["co4"]: 2}}
    )
    again = (await client.get(f"{API}/me/exit-surveys", headers=students[0])).json()[0]
    assert again["answered"] and again["ratings"] == {c["co3"]: 5, c["co4"]: 2}
    few = (await client.get(f"{url}/attainment", headers=fac)).json()
    # Four responses in a class of six: shares could point at one student, so nothing is shown yet.
    assert few["survey"]["responses"] == 4 and _by_code(few)["CO3"]["survey"] is None
    assert any("4 response(s)" in n for n in few["provisional"])
    await client.post(
        f"{url}/exit-survey/responses", headers=students[4], json={"ratings": {c["co3"]: 5, c["co4"]: 3}}
    )
    assert (await client.post(f"{url}/exit-survey/close", headers=fac)).json()["state"] == "closed"
    late = await client.post(
        f"{url}/exit-survey/responses", headers=students[5], json={"ratings": {c["co3"]: 5, c["co4"]: 5}}
    )
    assert late.status_code == 422

    final = (await client.get(f"{url}/attainment", headers=fac)).json()
    co = _by_code(final)
    # CO3 ratings 5 4 4 3 5 -> 4 of 5 agree (level 3); CO4 2 3 4 4 3 -> 2 of 5 (level 0).
    assert co["CO3"]["survey"] == {"students": 5, "attained_pct": 80.0, "level": 3}
    assert co["CO4"]["survey"] == {"students": 5, "attained_pct": 40.0, "level": 0}
    assert (co["CO3"]["final"], co["CO4"]["final"]) == (2.2, 1.28)  # 80% direct + 20% survey
    assert final["provisional"] == [] and final["outcomes_met"] == 1
    pos = {p["code"]: p["attainment"] for p in final["programme_outcomes"]}
    assert pos == {"PO1": 1.97, "PO2": 1.28}  # (3 x 2.2 + 1 x 1.28) / 4
    assert "Student 0" not in str(final) and rolls[0] not in str(final)  # aggregates only: no names

    # --- Action taken: closing the loop -------------------------------------------------------------
    added = await client.post(
        f"{url}/attainment-actions",
        headers=fac,
        json={
            "outcome_id": c["co4"],
            "observation": "Half the class is below 60% on concentration questions.",
            "action": "Two tutorial hours on molarity and dilution, then a 10-minute re-test.",
        },
    )
    assert (
        added.status_code == 201 and added.json()["status"] == "planned" and added.json()["done_on"] is None
    )
    done = await client.put(
        f"{API}/attainment-actions/{added.json()['id']}",
        headers=fac,
        json={**{k: added.json()[k] for k in ("outcome_id", "observation", "action")}, "status": "done"},
    )
    assert done.json()["status"] == "done" and done.json()["done_on"] and done.json()["outcome_code"] == "CO4"
    general = await client.post(
        f"{url}/attainment-actions",
        headers=fac,
        json={
            "observation": "Students lose marks on units.",
            "action": "Unit check added to every lab sheet.",
        },
    )
    assert general.json()["outcome_code"] is None
    listed = (await client.get(f"{url}/attainment", headers=fac)).json()["actions"]
    assert [(a["outcome_code"], a["status"], a["author_name"]) for a in listed] == [
        ("CO4", "done", "Dr. Meera Iyer"),
        (None, "planned", "Dr. Meera Iyer"),
    ]

    # --- Download, roll-up, rules and access ---------------------------------------------------------
    download = await client.get(f"{url}/exports/attainment.csv", headers=fac)
    assert (
        download.status_code == 200
        and 'filename="CY1101-A-attainment.csv"' in download.headers["content-disposition"]
    )
    rows = list(csv.reader(io.StringIO(download.content.decode("utf-8").lstrip("﻿"))))
    head = next(i for i, row in enumerate(rows) if row[:2] == ["CO", "Statement"])
    assert rows[head][2:4] == ["IA-1 % attaining", "IA-2 % attaining"] and rows[head][-1] == "Status"
    assert rows[head + 1][0] == "CO3" and rows[head + 1][-3:] == ["2.2", "2", "Attained"]
    assert rows[head + 2][0] == "CO4" and rows[head + 2][-3:] == ["1.28", "2", "Below target"]
    assert ["PO1", "Engineering knowledge", "CO3 (3), CO4 (1)", "1.97"] in rows
    assert any(row[:1] == ["IA-3"] and row[-1] == "Still a draft" for row in rows)
    assert any(row[0] == "CO4" and row[3] == "Done" for row in rows[head + 3 :] if len(row) == 5)

    summary = (await client.get(f"{API}/institution/attainment", headers=admin)).json()
    assert len(summary["classes"]) == 1
    row = summary["classes"][0]
    assert (row["outcomes_met"], row["outcomes_assessed"], row["lowest_code"], row["lowest_final"]) == (
        1,
        2,
        "CO4",
        1.28,
    )
    assert (row["provisional"], row["actions_done"], row["actions_planned"]) == (False, 1, 1)
    assert summary["programmes"][0]["outcomes"] == [
        {"code": "PO1", "title": "Engineering knowledge", "attainment": 1.97, "courses": 1},
        {"code": "PO2", "title": "Problem analysis", "attainment": 1.28, "courses": 1},
    ]

    # The institute sets its own rules; every figure, and the single-test CO sheet, follows them.
    institution = (await client.get(f"{API}/auth/me/institution", headers=admin)).json()
    assert institution["attainment_rules"]["target_level"] == 2.0
    policy = {
        key: institution[key]
        for key in (
            "max_exam_minutes",
            "default_exam_minutes",
            "remember_me_days",
            "idle_timeout_minutes",
            "revaluation_days",
        )
    }
    rules = {**institution["attainment_rules"], "target_score_pct": 50, "target_level": 1.5}
    bad = await client.put(
        f"{API}/auth/me/institution/policy",
        headers=admin,
        json={**policy, "attainment_rules": {**rules, "level_cutoffs_pct": [70, 60, 50]}},
    )
    assert bad.status_code == 422
    changed = await client.put(
        f"{API}/auth/me/institution/policy", headers=admin, json={**policy, "attainment_rules": rules}
    )
    assert changed.status_code == 200 and changed.json()["attainment_rules"]["target_score_pct"] == 50
    # The exam and sign-in form saves the policy without attainment rules: they must stay as they are.
    other_form = await client.put(f"{API}/auth/me/institution/policy", headers=admin, json=policy)
    assert other_form.status_code == 200 and other_form.json()["attainment_rules"]["target_level"] == 1.5
    relaxed = (await client.get(f"{url}/attainment", headers=fac)).json()
    assert "50% of its marks" in relaxed["method"] and relaxed["rules"]["target_level"] == 1.5
    # At 50%: CO4 internal 14/15 7/15 9/15 11/15 2/10 1/5 -> still 3 of 6; end-semester 5 of 6 -> level 3.
    assert _by_code(relaxed)["CO4"]["end_semester"]["level"] == 3 and relaxed["outcomes_met"] == 2
    single = await client.get(f"{API}/assessments/{ia1}/exports/co-attainment.csv", headers=fac)
    assert "A student attains a CO at 50% of its marks" in single.content.decode("utf-8")

    assert (await client.get(f"{url}/attainment", headers=students[0])).status_code == 403
    assert (await client.get(f"{API}/institution/attainment", headers=fac)).status_code == 403
    other = await client.post(
        f"{API}/users",
        headers=admin,
        json={
            "email": "ravi@ait.example",
            "full_name": "Dr. Ravi Kumar",
            "role": "faculty",
            "password": PASSWORD,
            "faculty_profile": {"designation": "Professor"},
        },
    )
    assert other.status_code == 201
    stranger = await login(client, "AIT", "ravi@ait.example")
    assert (await client.get(f"{url}/attainment", headers=stranger)).status_code in (403, 404)
    assert (
        await client.delete(f"{API}/attainment-actions/{added.json()['id']}", headers=stranger)
    ).status_code in (403, 404)
    assert (
        await client.delete(f"{API}/attainment-actions/{added.json()['id']}", headers=fac)
    ).status_code == 200
    audit = (await client.get(f"{API}/audit-logs", headers=admin)).text
    for event in (
        "offering.end_semester_marks_saved",
        "offering.exit_survey_opened",
        "offering.attainment_exported",
    ):
        assert event in audit
    assert "exit_survey.answered" in audit and '"ratings"' not in audit  # that it was answered, never what


async def test_a_question_wise_end_semester_paper_gives_co_wise_figures(
    client: AsyncClient, db: AsyncSession
) -> None:
    """An autonomous college sets its own end-semester paper: entered as a paper test, it is kept out of
    the internal pool and gives each CO its own end-semester level."""
    c = await _class(client, db)
    fac, url, rolls = c["fac"], c["url"], c["rolls"]
    await _paper(
        client,
        fac,
        c,
        code="IA-1",
        kind="unit_test",
        questions=[(c["q3"], 10), (c["q4"], 10)],
        marks=dict(zip(rolls, [[8, 9], [7, 3], [6, 5], [2, 6], [9, 2], [7, 7]], strict=True)),
    )
    q3e = await _question(client, fac, c, c["co3"], "End-semester: stoichiometry problem.")
    q4e = await _question(client, fac, c, c["co4"], "End-semester: concentration problem.")
    await _paper(
        client,
        fac,
        c,
        code="ESE",
        kind="end_semester",
        questions=[(q3e, 50), (q4e, 50)],
        marks=dict(zip(rolls, [[40, 20], [35, 45], [30, 10], [10, 35], [45, 25], [32, 28]], strict=True)),
    )
    report = (await client.get(f"{url}/attainment", headers=fac)).json()
    co = _by_code(report)
    assert report["end_semester"]["source"] == "question_wise" and report["end_semester"]["entered"] == 6
    tests = {t["code"]: t["role"] for t in report["tests"]}
    assert tests == {"IA-1": "internal", "ESE": "end_semester"}
    assert [t["code"] for t in co["CO3"]["tests"]] == ["IA-1"]  # the final paper isn't an internal test
    # CO3 on the paper: 0.8 0.7 0.6 0.2 0.9 0.64 -> 5 of 6 (level 3); CO4: 0.4 0.9 0.2 0.7 0.5 0.56 -> 2 of 6.
    assert co["CO3"]["end_semester"] == {"students": 6, "attained_pct": 83.3, "level": 3}
    assert co["CO4"]["end_semester"] == {"students": 6, "attained_pct": 33.3, "level": 0}
    # Internal: CO3 0.8 0.7 0.6 0.2 0.9 0.7 -> 5 of 6 (level 3); CO4 0.9 0.3 0.5 0.6 0.2 0.7 -> 3 of 6 (level 1).
    assert (co["CO3"]["direct"], co["CO4"]["direct"]) == (3.0, 0.4)
