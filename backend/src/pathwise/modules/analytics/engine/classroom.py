"""Class-level report: teaching moves, re-teach groups, talk-to-first list, test and item quality."""

from __future__ import annotations

import math
import statistics
import uuid
from collections import defaultdict
from typing import Any

from pathwise.modules.analytics.engine.core import AttemptObs, ItemMeta, ItemStats
from pathwise.modules.analytics.engine.stats import RaschFit, kr20, pearson
from pathwise.modules.analytics.engine.student import StudentV2
from pathwise.modules.assessments.numbering import number_labels

TAG_PRIOR = {"easy": -1.0, "medium": 0.0, "hard": 1.0}


def item_health(
    items: dict[uuid.UUID, ItemMeta],
    attempts: list[AttemptObs],
    fit: RaschFit | None,
    v1_stats: dict[uuid.UUID, ItemStats],
    rapid: set[tuple[uuid.UUID, uuid.UUID]],
) -> list[dict[str, Any]]:
    totals = {a.attempt_id: sum(1 for r in a.responses.values() if r.is_correct) for a in attempts}
    out = []
    for iid, meta in items.items():
        scores, rest = [], []
        picks: dict[uuid.UUID, int] = defaultdict(int)
        responders = 0
        times = []
        for a in attempts:
            r = a.responses.get(iid)
            if r is None or r.is_correct is None:
                continue
            u = 1 if r.is_correct else 0
            scores.append(u)
            rest.append(totals[a.attempt_id] - u)
            if r.answered:
                responders += 1
                for o in r.selected_option_ids:
                    picks[o] += 1
            if a.capture_enabled and r.answered and (a.attempt_id, iid) not in rapid and r.time_spent_ms > 0:
                times.append(r.time_spent_ms / (meta.expected_time_seconds * 1000 * a.time_multiplier))
        pbis = pearson([float(s) for s in scores], [float(x) for x in rest]) if len(scores) >= 10 else None
        distractors = [o for o in meta.option_labels if o not in meta.correct_option_ids]
        nonfunctional = [
            meta.option_labels[o] for o in distractors if responders and picks[o] / responders < 0.05
        ]
        de = (
            (len(distractors) - len(nonfunctional)) / len(distractors)
            if distractors and responders >= 10
            else None
        )
        b = fit.b.get(iid) if fit else None
        mismatch = None
        if b is not None:
            if meta.difficulty == "easy" and b > 0.5:
                mismatch = "harder than tagged"
            elif meta.difficulty == "hard" and b < -0.5:
                mismatch = "easier than tagged"
        median_ratio = statistics.median(times) if len(times) >= 5 else None
        suggested = None
        if median_ratio is not None and not 0.67 <= median_ratio <= 1.5:
            suggested = int(round(meta.expected_time_seconds * median_ratio / 10) * 10) or 10
        out.append(
            {
                "item_id": str(iid),
                "number": meta.number,
                "topic": meta.topic_title,
                "difficulty_tag": meta.difficulty,
                "difficulty_b": round(b, 2) if b is not None else None,
                "difficulty_mismatch": mismatch,
                "point_biserial": round(pbis, 3) if pbis is not None else None,
                "distractor_efficiency": round(de, 2) if de is not None else None,
                "nonfunctional_distractors": nonfunctional if de is not None else [],
                "median_time_ratio": round(median_ratio, 2) if median_ratio is not None else None,
                "expected_seconds": meta.expected_time_seconds,
                "suggested_expected_seconds": suggested,
                "flags": list(v1_stats[iid].flags) if iid in v1_stats else [],
            }
        )
    return sorted(out, key=lambda x: x["number"])


def class_report(
    items: dict[uuid.UUID, ItemMeta],
    attempts: list[AttemptObs],
    students: dict[uuid.UUID, StudentV2],
    *,
    fit: RaschFit | None,
    v1_stats: dict[uuid.UUID, ItemStats],
    rapid: set[tuple[uuid.UUID, uuid.UUID]],
) -> dict[str, Any]:
    by_attempt = {a.attempt_id: a for a in attempts}
    number_of = {iid: m.number for iid, m in items.items()}
    ordered = sorted(items.values(), key=lambda m: m.number)
    labels = number_labels([m.choice_group for m in ordered])  # "5(a)" for internal choice, else empty

    def q(number: int) -> str:
        return f"Q{labels.get(number, number)}"

    n = len(students)
    max_marks = sum(m.marks for m in items.values())

    # Reliability on the gradable 0/1 matrix
    gradable = [
        iid
        for iid in items
        if all(a.responses.get(iid) is None or a.responses[iid].is_correct is not None for a in attempts)
    ]
    matrix = [
        [1 if (a.responses.get(i) and a.responses[i].is_correct) else 0 for i in gradable] for a in attempts
    ]
    alpha = kr20(matrix)
    totals = [a.marks_obtained for a in attempts]
    sem = (
        statistics.pstdev(totals) * math.sqrt(1 - alpha)
        if alpha is not None and alpha < 1 and len(totals) > 1
        else None
    )

    captured = [s for s in students.values() if s.sections["effort"]["capture_enabled"]]
    low_effort = [s for s in students.values() if s.sections["effort"]["low_effort"]]
    trouble = [s for s in captured if s.sections["pacing"].get("time_trouble")]
    speeded = len(trouble) / len(captured) if captured else 0.0

    # Misconception groups
    groups: dict[str, dict[str, Any]] = {}
    for s in students.values():
        # MCQ traps and recurring written errors both form re-teach groups.
        written = [{**w, "item_ids": [], "source": "marking"} for w in s.sections.get("written_errors", [])]
        for m in [*s.sections["misconceptions"], *written]:
            g = groups.setdefault(
                m["tag"],
                {
                    "tag": m["tag"],
                    "students": [],
                    "item_ids": set(),
                    "items_seen": set(),
                    "topics": set(),
                    "marks": 0.0,
                    "source": m.get("source", "options"),
                },
            )
            g["items_seen"].update(m["items"])
            g["students"].append(
                {
                    "student_id": str(s.student_id),
                    "attempt_id": str(s.attempt_id),
                    "hits": m["hits"],
                    "exposures": m["exposures"],
                }
            )
            g["item_ids"].update(m["item_ids"])
            g["topics"].update(m["topics"])
            g["marks"] += m["marks_lost"]
    group_list = sorted(
        (
            {
                "tag": g["tag"],
                "students": g["students"],
                "student_count": len(g["students"]),
                "items": sorted(number_of[uuid.UUID(i)] for i in g["item_ids"]) or sorted(g["items_seen"]),
                "source": g["source"],
                "topics": sorted(g["topics"]),
                "marks": round(g["marks"], 2),
            }
            for g in groups.values()
        ),
        key=lambda g: (-g["marks"], -g["student_count"]),
    )

    # Root causes across the class
    roots: dict[str, dict[str, Any]] = {}
    for s in students.values():
        for rc in s.sections["root_causes"]:
            r = roots.setdefault(
                rc["root"], {"root": rc["root"], "dependents": set(), "students": 0, "ids": [], "marks": 0.0}
            )
            r["dependents"].update(rc["dependents"])
            r["students"] += 1
            r["ids"].append(str(s.student_id))
            r["marks"] += sum(
                c["marks"] for c in s.sections["marks_impact"]["causes"] if c["cause"] == "prerequisite_gap"
            ) / max(1, len(s.sections["root_causes"]))
    impact_total: dict[str, float] = defaultdict(float)
    for s in students.values():
        for c in s.sections["marks_impact"]["causes"]:
            impact_total[c["cause"]] += c["marks"]

    def count(code: str) -> list[StudentV2]:
        return [s for s in students.values() if any(f.code == code for f in s.findings)]

    moves: list[dict[str, Any]] = []
    for g in group_list:
        if g["student_count"] >= 2:
            from_marking = g.get("source") == "marking"
            questions = ", ".join(q(number) for number in g["items"][:8])
            moves.append(
                {
                    "code": "WRITTEN_ERROR" if from_marking else "RETEACH_MISCONCEPTION",
                    "title": f"A mistake several students keep making: {g['tag']}"
                    if from_marking
                    else f"Re-teach the trap: {g['tag']}",
                    "detail": (
                        f"{g['student_count']} students made it on more than one written answer "
                        f"({g['marks']:g} marks) on {questions}."
                        if from_marking
                        else f"{g['student_count']} students fell for it repeatedly ({g['marks']:g} marks) on {questions}."
                    ),
                    "action": (
                        "Show this group one marked script with the mistake, then have them correct their own answers to "
                        f"{questions}; it usually takes one class to fix a habit like this."
                        if from_marking
                        else "Run a 15-minute session with this re-teach group: contrast the trap with the correct method on one worked example."
                    ),
                    "students": g["student_count"],
                    "student_ids": [st["student_id"] for st in g["students"]],
                    "marks": g["marks"],
                    "items": g["items"],
                    "group_tag": g["tag"],
                }
            )
    for r in sorted(roots.values(), key=lambda r: -r["students"]):
        if r["students"] >= 2:
            deps = ", ".join(sorted(r["dependents"]))
            moves.append(
                {
                    "code": "RETEACH_PREREQUISITE",
                    "title": f"Re-teach {r['root']} before {deps}",
                    "detail": f"{r['students']} students are weak on {deps} and also on its prerequisite {r['root']}.",
                    "action": f"Start the next lecture with a short {r['root']} recap; then revisit {deps}.",
                    "students": r["students"],
                    "student_ids": r["ids"],
                    "marks": round(r["marks"], 2),
                    "items": [],
                }
            )
    if len(trouble) >= max(3, math.ceil(0.2 * max(len(captured), 1))):
        moves.append(
            {
                "code": "PAPER_TOO_LONG",
                "title": "Many students ran out of time",
                "detail": f"{len(trouble)} of {len(captured)} students were in time trouble "
                f"({impact_total.get('not_reached', 0.0):g} marks on questions never reached).",
                "action": "Shorten the paper or extend the time; check the suggested expected times in item health.",
                "students": len(trouble),
                "student_ids": [str(s.student_id) for s in trouble],
                "marks": round(impact_total.get("not_reached", 0.0), 2),
                "items": [],
            }
        )
    # Specific topic gaps not already explained by a prerequisite chain or a misconception (the students'
    # TOPIC_GAP findings), grouped by topic: a small-group revision list.
    gap_ids: dict[str, list[str]] = defaultdict(list)
    gap_marks: dict[str, float] = defaultdict(float)
    for s in students.values():
        for f in s.findings:
            if f.code != "TOPIC_GAP":
                continue
            for g in s.sections.get("topic_gaps", []):
                if g["topic"] in f.evidence["topics"]:
                    gap_ids[g["topic"]].append(str(s.student_id))
                    gap_marks[g["topic"]] += g["marks_lost"]
    for topic, ids in sorted(gap_ids.items(), key=lambda kv: -len(kv[1])):
        if len(ids) >= max(3, math.ceil(0.05 * n)):
            moves.append(
                {
                    "code": "RETEACH_TOPIC",
                    "title": f"Small-group revision: {topic}",
                    "detail": f"{len(ids)} students have a clear gap on {topic}: well below the class and "
                    "below their own level on other topics.",
                    "action": "A short recap with one worked example for this group, then a quick check question.",
                    "students": len(ids),
                    "student_ids": ids,
                    "marks": round(gap_marks[topic], 2),
                    "items": [],
                }
            )
    slips = count("SLIPS")
    if len(slips) >= 3:
        moves.append(
            {
                "code": "CHECKING_ROUTINE",
                "title": "Teach a checking routine",
                "detail": f"{len(slips)} students lost {impact_total.get('slip', 0.0):g} marks on questions they very likely knew.",
                "action": "Model a 3-minute end-of-test check (units, what is asked, sign of the answer).",
                "students": len(slips),
                "student_ids": [str(s.student_id) for s in slips],
                "marks": round(impact_total.get("slip", 0.0), 2),
                "items": [],
            }
        )
    gap = count("APPLICATION_GAP")
    if len(gap) >= max(3, math.ceil(0.15 * n)):
        moves.append(
            {
                "code": "APPLICATION_PRACTICE",
                "title": "More guided multi-step practice",
                "detail": f"{len(gap)} students know the concepts but struggle to apply them.",
                "action": "Worked example → faded example → independent problem, in the same lecture.",
                "students": len(gap),
                "student_ids": [str(s.student_id) for s in gap],
                "marks": 0.0,
                "items": [],
            }
        )
    second = count("SECOND_GUESSING")
    if len(second) >= 3:
        moves.append(
            {
                "code": "ANSWER_CHANGES",
                "title": "Discuss when to change an answer",
                "detail": f"{len(second)} students changed correct answers to wrong ones "
                f"({impact_total.get('changed_right_answer', 0.0):g} marks).",
                "action": "Change only with a specific reason; re-check working, not instinct.",
                "students": len(second),
                "student_ids": [str(s.student_id) for s in second],
                "marks": round(impact_total.get("changed_right_answer", 0.0), 2),
                "items": [],
            }
        )
    for st in v1_stats.values():
        if "possibly_ambiguous" in st.flags or "negative_discrimination" in st.flags:
            moves.append(
                {
                    "code": "REVIEW_ITEM",
                    "title": f"Review {q(number_of[st.item_id])} before re-teaching",
                    "detail": "Strong students split between the key and a distractor, or did worse than weaker students.",
                    "action": "Check the wording and key; consider accepting both answers.",
                    "students": st.responses_count,
                    "marks": 0.0,
                    "items": [number_of[st.item_id]],
                }
            )
    if low_effort:
        moves.append(
            {
                "code": "LOW_EFFORT",
                "title": f"Talk to {len(low_effort)} student(s) before using their marks",
                "detail": "Most answers were given within seconds, so these marks don't reflect what they know.",
                "action": "A short, non-judgemental conversation; offer a re-attempt if your policy allows.",
                "students": len(low_effort),
                "student_ids": [str(s.student_id) for s in low_effort],
                "marks": round(impact_total.get("rapid_guess", 0.0), 2),
                "items": [],
            }
        )
    moves.sort(key=lambda m: (-(m["marks"] or 0), -m["students"]))

    talk: list[dict[str, Any]] = []
    for s in students.values():
        reasons = []
        if s.sections["effort"]["low_effort"]:
            reasons.append("Low effort: most answers given within seconds")
        if s.sections["effort"]["selective_give_up"]:
            reasons.append("Gives up quickly on hard questions")
        if s.sections["stamina"] and s.sections["stamina"].get("decline"):
            reasons.append(
                "Possible drop in the second half (or a topic gap: check)"
                if s.sections["stamina"].get("ambiguous")
                else "Clear drop in the second half"
            )
        if s.sections["fit"].get("unusual_pattern"):
            reasons.append("Unusual pattern: misses easy items, gets hard ones")
        if reasons:
            talk.append(
                {"student_id": str(s.student_id), "attempt_id": str(s.attempt_id), "reasons": reasons}
            )

    pwd = [s for s in captured if by_attempt[s.attempt_id].time_multiplier > 1]
    others = [s for s in captured if by_attempt[s.attempt_id].time_multiplier <= 1]

    def trouble_rate(group: list[StudentV2]) -> float | None:
        return (
            round(sum(bool(s.sections["pacing"].get("time_trouble")) for s in group) / len(group), 3)
            if group
            else None
        )

    health = item_health(items, attempts, fit, v1_stats, rapid)
    return {
        "engine": "engine-v2",
        **({"question_labels": {str(k): v for k, v in labels.items()}} if labels else {}),
        "students": n,
        "max_marks": max_marks,
        "teaching_moves": moves,
        "groups": group_list,
        "talk_to_first": talk,
        "impact": {k: round(v, 2) for k, v in sorted(impact_total.items(), key=lambda kv: -kv[1])},
        "habits": {
            "time_trouble": len(trouble),
            "second_guessing": len(second),
            "slips": len(slips),
            "overconfident": len(count("OVERCONFIDENT")),
            "stamina_drop": len(count("STAMINA_DROP")),
        },
        "quality": {
            "kr20": round(alpha, 3) if alpha is not None else None,
            "sem_marks": round(sem, 2) if sem is not None else None,
            "speededness": round(speeded, 3),
            "low_effort_share": round(len(low_effort) / n, 3) if n else None,
            "capture_coverage": round(len(captured) / n, 3) if n else None,
            "items_needing_review": sum(
                1
                for h in health
                if (h["flags"] and h["flags"] != ["insufficient_responses"])
                or h["difficulty_mismatch"]
                or h["suggested_expected_seconds"]
                or (h["point_biserial"] is not None and h["point_biserial"] < 0.15)
            ),
            "items": health,
        },
        "pwd": {
            "students": len(pwd),
            "time_trouble_rate": trouble_rate(pwd),
            "others_time_trouble_rate": trouble_rate(others),
        },
    }
