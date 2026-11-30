"""After the marking: writing-integrity signals, revaluation requests, and second-marker moderation.

One online written test, five students: a chatbot answer pasted in, two students with the same copied
answer, an honest typed answer, and a student who declined interaction capture (so nothing about how they
wrote is stored, even if the browser sends it).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import PASSWORD, login
from tests.integration.test_assessment_lifecycle import _setup
from tests.integration.test_written_answers import RUBRIC, _question

pytestmark = pytest.mark.integration
API = "/api/v1"

CHATBOT = (
    "**Step 1: Moles**\nMoles of C = 12.0 g ÷ 12 g/mol = 1.0 mol; moles of O₂ = 16.0 g ÷ 32 g/mol = 0.5 mol.\n\n"
    "**Step 2: Limiting reagent**\nC + O₂ → CO₂, so O₂ is the limiting reagent.\n\n**Step 3: Mass of CO₂**\n"
    "0.5 mol × 44 g/mol = 22.0 g of CO₂. I hope this helps!"
)
COPIED = (
    "Our group worked it like this: the carbon lump is twelve grams which is exactly one whole mole while the "
    "sixteen grams of oxygen gas is only half a mole, and since each carbon atom grabs one oxygen molecule the "
    "oxygen gets exhausted first, which leaves half a mole of carbon dioxide weighing twenty two grams at the end."
)
HONEST = (
    "Moles of carbon is 12/12 = 1 mol and moles of oxygen 16/32 = 0.5 mol. In C + O2 -> CO2 one mol carbon need "
    "one mol oxygen, but only 0.5 mol oxygen is there so oxygen is limiting. CO2 formed is 0.5 mol which is 22 g."
)


def typed(text: str) -> dict[str, int]:
    return {"typed": len(text) + 25, "pasted": 0, "deleted": 25, "pastes": 0, "largest_paste": 0}


async def _released_written_test(client: AsyncClient, db: AsyncSession) -> dict[str, Any]:
    ctx = await _setup(client, db, n_students=5)
    fac = ctx["fac"]
    tf = await _question(
        client,
        fac,
        ctx,
        question_type="true_false",
        stem="True or false: the limiting reagent is always the reactant with the smaller mass.",
        options=[
            {"label": "A", "body": "True", "is_correct": False},
            {"label": "B", "body": "False", "is_correct": True},
        ],
    )
    long = await _question(
        client,
        fac,
        ctx,
        question_type="long_answer",
        stem="12.0 g of carbon burns in 16.0 g of oxygen. Find the limiting reagent and the mass of CO2 formed.",
        explanation="O2 is limiting (0.5 mol); 0.5 mol CO2 = 22.0 g.",
        rubric=RUBRIC,
    )
    now = datetime.now(UTC)
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "Class Test 4",
                "assessment_type": "quiz",
                "duration_minutes": 45,
                "opens_at": (now - timedelta(minutes=5)).isoformat(),
                "closes_at": (now + timedelta(hours=1)).isoformat(),
                "shuffle_items": False,
            },
        )
    ).json()
    await client.put(
        f"{API}/assessments/{a['id']}/items",
        headers=fac,
        json={"items": [{"question_id": tf["id"], "marks": 1}, {"question_id": long["id"], "marks": 10}]},
    )
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200

    plan = [
        (
            CHATBOT,
            {"typed": 0, "pasted": len(CHATBOT), "deleted": 0, "pastes": 1, "largest_paste": len(CHATBOT)},
            True,
        ),
        (COPIED, typed(COPIED), True),
        (COPIED.replace("lump", "piece"), typed(COPIED), True),
        (HONEST, typed(HONEST), True),
        (
            # Written independently (a near-copy of HONEST would rightly be paired with it).
            "Carbon 12 g is 1 mol, oxygen 16 g is half mol. Equation C + O2 gives CO2 in 1:1 ratio so the oxygen "
            "will finish first and it is the limiting one. Product CO2 is 0.5 mol, mass is 0.5 x 44 = 22 g only.",
            {"typed": 0, "pasted": 300, "deleted": 0, "pastes": 1, "largest_paste": 300},
            False,
        ),
    ]
    students = []
    for idx, (text, writing, consent) in enumerate(plan):
        s = await login(client, "AIT", f"s{idx}@ait.example")
        paper = (
            await client.post(
                f"{API}/assessments/{a['id']}/attempts",
                headers=s,
                json={"interaction_capture_consent": consent},
            )
        ).json()
        tf_item, long_item = paper["items"]
        false = next(o["id"] for o in tf_item["options"] if o["body"] == "False")
        await client.put(
            f"{API}/attempts/{paper['attempt_id']}/responses/{tf_item['item_id']}",
            headers=s,
            json={"selected_option_ids": [false]},
        )
        saved = await client.put(
            f"{API}/attempts/{paper['attempt_id']}/responses/{long_item['item_id']}",
            headers=s,
            json={"text_value": text, "writing": writing},
        )
        assert saved.status_code == 200, saved.text
        await client.post(f"{API}/attempts/{paper['attempt_id']}/submit", headers=s)
        students.append({"headers": s, "attempt_id": paper["attempt_id"], "items": paper["items"]})
    await client.post(f"{API}/assessments/{a['id']}/close", headers=fac)

    long_id = students[0]["items"][1]["item_id"]
    scripts = (await client.get(f"{API}/assessments/{a['id']}/marking/{long_id}", headers=fac)).json()[
        "scripts"
    ]
    for script in scripts:
        marked = await client.put(
            f"{API}/responses/{script['response_id']}/marks",
            headers=fac,
            json={"rubric_item_ids": ["c1", "c2"]},
        )
        assert marked.status_code == 200, marked.text
    assert (await client.post(f"{API}/assessments/{a['id']}/release-results", headers=fac)).status_code == 200
    return {
        **ctx,
        "assessment": a,
        "students": students,
        "long_id": long_id,
        "tf_id": students[0]["items"][0]["item_id"],
    }


async def test_integrity_report_shows_evidence_levels_not_verdicts(
    client: AsyncClient, db: AsyncSession
) -> None:
    t = await _released_written_test(client, db)
    report = (
        await client.get(f"{API}/assessments/{t['assessment']['id']}/integrity", headers=t["fac"])
    ).json()
    assert report["answers_checked"] == 5 and report["with_process_data"] == 4  # s4 declined capture
    by_name = {a["full_name"]: a for a in report["answers"]}
    pasted = next(a for a in report["answers"] if any(s["code"] == "pasted" for s in a["signals"]))
    assert pasted["level"] == "strong"
    codes = {s["code"] for s in pasted["signals"]}
    assert {"pasted", "chatbot_text", "chat_formatting"} <= codes
    [pair] = report["pairs"]
    assert pair["level"] == "strong" and pair["overlap_pct"] > 80
    assert {pair["a"]["full_name"], pair["b"]["full_name"]} <= set(by_name)
    flagged = set(by_name)
    assert len(flagged) == 3  # the chatbot paste and the copied pair; honest answers are not listed
    assert report["counts"] == {"strong": 3, "moderate": 0, "weak": 0}
    assert any("never proof" in line for line in report["limits"])

    admin = await login(client, "AIT", "admin@ait.example")
    rows = (await client.get(f"{API}/institution/integrity", headers=admin)).json()
    assert [(r["short_code"], r["strong"]) for r in rows if r["assessment_id"] == t["assessment"]["id"]] == [
        (None, 3)
    ]
    audit = (await client.get(f"{API}/audit-logs", headers=admin)).text
    assert "assessment.integrity_viewed" in audit
    student = t["students"][0]["headers"]
    assert (
        await client.get(f"{API}/assessments/{t['assessment']['id']}/integrity", headers=student)
    ).status_code == 403


async def test_a_student_asks_for_a_re_mark_and_sees_the_outcome(
    client: AsyncClient, db: AsyncSession
) -> None:
    t = await _released_written_test(client, db)
    s3 = t["students"][3]
    result = (await client.get(f"{API}/attempts/{s3['attempt_id']}/result", headers=s3["headers"])).json()
    assert result["revaluation_until"]
    by_item = {i["item_id"]: i for i in result["items"]}
    assert by_item[t["long_id"]]["can_request_revaluation"] is True
    assert by_item[t["tf_id"]]["can_request_revaluation"] is False  # auto-marked: not a re-mark

    url = f"{API}/attempts/{s3['attempt_id']}/items/{t['long_id']}/revaluation"
    reason = {"reason": "I wrote the final answer with units (22 g) but lost those marks."}
    made = await client.post(url, headers=s3["headers"], json=reason)
    assert made.status_code == 201 and made.json()["status"] == "pending" and made.json()["marks_before"] == 8
    assert (await client.post(url, headers=s3["headers"], json=reason)).status_code == 422  # one per answer
    objective = f"{API}/attempts/{s3['attempt_id']}/items/{t['tf_id']}/revaluation"
    assert (await client.post(objective, headers=s3["headers"], json=reason)).status_code == 422

    fac = t["fac"]
    offering = t["assessment"]["offering_id"]
    listed = (await client.get(f"{API}/assessments", headers=fac, params={"offering_id": offering})).json()
    assert next(x for x in listed if x["id"] == t["assessment"]["id"])["pending_revaluations"] == 1
    [req] = (await client.get(f"{API}/assessments/{t['assessment']['id']}/revaluations", headers=fac)).json()
    assert (
        req["reason"].startswith("I wrote")
        and req["rubric_selection"] == ["c1", "c2"]
        and req["label"] == "2"
    )
    done = await client.put(
        f"{API}/revaluations/{req['id']}",
        headers=fac,
        json={"rubric_item_ids": ["c1", "c2", "c3"], "reply": "Agreed: the units were there. +2 marks."},
    )
    assert done.status_code == 200 and done.json()["marks_after"] == 10

    after = (await client.get(f"{API}/attempts/{s3['attempt_id']}/result", headers=s3["headers"])).json()
    item = next(i for i in after["items"] if i["item_id"] == t["long_id"])
    assert item["revaluation"]["status"] == "resolved" and item["revaluation"]["reply"].startswith("Agreed")
    assert (
        item["marks_awarded"] == 10
        and after["marks_obtained"] == 11
        and item["can_request_revaluation"] is False
    )

    # The institute can switch revaluation off.
    admin = await login(client, "AIT", "admin@ait.example")
    inst = (await client.get(f"{API}/auth/me/institution", headers=admin)).json()
    keys = ("max_exam_minutes", "default_exam_minutes", "remember_me_days", "idle_timeout_minutes")
    off = await client.put(
        f"{API}/auth/me/institution/policy",
        headers=admin,
        json={**{k: inst[k] for k in keys}, "revaluation_days": 0},
    )
    assert off.status_code == 200 and off.json()["revaluation_days"] == 0
    s2 = t["students"][2]
    closed = await client.post(
        f"{API}/attempts/{s2['attempt_id']}/items/{t['long_id']}/revaluation",
        headers=s2["headers"],
        json=reason,
    )
    assert closed.status_code == 422 and "aren't open" in closed.text


async def test_a_colleague_second_marks_a_blind_sample_and_the_teacher_settles_disagreements(
    client: AsyncClient, db: AsyncSession
) -> None:
    t = await _released_written_test(client, db)
    fac, aid = t["fac"], t["assessment"]["id"]
    admin = await login(client, "AIT", "admin@ait.example")
    created = await client.post(
        f"{API}/users",
        headers=admin,
        json={
            "email": "arvind@ait.example",
            "full_name": "Dr. Arvind Rao",
            "role": "faculty",
            "password": PASSWORD,
            "faculty_profile": {"designation": "Associate Professor"},
        },
    )
    assert created.status_code == 201, created.text
    choices = (await client.get(f"{API}/assessments/{aid}/moderators", headers=fac)).json()
    arvind = next(c for c in choices if c["full_name"] == "Dr. Arvind Rao")
    assert all(c["full_name"] != "Dr. Meera Iyer" for c in choices)  # never the teacher
    assert (
        await client.put(
            f"{API}/assessments/{aid}/moderator", headers=fac, json={"moderator_id": arvind["id"]}
        )
    ).status_code == 200

    mod = await login(client, "AIT", "arvind@ait.example")
    [assignment] = (await client.get(f"{API}/me/moderation", headers=mod)).json()
    assert assignment["sample_total"] == 3 and assignment["second_marked"] == 0  # 10 %, at least 3
    sample = (await client.get(f"{API}/assessments/{aid}/moderation/{t['long_id']}", headers=mod)).json()
    assert len(sample["scripts"]) == 3
    assert all(s["marks_awarded"] is None and "first" not in s for s in sample["scripts"])  # blind
    assert (
        await client.get(f"{API}/assessments/{aid}/moderation/{t['long_id']}", headers=fac)
    ).status_code == 403

    # Agrees on two scripts, gives much more on the third.
    picks = [["c1", "c2"], ["c1", "c2"], ["c1", "c2", "c3"]]
    for script, ticks in zip(sample["scripts"], picks, strict=True):
        r = await client.put(
            f"{API}/responses/{script['response_id']}/second-mark",
            headers=mod,
            json={"rubric_item_ids": ticks},
        )
        assert r.status_code == 200, r.text
    overview = (await client.get(f"{API}/assessments/{aid}/moderation", headers=fac)).json()
    [item] = overview["items"]
    assert (item["sample_size"], item["second_marked"]) == (3, 3)
    assert item["agreement_pct"] == 66.7 and item["mean_abs_diff"] == 0.67
    [gap] = item["disagreements"]
    assert (gap["first"], gap["second"], gap["decision"]) == (8, 10, None)
    assert overview["can_decide"] is True and overview["can_second_mark"] is False

    decide = f"{API}/responses/{gap['response_id']}/moderation-decision"
    assert (
        await client.post(decide, headers=mod, json={"use": "second"})
    ).status_code == 403  # teacher decides
    assert (await client.post(decide, headers=fac, json={"use": "second"})).status_code == 204
    after = (await client.get(f"{API}/assessments/{aid}/moderation", headers=fac)).json()
    assert after["items"][0]["disagreements"][0]["decision"] == "used_second"
    audit = (await client.get(f"{API}/audit-logs", headers=admin)).text
    assert "response.moderation_decided" in audit and "response.second_marked" in audit
