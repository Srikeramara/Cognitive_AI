"""Behaviour simulator: turns a student profile into a realistic attempt (answers + interaction events).

Used by the demo seed (written straight to the database) and by the scenario acceptance test (driven
through the real HTTP API, exactly like the web app). Correctness follows a Rasch model so the engine's
statistics have realistic data to work with; every other behaviour (pace, rapid guessing, traps, slips,
answer changes, confidence, fatigue, poor pacing) is an explicit, documented knob.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Any

DIFFICULTY_B = {"easy": -1.0, "medium": 0.0, "hard": 1.0}


@dataclass(frozen=True, slots=True)
class SimOption:
    id: str
    correct: bool
    rationale: str | None = None


@dataclass(frozen=True, slots=True)
class SimItem:
    item_id: str
    number: int
    topic: str
    difficulty: str
    demand: str  # concept | application
    expected_seconds: int
    question_type: str
    options: tuple[SimOption, ...] = ()
    numeric_answer: float | None = None


@dataclass(frozen=True, slots=True)
class Behaviour:
    name: str
    ability: float = 0.0  # logit
    concept_pace: float = 1.0  # time spent / expected time
    application_pace: float = 1.0
    pace_sd: float = 0.2
    rapid_rate: float = 0.0  # share of items answered in 1–3 s with a random option
    rapid_on_hard_only: bool = False
    trap: str | None = None  # distractor rationale this student falls for
    trap_rate: float = 0.0
    slip_rate: float = 0.0  # chance of a careless error on an item they'd very likely get right
    change_rate: float = 0.05  # chance of changing an answer
    harmful_changes: float = 0.3  # share of changes that turn a right answer wrong
    confidence: str = "calibrated"  # calibrated | overconfident | underconfident | none
    fatigue: float = 0.0  # ability drop (logits) by the last item
    early_overinvest: float = 1.0  # pace multiplier on the first third of the paper
    weak_topics: frozenset[str] = frozenset()
    weak_penalty: float = 2.5
    # Per-topic penalties override weak_penalty: real prerequisite gaps are worst at the root.
    topic_penalties: tuple[tuple[str, float], ...] = ()
    multiplier: float = 1.0  # PwD compensatory time


@dataclass(slots=True)
class FinalAnswer:
    option_ids: list[str] = field(default_factory=list)
    value: float | None = None
    confidence: str | None = None


@dataclass(slots=True)
class Plan:
    events: list[tuple[str, str | None, int, dict[str, Any]]]
    answers: dict[str, FinalAnswer]
    submit_offset_ms: int
    timed_out: bool


def _sigmoid(x: float) -> float:
    return 1 / (1 + math.exp(-x))


def _wrong_value(answer: float, rng: random.Random) -> float:
    return round(answer * rng.choice([0.5, 2.0, 1.3, 0.7]), 4)


def plan_attempt(items: list[SimItem], b: Behaviour, rng: random.Random, allowed_ms: int) -> Plan:
    events: list[tuple[str, str | None, int, dict[str, Any]]] = [("session_start", None, 0, {})]
    answers: dict[str, FinalAnswer] = {}
    t, n, timed_out = 0, len(items), False
    third = max(1, n // 3)
    # Per-question randomness keyed by the question, so a shuffled paper changes only what genuinely
    # depends on position (fatigue, pacing), not which questions the student happens to know.
    base_seed = rng.randrange(10**9)
    for pos, item in enumerate(items):
        rng = random.Random(base_seed * 1009 + item.number)
        pace = b.application_pace if item.demand == "application" else b.concept_pace
        if pos < third:
            pace *= b.early_overinvest
        hard = item.difficulty == "hard" or (item.demand == "application" and item.difficulty != "easy")
        rapid = rng.random() < b.rapid_rate and (hard or not b.rapid_on_hard_only)
        if rapid:
            dwell = rng.randint(1000, 2600)
        else:
            dwell = int(
                item.expected_seconds * 1000 * b.multiplier * pace * math.exp(rng.gauss(0, b.pace_sd))
            )
        if t + dwell > allowed_ms - 2000:
            timed_out = True
            break
        events.append(("item_view", item.item_id, t, {}))

        ability = b.ability - b.fatigue * (pos / max(n - 1, 1))
        penalties = dict(b.topic_penalties)
        if item.topic in penalties:
            ability -= penalties[item.topic]
        elif item.topic in b.weak_topics:
            ability -= b.weak_penalty
        p = _sigmoid(ability - DIFFICULTY_B.get(item.difficulty, 0.0))
        correct = rng.random() < p
        slip = False
        if correct and p >= 0.8 and item.difficulty != "hard" and rng.random() < b.slip_rate:
            correct, slip = False, True
            dwell = max(1500, int(dwell * 0.45))  # careless errors are rushed

        final = FinalAnswer()
        initial: dict[str, Any] | None = None
        if item.options:
            right = [o for o in item.options if o.correct]
            wrong = [o for o in item.options if not o.correct]
            trap = next((o for o in wrong if b.trap and o.rationale == b.trap), None)
            if rapid:
                chosen = rng.choice(list(item.options))
            elif trap and rng.random() < b.trap_rate:
                chosen = trap
            elif correct:
                chosen = right[0]
            else:
                chosen = rng.choice(wrong)
            changed = not rapid and rng.random() < b.change_rate
            if changed:
                if chosen.correct and rng.random() < b.harmful_changes:
                    initial = {"option_ids": [chosen.id]}  # right → wrong: talked themselves out of it
                    chosen = rng.choice(wrong)
                elif chosen.correct:
                    initial = {"option_ids": [rng.choice(wrong).id]}  # wrong → right
                else:
                    others = [o for o in wrong if o.id != chosen.id] or wrong
                    initial = {"option_ids": [rng.choice(others).id]}  # wrong → wrong
            final.option_ids = [chosen.id]
            is_right = chosen.correct
        else:
            assert item.numeric_answer is not None
            if rapid:
                final.value = _wrong_value(item.numeric_answer, rng)
            else:
                final.value = item.numeric_answer if correct else _wrong_value(item.numeric_answer, rng)
            is_right = final.value == item.numeric_answer
        first_payload = initial or (
            {"option_ids": final.option_ids} if final.option_ids else {"value": final.value}
        )
        answer_at = t + (dwell * 2 // 5 if slip else dwell * 3 // 5)
        events.append(("answer_select", item.item_id, answer_at, first_payload))
        if initial:
            change_payload = {"option_ids": final.option_ids} if final.option_ids else {"value": final.value}
            events.append(("answer_change", item.item_id, t + dwell * 9 // 10, change_payload))

        if b.confidence != "none" and not rapid:
            if b.confidence == "overconfident":
                conf = "high" if rng.random() < 0.85 else "medium"
            elif b.confidence == "underconfident":
                conf = "low" if rng.random() < 0.6 else "medium"
            else:
                conf = (
                    ("high" if rng.random() < 0.8 else "medium")
                    if is_right
                    else rng.choice(["low", "medium"])
                )
            final.confidence = conf
            events.append(("confidence_set", item.item_id, t + dwell * 19 // 20, {"value": conf}))
        answers[item.item_id] = final
        t += dwell
    submit_at = allowed_ms - 1000 if timed_out else t
    events.append(("submit", None, submit_at, {}))
    return Plan(events=events, answers=answers, submit_offset_ms=submit_at, timed_out=timed_out)
