"""Cognitive analytics engine (rule-based, deterministic, no AI).

Pure functions over plain dataclasses: no database access, so every rule is unit-testable.
Outputs are *indicators with evidence*, never diagnoses. The AI layer (later phase, with explicit
permission) will only add narrative on top of these numbers; it will not replace them.
"""

from __future__ import annotations

import statistics
import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from pathwise.modules.analytics.models import LearningPattern
from pathwise.modules.assessments.numbering import number_labels

ENGINE_VERSION = "engine-v2"


# --- Inputs -----------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Thresholds:
    accuracy: float = 0.70  # at or above → "accurate"
    slow_time_ratio: float = 1.20  # above → "slow" (time spent / accommodation-adjusted expected time)
    min_items: int = 5
    strength_accuracy: float = 0.85
    focus_accuracy: float = 0.60
    focus_time_ratio: float = 1.50
    co_target_score: float = 0.60  # NBA: a student "attains" a CO at ≥ 60 % of its marks
    co_level_cutoffs: tuple[float, float, float] = (0.50, 0.60, 0.70)  # % of students → level 1 / 2 / 3


@dataclass(frozen=True, slots=True)
class ItemMeta:
    item_id: uuid.UUID
    number: int  # position in the master paper (stable across shuffled attempts)
    topic_id: uuid.UUID
    topic_title: str
    unit_sequence: int
    course_outcome_code: str | None
    difficulty: str
    cognitive_demand: str  # concept | application
    expected_time_seconds: int
    marks: float
    option_labels: dict[uuid.UUID, str] = field(default_factory=dict)
    correct_option_ids: frozenset[uuid.UUID] = frozenset()
    bloom_level: int = 3
    # Normalised distractor rationale per option ("ignores the mole ratio") for misconception detection
    option_rationales: dict[uuid.UUID, str] = field(default_factory=dict)
    question_type: str = "mcq_single"
    choice_group: str | None = None  # internal choice: "answer 11(a) OR 11(b)"
    # Written answers: rubric error id → normalised label ("missing units"). The written-answer
    # counterpart of option_rationales: what the marker can tick when a known mistake appears.
    error_tags: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class ResponseObs:
    item_id: uuid.UUID
    answered: bool
    is_correct: bool | None
    marks_awarded: float | None
    time_spent_ms: int
    visit_count: int
    change_count: int
    confidence: str | None
    selected_option_ids: tuple[uuid.UUID, ...] = ()
    initial_is_correct: bool | None = None
    wrong_to_right: int = 0
    right_to_wrong: int = 0
    wrong_to_wrong: int = 0
    first_answer_latency_ms: int | None = None
    # Share of the item's marks earned (1 full, 0.5 half, < 0 under negative marking); None = unmarked.
    score: float | None = None
    rubric_selection: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class AttemptObs:
    attempt_id: uuid.UUID
    student_id: uuid.UUID
    time_multiplier: float
    capture_enabled: bool
    marks_obtained: float
    max_marks: float
    item_order: tuple[uuid.UUID, ...]
    responses: dict[uuid.UUID, ResponseObs]
    time_used_ms: int | None = None
    allowed_ms: int | None = None

    @property
    def score_fraction(self) -> float:
        return self.marks_obtained / self.max_marks if self.max_marks else 0.0


# --- Outputs ----------------------------------------------------------------------------------


WRITTEN_TYPES = frozenset({"short_answer", "long_answer"})


def credit(r: ResponseObs | None) -> float | None:
    """How much of the item the student got right, 0..1, for *knowledge* measures.

    Partial marks count (11.7 of 13 is 0.9 of an answer). A negative-marking penalty counts as 0, not
    less: it's the cost of a guess, measured separately, not extra ignorance.
    """
    if r is None or r.is_correct is None:
        return None
    if r.score is not None:
        return min(1.0, max(0.0, r.score))
    return 1.0 if r.is_correct else 0.0


@dataclass(slots=True)
class Breakdown:
    key: str
    label: str
    correct: float = 0  # credit: partial marks count in proportion
    gradable: int = 0
    time_ms: int = 0
    expected_ms: int = 0

    @property
    def accuracy(self) -> float | None:
        return round(self.correct / self.gradable, 4) if self.gradable else None

    @property
    def time_ratio(self) -> float | None:
        return round(self.time_ms / self.expected_ms, 3) if self.expected_ms and self.time_ms else None

    def as_dict(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "label": self.label,
            "correct": round(self.correct, 2),
            "gradable": self.gradable,
            "accuracy": self.accuracy,
            "time_ms": self.time_ms,
            "expected_ms": self.expected_ms,
            "time_ratio": self.time_ratio,
        }


@dataclass(slots=True)
class AttemptAnalysis:
    attempt_id: uuid.UUID
    student_id: uuid.UUID
    pattern: LearningPattern
    accuracy: float | None
    time_ratio: float | None
    baseline_time_ratio: float | None
    topics: list[dict[str, Any]]
    demand: list[dict[str, Any]]
    topic_demand: list[dict[str, Any]]
    outcomes: list[dict[str, Any]]
    strengths: list[str]
    focus_areas: list[str]
    confidence: dict[str, Any]
    behaviour: dict[str, Any]
    item_path: list[dict[str, Any]]
    evidence: list[str]
    alternative_explanations: list[str]

    def details(self) -> dict[str, Any]:
        return {
            "topics": self.topics,
            "demand": self.demand,
            "topic_demand": self.topic_demand,
            "outcomes": self.outcomes,
            "strengths": self.strengths,
            "focus_areas": self.focus_areas,
            "confidence": self.confidence,
            "behaviour": self.behaviour,
            "item_path": self.item_path,
            "evidence": self.evidence,
            "alternative_explanations": self.alternative_explanations,
        }


@dataclass(slots=True)
class ItemStats:
    item_id: uuid.UUID
    responses_count: int
    difficulty_index: float | None
    discrimination_index: float | None
    median_time_ratio: float | None
    option_distribution: dict[str, Any]
    flags: list[str]


# --- Rules ------------------------------------------------------------------------------------


def classify(
    accuracy: float | None, time_ratio: float | None, gradable_items: int, t: Thresholds
) -> LearningPattern:
    if accuracy is None or time_ratio is None or gradable_items < t.min_items:
        return LearningPattern.INSUFFICIENT_DATA
    accurate = accuracy >= t.accuracy
    slow = time_ratio > t.slow_time_ratio
    if accurate and not slow:
        return LearningPattern.FLUENT
    if accurate and slow:
        return LearningPattern.CORRECT_BUT_SLOW
    if not accurate and not slow:
        return LearningPattern.FAST_BUT_ERROR_PRONE
    return LearningPattern.SLOW_AND_INCORRECT


def _expected_ms(item: ItemMeta, multiplier: float) -> int:
    return int(item.expected_time_seconds * 1000 * multiplier)


def analyse_attempt(
    attempt: AttemptObs,
    items: dict[uuid.UUID, ItemMeta],
    t: Thresholds,
    *,
    baseline_time_ratio: float | None = None,
) -> AttemptAnalysis:
    overall = Breakdown("overall", "Overall")
    topics: dict[uuid.UUID, Breakdown] = {}
    demand: dict[str, Breakdown] = {}
    topic_demand: dict[tuple[uuid.UUID, str], Breakdown] = {}
    outcomes: dict[str, dict[str, float]] = defaultdict(lambda: {"obtained": 0.0, "max": 0.0})
    conf: dict[str, list[int]] = {
        "confident_correct": [],
        "confident_incorrect": [],
        "unsure_correct": [],
        "unsure_incorrect": [],
    }
    revisits = changes = unanswered = 0
    item_path: list[dict[str, Any]] = []

    for display_no, iid in enumerate(attempt.item_order, start=1):
        meta = items[iid]
        r = attempt.responses.get(iid)
        expected = _expected_ms(meta, attempt.time_multiplier)
        time_ms = r.time_spent_ms if (r and attempt.capture_enabled) else 0
        gradable = r is not None and r.is_correct is not None
        correct = bool(r and r.is_correct)

        buckets = [
            overall,
            topics.setdefault(meta.topic_id, Breakdown(str(meta.topic_id), meta.topic_title)),
            demand.setdefault(
                meta.cognitive_demand, Breakdown(meta.cognitive_demand, meta.cognitive_demand.title())
            ),
            topic_demand.setdefault(
                (meta.topic_id, meta.cognitive_demand),
                Breakdown(
                    f"{meta.topic_id}:{meta.cognitive_demand}",
                    f"{meta.topic_title} · {meta.cognitive_demand}",
                ),
            ),
        ]
        for b in buckets:
            if gradable:
                b.gradable += 1
                b.correct += credit(r) or 0.0
            if time_ms:
                b.time_ms += time_ms
                b.expected_ms += expected

        if meta.course_outcome_code:
            outcomes[meta.course_outcome_code]["max"] += meta.marks
            # CO attainment measures knowledge: a negative-marking penalty doesn't reduce it below zero.
            outcomes[meta.course_outcome_code]["obtained"] += max(0.0, r.marks_awarded or 0.0) if r else 0.0

        if r is not None:
            if not r.answered:
                unanswered += 1
            revisits += max(r.visit_count - 1, 0)
            changes += r.change_count
            if r.confidence and gradable:
                sure = r.confidence == "high"
                unsure = r.confidence == "low"
                if sure:
                    conf["confident_correct" if correct else "confident_incorrect"].append(display_no)
                elif unsure:
                    conf["unsure_correct" if correct else "unsure_incorrect"].append(display_no)

        item_path.append(
            {
                "number": display_no,  # order this student saw (papers may be shuffled)
                "paper_number": meta.number,  # position in the master paper, as in item analysis
                "item_id": str(iid),
                "topic": meta.topic_title,
                "demand": meta.cognitive_demand,
                "is_correct": r.is_correct if r else False,
                "answered": bool(r and r.answered),
                "time_ms": time_ms,
                "expected_ms": expected,
                "visits": r.visit_count if r else 0,
                "changes": r.change_count if r else 0,
                "confidence": r.confidence if r else None,
            }
        )

    accuracy = overall.accuracy
    time_ratio = overall.time_ratio if attempt.capture_enabled else None
    pattern = classify(accuracy, time_ratio, overall.gradable, t)

    strengths, focus = [], []
    for b in topics.values():
        if b.accuracy is None:
            continue
        if b.accuracy >= t.strength_accuracy and (b.time_ratio is None or b.time_ratio <= 1.1):
            strengths.append(b.label)
        elif b.accuracy < t.focus_accuracy or (
            b.time_ratio is not None and b.time_ratio > t.focus_time_ratio
        ):
            focus.append(b.label)

    evidence = _evidence(
        overall,
        demand,
        topics,
        revisits=revisits,
        changes=changes,
        conf=conf,
        baseline=baseline_time_ratio,
        capture=attempt.capture_enabled,
        labels=number_labels([items[iid].choice_group for iid in attempt.item_order if iid in items]),
    )
    return AttemptAnalysis(
        attempt_id=attempt.attempt_id,
        student_id=attempt.student_id,
        pattern=pattern,
        accuracy=accuracy,
        time_ratio=time_ratio,
        baseline_time_ratio=baseline_time_ratio,
        topics=[b.as_dict() for b in topics.values()],
        demand=[b.as_dict() for b in demand.values()],
        topic_demand=[
            {**b.as_dict(), "topic_id": str(tid), "demand": d} for (tid, d), b in topic_demand.items()
        ],
        outcomes=[
            {
                "code": code,
                "obtained": round(v["obtained"], 2),
                "max": v["max"],
                "fraction": round(v["obtained"] / v["max"], 4) if v["max"] else None,
            }
            for code, v in sorted(outcomes.items())
        ],
        strengths=strengths,
        focus_areas=focus,
        confidence={k: v for k, v in conf.items()},
        behaviour={
            "revisits": revisits,
            "answer_changes": changes,
            "unanswered": unanswered,
            "capture_enabled": attempt.capture_enabled,
            "time_multiplier": attempt.time_multiplier,
        },
        item_path=item_path,
        evidence=evidence,
        alternative_explanations=_alternatives(pattern),
    )


def _evidence(
    overall: Breakdown,
    demand: dict[str, Breakdown],
    topics: dict[uuid.UUID, Breakdown],
    *,
    revisits: int,
    changes: int,
    conf: dict[str, list[int]],
    baseline: float | None,
    capture: bool,
    labels: dict[int, str],
) -> list[str]:
    out: list[str] = []
    if overall.accuracy is not None:
        out.append(f"{overall.correct:g}/{overall.gradable} questions correct ({overall.accuracy:.0%}).")
    concept, application = demand.get("concept"), demand.get("application")
    if concept and application and concept.accuracy is not None and application.accuracy is not None:
        out.append(
            f"Concept questions {concept.accuracy:.0%} correct vs application questions {application.accuracy:.0%}."
        )
    if capture and application and application.time_ratio:
        out.append(f"Application questions took {application.time_ratio:.1f}× the expected time.")
    weakest = min(
        (b for b in topics.values() if b.accuracy is not None), key=lambda b: b.accuracy or 0, default=None
    )
    if weakest and weakest.accuracy is not None and weakest.accuracy < 0.6:
        out.append(f"Lowest accuracy in {weakest.label}: {weakest.correct:g}/{weakest.gradable}.")
    if capture and revisits:
        out.append(f"{revisits} revisit(s) and {changes} answer change(s) during the attempt.")
    if conf["confident_incorrect"]:
        out.append(
            "Marked high confidence but answered incorrectly on "
            + ", ".join(f"Q{labels.get(n, n)}" for n in conf["confident_incorrect"])
            + "."
        )
    if baseline is not None and overall.time_ratio is not None:
        delta = overall.time_ratio - baseline
        out.append(f"Pace vs own earlier assessments: {'+' if delta >= 0 else ''}{delta:.2f}× expected time.")
    if not capture:
        out.append("Interaction capture was not consented to, so timing-based indicators are unavailable.")
    return out


def _alternatives(pattern: LearningPattern) -> list[str]:
    common = ["Test-taking environment (connectivity, noise, device)."]
    match pattern:
        case LearningPattern.CORRECT_BUT_SLOW:
            return [
                "A deliberate, careful checking style.",
                "Reading load of word problems (e.g. regional-language-medium schooling).",
                *common,
            ]
        case LearningPattern.FAST_BUT_ERROR_PRONE:
            return [
                "Misreading units or question wording under time pressure.",
                "Gaps in a prerequisite topic rather than the assessed one.",
                *common,
            ]
        case LearningPattern.SLOW_AND_INCORRECT:
            return [
                "A gap that traces back to an earlier prerequisite topic.",
                "Unfamiliar question format rather than unfamiliar content.",
                *common,
            ]
        case _:
            return common


def item_statistics(
    items: dict[uuid.UUID, ItemMeta], attempts: list[AttemptObs], t: Thresholds
) -> list[ItemStats]:
    """Classical test theory per item: difficulty (p), discrimination (upper − lower 27 %), timing, distractors."""
    ranked = sorted(attempts, key=lambda a: a.score_fraction, reverse=True)
    k = max(1, round(len(ranked) * 0.27)) if len(ranked) >= 4 else 0
    upper = {a.attempt_id for a in ranked[:k]}
    lower = {a.attempt_id for a in ranked[-k:]} if k else set()

    stats: list[ItemStats] = []
    for iid, meta in items.items():
        rows = [(a, a.responses.get(iid)) for a in attempts]
        graded = [(a, r) for a, r in rows if r is not None and r.is_correct is not None]
        n = len(graded)
        p = round(sum(credit(r) or 0.0 for _, r in graded) / n, 4) if n else None

        def p_of(
            group: set[uuid.UUID], graded: list[tuple[AttemptObs, ResponseObs]] = graded
        ) -> float | None:
            g = [r for a, r in graded if a.attempt_id in group]
            return sum(credit(r) or 0.0 for r in g) / len(g) if g else None

        pu, pl = p_of(upper), p_of(lower)
        d = round(pu - pl, 4) if pu is not None and pl is not None else None

        ratios = [
            r.time_spent_ms / _expected_ms(meta, a.time_multiplier)
            for a, r in rows
            if r is not None and a.capture_enabled and r.time_spent_ms > 0
        ]
        median_ratio = round(statistics.median(ratios), 3) if ratios else None

        distribution: dict[str, Any] = {}
        if meta.option_labels:

            def dist(
                group: set[uuid.UUID] | None,
                rows: list[tuple[AttemptObs, ResponseObs | None]] = rows,
                meta: ItemMeta = meta,
            ) -> dict[str, float]:
                picks: dict[str, int] = defaultdict(int)
                total = 0
                for a, r in rows:
                    if r is None or (group is not None and a.attempt_id not in group):
                        continue
                    total += 1
                    if not r.selected_option_ids:
                        picks["blank"] += 1
                    for oid in r.selected_option_ids:
                        picks[meta.option_labels.get(oid, "?")] += 1
                return {label: round(c / total, 4) for label, c in sorted(picks.items())} if total else {}

            distribution = {
                "all": dist(None),
                "upper": dist(upper),
                "lower": dist(lower),
                "correct_labels": sorted(
                    meta.option_labels[o] for o in meta.correct_option_ids if o in meta.option_labels
                ),
            }

        stats.append(
            ItemStats(
                item_id=iid,
                responses_count=n,
                difficulty_index=p,
                discrimination_index=d,
                median_time_ratio=median_ratio,
                option_distribution=distribution,
                flags=_item_flags(meta, p=p, d=d, ratio=median_ratio, dist=distribution, n=n),
            )
        )
    return stats


def _item_flags(
    meta: ItemMeta, *, p: float | None, d: float | None, ratio: float | None, dist: dict[str, Any], n: int
) -> list[str]:
    flags: list[str] = []
    if n < 10 or p is None:
        return ["insufficient_responses"] if n < 10 else flags
    if p < 0.30:
        flags.append("very_difficult")
    if p > 0.90 and meta.difficulty in ("medium", "hard"):
        flags.append("easier_than_tagged")
    if p < 0.45 and meta.difficulty == "easy":
        flags.append("harder_than_tagged")
    if d is not None and d < 0.20:
        flags.append("low_discrimination")
    if d is not None and d < 0:
        flags.append("negative_discrimination")
    if ratio is not None and ratio > 1.8:
        flags.append("slow_for_class")
    upper = dist.get("upper") or {}
    correct = set(dist.get("correct_labels") or [])
    key_share = sum(upper.get(c, 0) for c in correct)
    wrong_upper = [share for label, share in upper.items() if label not in correct and label != "blank"]
    # Strong students split between the key and one distractor: a distractor drawing ≥ 25 % of the
    # upper group and at least half as many of them as the key suggests ambiguity, not a knowledge gap.
    if wrong_upper and max(wrong_upper) >= 0.25 and max(wrong_upper) >= 0.5 * key_share:
        flags.append("possibly_ambiguous")
    return flags


def co_attainment(
    per_student_outcomes: Iterable[list[dict[str, Any]]], t: Thresholds
) -> list[dict[str, Any]]:
    """NBA direct attainment: share of students scoring ≥ target on each CO's items → level 0–3.

    ``per_student_outcomes`` is each student's ``AttemptAnalysis.outcomes`` list.
    """
    per_co: dict[str, list[float]] = defaultdict(list)
    for outcomes in per_student_outcomes:
        for o in outcomes:
            if o["fraction"] is not None:
                per_co[o["code"]].append(o["fraction"])
    out = []
    for code in sorted(per_co):
        fractions = per_co[code]
        share = sum(f >= t.co_target_score for f in fractions) / len(fractions)
        level = sum(share >= cut for cut in t.co_level_cutoffs)
        out.append(
            {
                "code": code,
                "students": len(fractions),
                "students_attained_pct": round(share * 100, 1),
                "attainment_level": level,
                "target_score_pct": round(t.co_target_score * 100),
            }
        )
    return out
