"""Monte Carlo validation of the analytics engine: how often is each diagnosis right, and how often wrong?

    python -m pathwise.cli.validate_engine --runs 40

Each run simulates a class (40 ordinary students + the 10 scenario students) taking the 28-question
diagnostic paper in a *random order per student*, replays answers and events through the same grading and
aggregation code the platform uses, runs the engine, and records:
  - sensitivity: share of runs where each scenario student received its expected diagnosis
  - alarm rate: share of ordinary classmates who received each concern finding
"""

from __future__ import annotations

import argparse
import json
import random
import uuid
from collections import Counter, defaultdict
from typing import Any

from pathwise.cli import scenarios as sc
from pathwise.cli.simulation import Behaviour, SimItem, SimOption, plan_attempt
from pathwise.modules.analytics import engine
from pathwise.modules.attempts.aggregation import EventRecord, aggregate
from pathwise.modules.attempts.grading import classify_trajectory, grade
from pathwise.modules.attempts.models import InteractionEventType
from pathwise.modules.question_bank.models import QuestionType

PREREQS = [
    ("Mole ratios & multi-step conversions", "Mass–mole–particle conversions"),
    ("Limiting reagent", "Mole ratios & multi-step conversions"),
]
CONCERNS = (
    "LOW_EFFORT",
    "MISCONCEPTION",
    "ROOT_CAUSE",
    "SLIPS",
    "SECOND_GUESSING",
    "TIME_TROUBLE",
    "STAMINA_DROP",
    "SLOW_APPLICATION",
    "OVERCONFIDENT",
    "UNUSUAL_PATTERN",
    "TOPIC_GAP",
)


def _paper(
    rng: random.Random,
) -> tuple[list[SimItem], dict[uuid.UUID, engine.ItemMeta], engine.CourseContext]:
    generated = sc.diagnostic_paper(rng)
    topic_ids = {t: uuid.uuid4() for t in {g.topic for g in generated}}
    sim_items, metas = [], {}
    for number, g in enumerate(generated, start=1):
        iid = uuid.uuid4()
        options = [(uuid.uuid4(), o) for o in g.options]
        sim_items.append(
            SimItem(
                str(iid),
                number,
                g.topic,
                g.difficulty,
                g.demand,
                g.expected_seconds,
                g.question_type,
                tuple(
                    SimOption(str(oid), o.is_correct, engine.normalise_tag(o.rationale)) for oid, o in options
                ),
                g.numeric_answer,
            )
        )
        metas[iid] = engine.ItemMeta(
            item_id=iid,
            number=number,
            topic_id=topic_ids[g.topic],
            topic_title=g.topic,
            unit_sequence=3,
            course_outcome_code=g.co,
            difficulty=g.difficulty,
            cognitive_demand=g.demand,
            expected_time_seconds=g.expected_seconds,
            marks=1.0,
            bloom_level=g.bloom,
            option_labels={oid: o.label for oid, o in options},
            correct_option_ids=frozenset(oid for oid, o in options if o.is_correct),
            option_rationales={
                oid: t for oid, o in options if not o.is_correct and (t := engine.normalise_tag(o.rationale))
            },
        )
    ctx = engine.CourseContext(
        topic_titles={tid: t for t, tid in topic_ids.items()},
        prerequisites={
            topic_ids[a]: frozenset({topic_ids[b]}) for a, b in PREREQS if a in topic_ids and b in topic_ids
        },
    )
    return sim_items, metas, ctx


def _attempt(
    metas: dict[uuid.UUID, engine.ItemMeta],
    sims: list[SimItem],
    b: Behaviour,
    rng: random.Random,
    numeric: dict[str, tuple[float | None, float | None]],
) -> engine.AttemptObs:
    order = sims[:]
    rng.shuffle(order)
    allowed = int(sc.DIAGNOSTIC_MINUTES * 60_000 * b.multiplier)
    plan = plan_attempt(order, b, rng, allowed)
    records = [
        EventRecord(i, InteractionEventType(e), uuid.UUID(item) if item else None, off, payload)
        for i, (e, item, off, payload) in enumerate(plan.events)
    ]
    behaviour = aggregate(records, end_offset_ms=plan.submit_offset_ms, max_dwell_ms=allowed)
    responses = {}
    for s in order:
        iid = uuid.UUID(s.item_id)
        meta = metas[iid]
        ans = plan.answers.get(s.item_id)
        qtype = QuestionType(s.question_type)
        answer_num, tol = numeric[s.item_id]

        def judge(
            option_ids: list[str],
            value: float | None,
            *,
            meta: engine.ItemMeta = meta,
            qtype: QuestionType = qtype,
            answer_num: float | None = answer_num,
            tol: float | None = tol,
        ) -> Any:
            return grade(
                question_type=qtype,
                marks=meta.marks,
                correct_option_ids=set(meta.correct_option_ids),
                selected_option_ids=[uuid.UUID(o) for o in option_ids],
                numeric_answer=answer_num,
                numeric_tolerance=tol,
                numeric_value=value,
                text_value=None,
            )

        final = judge(ans.option_ids, ans.value) if ans else judge([], None)
        bh = behaviour.get(iid)
        states = [
            judge(st.get("option_ids", []), st.get("value")).is_correct
            for st in (bh.answer_states if bh else [])
        ]
        traj = classify_trajectory(states)
        responses[iid] = engine.ResponseObs(
            item_id=iid,
            answered=final.answered,
            is_correct=final.is_correct,
            marks_awarded=final.marks_awarded,
            time_spent_ms=bh.time_spent_ms if bh else 0,
            visit_count=bh.visit_count if bh else 0,
            change_count=bh.change_count if bh else 0,
            confidence=ans.confidence if ans else None,
            selected_option_ids=tuple(uuid.UUID(o) for o in (ans.option_ids if ans else [])),
            initial_is_correct=traj.initial_is_correct,
            wrong_to_right=traj.wrong_to_right,
            right_to_wrong=traj.right_to_wrong,
            wrong_to_wrong=traj.wrong_to_wrong,
        )
    total = sum(r.marks_awarded or 0 for r in responses.values())
    return engine.AttemptObs(
        attempt_id=uuid.uuid4(),
        student_id=uuid.uuid4(),
        time_multiplier=b.multiplier,
        capture_enabled=True,
        marks_obtained=total,
        max_marks=float(len(metas)),
        item_order=tuple(uuid.UUID(s.item_id) for s in order),
        responses=responses,
        time_used_ms=plan.submit_offset_ms,
        allowed_ms=allowed,
    )


def run(runs: int, seed: int) -> dict[str, Any]:
    hits: Counter[str] = Counter()
    misses: dict[str, list[str]] = defaultdict(list)
    alarms: Counter[str] = Counter()
    cohort_total = 0
    for r in range(runs):
        rng = random.Random(seed + r)
        sims, metas, ctx = _paper(rng)
        numeric = {}
        for s in sims:
            m = metas[uuid.UUID(s.item_id)]
            numeric[s.item_id] = (
                s.numeric_answer,
                None if s.numeric_answer is None else abs(s.numeric_answer) * 0.02,
            )
            _ = m
        attempts: list[engine.AttemptObs] = []
        truth: dict[uuid.UUID, sc.Scenario | None] = {}
        for i in range(40):
            a = _attempt(metas, sims, sc.cohort_behaviour(rng, i), rng, numeric)
            attempts.append(a)
            truth[a.attempt_id] = None
        for scenario in sc.SCENARIOS:
            a = _attempt(metas, sims, scenario.behaviour, rng, numeric)
            attempts.append(a)
            truth[a.attempt_id] = scenario
        analysis = engine.analyse_assessment(metas, attempts, {}, ctx, t=engine.Thresholds())
        for a in attempts:
            student = analysis.students[a.attempt_id]
            insight = {"pattern": student.pattern.value, "details": student.details()}
            expected = truth[a.attempt_id]
            if expected is None:
                cohort_total += 1
                for code in {f.code for f in student.findings} & set(CONCERNS):
                    alarms[code] += 1
            else:
                problems = sc.evaluate(expected, insight, a.time_multiplier)
                if problems:
                    misses[expected.key].extend(problems)
                else:
                    hits[expected.key] += 1
    return {
        "runs": runs,
        "sensitivity": {s.key: round(hits[s.key] / runs, 3) for s in sc.SCENARIOS},
        "alarm_rate_ordinary_students": {c: round(alarms[c] / cohort_total, 3) for c in CONCERNS},
        "typical_misses": {k: Counter(v).most_common(2) for k, v in misses.items()},
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--runs", type=int, default=30)
    parser.add_argument("--seed", type=int, default=1000)
    args = parser.parse_args()
    print(json.dumps(run(args.runs, args.seed), indent=2))


if __name__ == "__main__":
    main()
