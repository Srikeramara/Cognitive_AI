"""Per-student analysis (engine v2): evidence quality → measurement → diagnosis → habits → impact → findings."""

from __future__ import annotations

import math
import statistics
import uuid
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from pathwise.modules.analytics.engine.core import (
    WRITTEN_TYPES,
    AttemptObs,
    ItemMeta,
    ResponseObs,
    Thresholds,
    classify,
    credit,
)
from pathwise.modules.analytics.engine.findings import Finding, render
from pathwise.modules.analytics.engine.stats import (
    RaschFit,
    beta_mastery,
    binomial_tail,
    estimate_theta,
    fisher_greater,
    logistic_with_offsets,
    person_fit_lz,
    poisson_binomial_cdf,
    sigmoid,
    spearman,
)
from pathwise.modules.analytics.models import LearningPattern
from pathwise.modules.assessments.numbering import number_labels

CONFIDENCE_PROB = {"low": 0.35, "medium": 0.65, "high": 0.9}
RAPID_FLOOR_MS = 3_000
RAPID_FRACTION = 0.10
LOW_EFFORT_RTE = 0.80
SLIP_P = 0.80
LUCKY_P = 0.25
RECENCY_DECAY = 0.7
STAMINA_BEYOND_GAPS_Z = -1.5  # position effect still needed once the student's topic gaps are modelled
STAMINA_CLEAR_Z = -2.3  # ...and between the two, fatigue and a topic gap both fit: say so
TOPIC_GAP_ALPHA = 0.05
GAP_ALPHA = 0.01  # a prerequisite chain must be this unlikely by chance, given the student's level elsewhere
# Each topic in the chain is only screened (P ≤ 0.25 on its own): prerequisite topics often have just a few
# questions, so the significance is demanded of the pooled chain, not of every small topic.
PREREQ_ALPHA = 0.25

IMPACT_ORDER = (
    "not_reached",
    "left_blank",
    "rapid_guess",
    "changed_right_answer",
    "slip",
    "misconception",
    "recurring_error",  # a mistake the marker ticked on several written answers ("missing units")
    "prerequisite_gap",
    "partly_right",  # marks dropped on written answers that were mostly right
    "not_yet_learned",
)
RECOVERABLE = frozenset(
    {"not_reached", "rapid_guess", "changed_right_answer", "slip", "misconception", "recurring_error"}
)


@dataclass(frozen=True, slots=True)
class HistoryObs:
    """One earlier answer by the student on a topic (age 1 = previous assessment)."""

    student_id: uuid.UUID
    topic_id: uuid.UUID
    correct: bool
    age: int


@dataclass(frozen=True, slots=True)
class CourseContext:
    topic_titles: dict[uuid.UUID, str]
    prerequisites: dict[uuid.UUID, frozenset[uuid.UUID]]  # topic → topics it depends on


@dataclass(slots=True)
class ItemView:
    """One student's interaction with one item, enriched with model expectations."""

    meta: ItemMeta
    display_no: int
    r: ResponseObs | None
    expected_ms: int
    answered: bool
    correct: bool | None  # None = ungradable (manual evaluation)
    viewed: bool | None  # None = unknown (no interaction capture)
    rapid: bool
    p: float | None = None
    marks_lost: float = 0.0
    chosen_tag: str | None = None
    cause: str | None = None
    error_tags: tuple[str, ...] = ()  # written answers: known mistakes the marker ticked

    @property
    def trustworthy(self) -> bool:
        return self.answered and not self.rapid and self.correct is not None

    @property
    def credit(self) -> float:
        """0..1 share of the answer that was right (partial marks count); 0 if unmarked or wrong."""
        return credit(self.r) or 0.0

    @property
    def written(self) -> bool:
        return self.meta.question_type in WRITTEN_TYPES


def normalise_tag(text: str | None) -> str | None:
    if not text:
        return None
    tag = " ".join(text.strip().lower().split()).rstrip(".")
    return tag or None


def rapid_threshold_ms(meta: ItemMeta, multiplier: float) -> int:
    return max(RAPID_FLOOR_MS, int(meta.expected_time_seconds * 1000 * multiplier * RAPID_FRACTION))


def _not_chosen(attempt: AttemptObs, items: dict[uuid.UUID, ItemMeta]) -> set[uuid.UUID]:
    """Internal choice: the alternatives a student didn't pick aren't questions they left blank.

    If one alternative in a group was answered, the others drop out of the analysis. If none was, the
    group is a single unanswered question (its first alternative), not two.
    """
    groups: dict[str, list[uuid.UUID]] = defaultdict(list)
    for iid in attempt.item_order:
        if items[iid].choice_group:
            groups[str(items[iid].choice_group)].append(iid)
    skip: set[uuid.UUID] = set()
    for alternatives in groups.values():
        answered = [i for i in alternatives if (r := attempt.responses.get(i)) is not None and r.answered]
        if answered:
            skip.update(i for i in alternatives if i not in answered)
        else:
            skip.update(alternatives[1:])
    return skip


def build_views(attempt: AttemptObs, items: dict[uuid.UUID, ItemMeta]) -> list[ItemView]:
    views: list[ItemView] = []
    skip = _not_chosen(attempt, items)
    for display_no, iid in enumerate(attempt.item_order, start=1):
        if iid in skip:
            continue
        meta = items[iid]
        r = attempt.responses.get(iid)
        answered = bool(r and r.answered)
        correct = r.is_correct if (r and answered) else (False if not answered else None)
        viewed = (r is not None and r.visit_count > 0) if attempt.capture_enabled else None
        expected = int(meta.expected_time_seconds * 1000 * attempt.time_multiplier)
        rapid = bool(
            attempt.capture_enabled
            and r
            and answered
            and r.time_spent_ms < rapid_threshold_ms(meta, attempt.time_multiplier)
        )
        chosen = None
        if r and r.selected_option_ids and not r.is_correct:
            chosen = next(
                (meta.option_rationales.get(o) for o in r.selected_option_ids if o in meta.option_rationales),
                None,
            )
        lost = 0.0
        if r is None or r.is_correct is not None:
            lost = meta.marks - ((r.marks_awarded or 0.0) if r else 0.0)
        ticked = tuple(meta.error_tags[e] for e in (r.rubric_selection if r else ()) if e in meta.error_tags)
        views.append(
            ItemView(
                meta,
                display_no,
                r,
                expected,
                answered,
                correct,
                viewed,
                rapid,
                marks_lost=max(lost, 0.0),
                chosen_tag=chosen,
                error_tags=ticked,
            )
        )
    return views


@dataclass(slots=True)
class StudentV2:
    attempt_id: uuid.UUID
    student_id: uuid.UUID
    pattern: LearningPattern
    accuracy: float | None
    time_ratio: float | None
    sections: dict[str, Any]
    findings: list[Finding] = field(default_factory=list)

    def details(self) -> dict[str, Any]:
        return {**self.sections, "findings": [f.as_dict() for f in self.findings]}


# --- sections ---------------------------------------------------------------------------------


def effort_section(
    views: list[ItemView], class_p: dict[uuid.UUID, float | None], capture: bool
) -> dict[str, Any]:
    answered = [v for v in views if v.answered]
    rapid = [v for v in answered if v.rapid]
    rte = 1 - len(rapid) / len(answered) if answered and capture else None
    hard_rapid = [v for v in rapid if (class_p.get(v.meta.item_id) or 1) < 0.5]
    return {
        "capture_enabled": capture,
        "answered": len(answered),
        "rapid": len(rapid),
        "rapid_items": [v.display_no for v in rapid],
        "rte": round(rte, 3) if rte is not None else None,
        "low_effort": bool(rte is not None and len(answered) >= 5 and rte < LOW_EFFORT_RTE),
        "selective_give_up": bool(len(rapid) >= 3 and len(hard_rapid) / len(rapid) >= 0.7),
        "rapid_hard": len(hard_rapid),
        "rapid_hard_items": [v.display_no for v in hard_rapid],
    }


def fit_section(
    views: list[ItemView], fit: RaschFit | None, student: uuid.UUID, class_p: dict[uuid.UUID, float | None]
) -> dict[str, Any]:
    if fit is None or student not in fit.theta:
        return {"estimated": False}
    for v in views:
        v.p = fit.p(student, v.meta.item_id)
    trusted = [v for v in views if v.trustworthy and v.p is not None]
    likely = [v for v in trusted if v.p is not None and v.p >= SLIP_P]
    unexpected = [v for v in likely if not v.correct]
    expected_misses = sum(1 - (v.p or 0) for v in likely)
    sd = sum((v.p or 0) * (1 - (v.p or 0)) for v in likely) ** 0.5
    ratios = sorted(
        v.r.time_spent_ms / v.expected_ms for v in trusted if v.r and v.r.time_spent_ms > 0 and v.expected_ms
    )
    median_ratio = ratios[len(ratios) // 2] if ratios else None
    # A slip is more than an unlucky miss: either clearly more misses than the model expects for this
    # student, or the careless signature (errors made faster than the student's own usual pace).
    significant = len(unexpected) >= 2 and len(unexpected) >= expected_misses + 1.64 * sd

    # Careless errors also pull the student's own ability estimate down, hiding themselves. So we also
    # anchor on the class: rushed errors (much faster than the student's usual pace) on questions most
    # of the class got right, from a student who scores well when they take their normal time.
    def is_rushed(v: ItemView) -> bool:
        return bool(
            median_ratio
            and v.r
            and v.r.time_spent_ms > 0
            and v.r.time_spent_ms / v.expected_ms <= 0.7 * median_ratio
        )

    careless = [
        v for v in trusted if not v.correct and (class_p.get(v.meta.item_id) or 0) >= 0.6 and is_rushed(v)
    ]
    steady = [v for v in trusted if not is_rushed(v)]
    steady_accuracy = sum(bool(v.correct) for v in steady) / len(steady) if len(steady) >= 5 else None
    if steady_accuracy is None or steady_accuracy < 0.7:
        careless = []
    if significant:
        slips = unexpected
    elif len(careless) >= 2:
        slips = careless
    else:
        slips = []
    lucky = [
        v
        for v in trusted
        if v.correct
        and ((v.p is not None and v.p <= LUCKY_P) or (v.r is not None and v.r.confidence == "low"))
    ]
    lz = person_fit_lz([(1 if v.correct else 0, v.p) for v in trusted if v.p is not None])
    return {
        "estimated": len(trusted) >= 5,
        "theta": round(fit.theta[student], 3),
        "theta_se": round(fit.theta_se[student], 3),
        "slip_items": [v.display_no for v in slips],
        "unexpected_errors": [v.display_no for v in unexpected],
        "expected_misses": round(expected_misses, 2),
        "rushed_errors": [v.display_no for v in careless],
        "steady_accuracy": round(steady_accuracy, 3) if steady_accuracy is not None else None,
        "lucky_items": [v.display_no for v in lucky],
        "lz": round(lz, 2) if lz is not None else None,
        "unusual_pattern": bool(lz is not None and lz < -1.64),
    }


def calibration_section(views: list[ItemView]) -> dict[str, Any] | None:
    rated = [v for v in views if v.trustworthy and v.r and v.r.confidence in CONFIDENCE_PROB]
    if len(rated) < 6:
        return None
    probs = [CONFIDENCE_PROB[v.r.confidence] for v in rated if v.r and v.r.confidence]
    outcomes = [1.0 if v.correct else 0.0 for v in rated]
    bias = statistics.fmean(probs) - statistics.fmean(outcomes)
    brier = statistics.fmean((p - o) ** 2 for p, o in zip(probs, outcomes, strict=True))
    sure = [1.0 if v.correct else 0.0 for v in rated if v.r and v.r.confidence == "high"]
    unsure = [1.0 if v.correct else 0.0 for v in rated if v.r and v.r.confidence in ("low", "medium")]
    acc_sure = statistics.fmean(sure) if sure else None
    acc_unsure = statistics.fmean(unsure) if unsure else None
    resolution = acc_sure - acc_unsure if acc_sure is not None and acc_unsure is not None else None
    if bias >= 0.15 and acc_sure is not None and len(sure) >= 3 and acc_sure < 0.7:
        label = "overconfident"
    elif bias <= -0.15:
        label = "underconfident"
    elif resolution is not None and len(sure) >= 3 and len(unsure) >= 3 and abs(resolution) < 0.1:
        label = "uninformative"
    else:
        label = "well_calibrated"
    return {
        "rated": len(rated),
        "bias": round(bias, 3),
        "brier": round(brier, 3),
        "accuracy_when_sure": round(acc_sure, 3) if acc_sure is not None else None,
        "accuracy_when_unsure": round(acc_unsure, 3) if acc_unsure is not None else None,
        "resolution": round(resolution, 3) if resolution is not None else None,
        "label": label,
    }


def changes_section(views: list[ItemView]) -> dict[str, Any]:
    wr = sum(v.r.wrong_to_right for v in views if v.r)
    rw = sum(v.r.right_to_wrong for v in views if v.r)
    ww = sum(v.r.wrong_to_wrong for v in views if v.r)
    gained = sum(v.meta.marks for v in views if v.r and v.r.initial_is_correct is False and v.correct)
    lost = sum(v.meta.marks for v in views if v.r and v.r.initial_is_correct is True and v.correct is False)
    return {
        "wrong_to_right": wr,
        "right_to_wrong": rw,
        "wrong_to_wrong": ww,
        "net_marks": round(gained - lost, 2),
        "changed_right_items": [
            v.display_no for v in views if v.r and v.r.initial_is_correct is True and v.correct is False
        ],
        "fixed_items": [v.display_no for v in views if v.r and v.r.initial_is_correct is False and v.correct],
    }


def pacing_section(views: list[ItemView], attempt: AttemptObs) -> dict[str, Any]:
    if not attempt.capture_enabled:
        return {"available": False}
    n = len(views)
    unreached = [v for v in views if v.viewed is False]
    cut = max(1, round(n * 0.75))
    early, late = views[:cut], views[cut:]

    def rapid_rate(vs: list[ItemView]) -> float:
        answered = [v for v in vs if v.answered]
        return sum(v.rapid for v in answered) / len(answered) if answered else 0.0

    late_rapid, early_rapid = rapid_rate(late), rapid_rate(early)
    rushed = [v for v in late if v.rapid]
    timed = [v for v in views if v.answered and not v.rapid and v.r and v.r.time_spent_ms > 0]
    rho = (
        spearman([v.r.time_spent_ms for v in timed if v.r], [v.expected_ms for v in timed])
        if len(timed) >= 6
        else None
    )
    time_used = (
        attempt.time_used_ms / attempt.allowed_ms
        if attempt.time_used_ms is not None and attempt.allowed_ms
        else None
    )
    third = max(1, n // 3)
    spent_total = sum(v.r.time_spent_ms for v in views if v.r) or 1
    expected_total = sum(v.expected_ms for v in views) or 1
    spent_first = sum(v.r.time_spent_ms for v in views[:third] if v.r) / spent_total
    expected_first = sum(v.expected_ms for v in views[:third]) / expected_total
    overinvest = expected_first > 0 and spent_first / expected_first >= 1.5
    trouble = bool(
        (unreached or (late_rapid >= 0.4 and late_rapid - early_rapid >= 0.3 and len(rushed) >= 2))
        and (time_used is None or time_used >= 0.9)
    )
    return {
        "available": True,
        "time_used": round(time_used, 3) if time_used is not None else None,
        "unreached_items": [v.display_no for v in unreached],
        "rushed_items": [v.display_no for v in rushed],
        "late_rapid_rate": round(late_rapid, 3),
        "early_rapid_rate": round(early_rapid, 3),
        "allocation_rho": round(rho, 3) if rho is not None else None,
        "early_overinvest": bool(trouble and overinvest),
        "time_trouble": trouble,
    }


def _specifically_weak_topics(
    views: list[ItemView], class_p: dict[uuid.UUID, float | None], *, shaky: bool = False
) -> set[uuid.UUID]:
    """Topics the student scores under 50% on *and* well below the class (gap to class p ≤ −0.3).

    With shaky=True: at most 50% and ≤ −0.2, used where a borderline topic should count as possibly weak.
    """
    max_acc, max_gap = (0.5, -0.2) if shaky else (0.4999, -0.3)
    acc: dict[uuid.UUID, list[int]] = defaultdict(list)
    gap: dict[uuid.UUID, list[float]] = defaultdict(list)
    for v in views:
        if v.trustworthy:
            u = 1 if v.correct else 0
            acc[v.meta.topic_id].append(u)
            if class_p.get(v.meta.item_id) is not None:
                gap[v.meta.topic_id].append(u - (class_p[v.meta.item_id] or 0))
    return {
        t
        for t, a in acc.items()
        if len(a) >= 2
        and statistics.fmean(a) <= max_acc
        and gap.get(t)
        and statistics.fmean(gap[t]) <= max_gap
    }


def stamina_section(
    views: list[ItemView], class_p: dict[uuid.UUID, float | None] | None = None
) -> dict[str, Any] | None:
    result = _stamina(views)
    if result and result.get("decline") and class_p is not None:
        # A weak topic whose questions happened to sit late looks like fatigue, and fatigue makes late
        # topics look weak. Separate the two with one model holding both: a decline with position *and*
        # extra difficulty on the student's weak topics. Fatigue stands only if the position effect is
        # still clear once the topic gaps are accounted for.
        weak = _specifically_weak_topics(views, class_p, shaky=True)
        if weak:
            z = _position_effect_z(views, weak)
            result = {**result, "z_beyond_topic_gaps": round(z, 2)}
            if z > STAMINA_BEYOND_GAPS_Z:
                result = {**result, "decline": False, "explained_by_topic_gaps": True}
            elif z > STAMINA_CLEAR_Z:
                # Both readings fit: report the drop to faculty as uncertain, naming the alternative.
                titles = sorted({v.meta.topic_title for v in views if v.meta.topic_id in weak})
                result = {**result, "ambiguous": True, "competing_topics": titles}
    return result


def _position_effect_z(views: list[ItemView], weak: set[uuid.UUID]) -> float:
    rows = [
        (
            1 if v.correct else 0,
            math.log(v.p / (1 - v.p)),
            (1.0, (v.display_no - 1) / max(len(views) - 1, 1) - 0.5, 1.0 if v.meta.topic_id in weak else 0.0),
        )
        for v in views
        if v.trustworthy and v.p is not None and 0 < v.p < 1
    ]
    coef, se = logistic_with_offsets(rows, prior_mean=(0.0, 0.0, 0.0), prior_sd=(1.5, 2.5, 2.5))
    return coef[1] / se[1] if se[1] > 0 else 0.0


def _stamina(views: list[ItemView], half_of: int | None = None) -> dict[str, Any] | None:
    trusted = [v for v in views if v.trustworthy and v.p is not None]
    if len(trusted) < (12 if half_of else 16):
        return None
    half = (half_of or len(views)) / 2
    # A topic that's weak in both halves is a knowledge gap, not fatigue: leave it out of the comparison.
    by_half: dict[uuid.UUID, tuple[list[int], list[int]]] = defaultdict(lambda: ([], []))
    for v in trusted:
        by_half[v.meta.topic_id][0 if v.display_no <= half else 1].append(1 if v.correct else 0)
    gaps = {
        t
        for t, (a, b) in by_half.items()
        if a and b and statistics.fmean(a) <= 0.34 and statistics.fmean(b) <= 0.34
    }
    trusted = [v for v in trusted if v.meta.topic_id not in gaps]
    first = [(1 if v.correct else 0) - (v.p or 0) for v in trusted if v.display_no <= half]
    second = [(1 if v.correct else 0) - (v.p or 0) for v in trusted if v.display_no > half]
    if len(first) < (6 if half_of else 8) or len(second) < (6 if half_of else 8):
        return None
    # If topics are blocked by position, a weak topic late in the paper looks like fatigue. Only compare
    # halves when enough topics appear in both.
    spanning = {v.meta.topic_id for v in trusted if v.display_no <= half} & {
        v.meta.topic_id for v in trusted if v.display_no > half
    }
    covered = sum(1 for v in trusted if v.meta.topic_id in spanning) / len(trusted)
    if len(spanning) < 2 or covered < 0.5:
        return {"available": False, "reason": "topic order confounds position"}
    f, s = statistics.fmean(first), statistics.fmean(second)
    se = (statistics.variance(first) / len(first) + statistics.variance(second) / len(second)) ** 0.5
    z = (s - f) / se if se > 0 else 0.0
    trend = _trend_z([(v.display_no, (1 if v.correct else 0) - (v.p or 0)) for v in trusted])
    return {
        "available": True,
        "first_half": round(f, 3),
        "second_half": round(s, 3),
        "drop": round(s - f, 3),
        "z": round(z, 2),
        "trend_z": round(trend, 2),
        # A real, sizeable drop: at least 20 points below expectation in the second half, and unlikely to
        # be chance by either the halves test (z ≤ −1.8) or the steadier position-trend test (z ≤ −2.3).
        "decline": s - f <= -0.2 and (z <= -1.8 or trend <= -2.3),
    }


def _trend_z(points: list[tuple[int, float]]) -> float:
    """t statistic of the least-squares slope of residual on position (negative = getting worse)."""
    if len(points) < 4:
        return 0.0
    xs, ys = [x for x, _ in points], [y for _, y in points]
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx == 0:
        return 0.0
    slope = sum((x - mx) * (y - my) for x, y in points) / sxx
    rss = sum((y - my - slope * (x - mx)) ** 2 for x, y in points)
    se = (rss / (len(points) - 2) / sxx) ** 0.5
    return slope / se if se > 0 else 0.0


def misconception_section(views: list[ItemView]) -> list[dict[str, Any]]:
    exposures: dict[str, list[ItemView]] = defaultdict(list)
    for v in views:
        if not v.answered or v.rapid or v.correct is None or not v.meta.option_rationales:
            continue
        for tag in {t for t in v.meta.option_rationales.values() if t}:
            exposures[tag].append(v)
    # Bonferroni across the traps actually tested for this student: testing many traps makes one look
    # significant by luck.
    tested = sum(1 for exposed in exposures.values() if any(not v.correct for v in exposed))
    out = []
    for tag, exposed in exposures.items():
        hits = [v for v in exposed if v.chosen_tag == tag]
        wrong = [v for v in exposed if not v.correct]
        if len(hits) < 2 or not wrong:
            continue
        sure = sum(1 for v in hits if v.r and v.r.confidence == "high")

        # Chance of landing on this trap by luck when wrong = share of that question's distractors carrying
        # the tag. A tag on every distractor ("classification error") has no diagnostic value (chance = 1).
        def share(v: ItemView, tag: str = tag) -> float:
            distractors = len(v.meta.option_labels) - len(v.meta.correct_option_ids)
            tagged = sum(1 for t in v.meta.option_rationales.values() if t == tag)
            return tagged / distractors if distractors > 0 else 1.0

        chance = statistics.fmean(share(v) for v in wrong)
        if chance >= 0.99:
            continue
        p_value = binomial_tail(len(hits), len(wrong), chance)
        alpha = (0.10 if sure >= 2 else 0.05) / max(tested, 1)
        if p_value >= alpha or len(hits) / len(exposed) < 0.4:
            continue
        out.append(
            {
                "tag": tag,
                "hits": len(hits),
                "exposures": len(exposed),
                "rate": round(len(hits) / len(exposed), 3),
                "p_value": round(p_value, 4),
                "alpha": round(alpha, 4),
                "high_confidence": sure,
                "items": [v.display_no for v in hits],
                "item_ids": [str(v.meta.item_id) for v in hits],
                "topics": sorted({v.meta.topic_title for v in hits}),
                "marks_lost": round(sum(v.marks_lost for v in hits), 2),
                "severity": "high" if len(hits) >= 3 or sure >= 2 else "medium",
            }
        )
    return sorted(out, key=lambda m: (-m["marks_lost"], -m["hits"]))


def written_errors_section(views: list[ItemView]) -> list[dict[str, Any]]:
    """Mistakes the marker ticked again and again on written answers (the MCQ-trap counterpart).

    A mistake can only be counted where it was possible: on answers to questions whose rubric lists it.
    Recurring = ticked on at least 2 answers and at least half of those where it was possible.
    """
    exposed: dict[str, list[ItemView]] = defaultdict(list)
    for v in views:
        if v.written and v.answered and v.correct is not None:
            for tag in set(v.meta.error_tags.values()):
                exposed[tag].append(v)
    out = []
    for tag, vs in exposed.items():
        hits = [v for v in vs if tag in v.error_tags]
        if len(hits) < 2 or len(hits) / len(vs) < 0.5:
            continue
        out.append(
            {
                "tag": tag,
                "hits": len(hits),
                "exposures": len(vs),
                "rate": round(len(hits) / len(vs), 3),
                "items": [v.display_no for v in hits],
                "topics": sorted({v.meta.topic_title for v in hits}),
                "marks_lost": round(sum(v.marks_lost for v in hits), 2),
                "severity": "high" if len(hits) >= 3 else "medium",
            }
        )
    return sorted(out, key=lambda m: (-m["hits"], -m["marks_lost"]))


def negative_marking_section(views: list[ItemView]) -> dict[str, Any] | None:
    """Under negative marking, how much did wrong *guesses* cost? (JEE/NEET strategy, not knowledge.)"""
    penalised = [v for v in views if v.r and (v.r.marks_awarded or 0.0) < 0]
    if not any(v.r and v.meta.marks for v in views) or not penalised:
        return None
    lost = round(-sum((v.r.marks_awarded or 0.0) for v in penalised if v.r), 2)
    unsure = [v for v in penalised if v.rapid or (v.r and v.r.confidence in {"low", "medium"})]
    return {
        "penalised": len(penalised),
        "marks_lost": lost,
        "unsure_guesses": len(unsure),
        "unsure_marks_lost": round(-sum((v.r.marks_awarded or 0.0) for v in unsure if v.r), 2),
        "items": [v.display_no for v in penalised],
    }


def bloom_section(views: list[ItemView]) -> list[dict[str, Any]]:
    bands = {"Remember / Understand": (1, 2), "Apply": (3, 3), "Analyse and above": (4, 6)}
    out = []
    for label, (lo, hi) in bands.items():
        vs = [v for v in views if v.trustworthy and lo <= v.meta.bloom_level <= hi]
        if len(vs) >= 2:
            out.append({"band": label, "correct": sum(bool(v.correct) for v in vs), "total": len(vs)})
    return out


def mastery_section(
    views: list[ItemView],
    history: list[HistoryObs],
    ctx: CourseContext,
    class_change: dict[uuid.UUID, float] | None = None,
) -> dict[uuid.UUID, dict[str, Any]]:
    """Recency-weighted Beta mastery per topic, plus a trend against earlier tests.

    A trend is reported only when it is (a) sizeable, (b) unlikely by chance (one-sided Fisher exact test,
    P ≤ 0.05 for slipping, ≤ 0.10 for improving) and (c) not just the whole class moving the same way
    (this test's questions on the topic may simply be harder or easier).
    """
    current: dict[uuid.UUID, list[float]] = defaultdict(list)
    for v in views:
        if v.trustworthy:
            current[v.meta.topic_id].append(v.credit)  # partial marks count in proportion
    past: dict[uuid.UUID, list[tuple[int, int]]] = defaultdict(list)
    for h in history:
        past[h.topic_id].append((1 if h.correct else 0, h.age))
    out: dict[uuid.UUID, dict[str, Any]] = {}
    for topic in set(current) | set(past):
        s = f = 0.0
        for u in current.get(topic, []):
            s, f = s + u, f + (1 - u)
        for u, age in past.get(topic, []):
            w = RECENCY_DECAY**age
            s, f = s + w * u, f + w * (1 - u)
        mean, lower, upper = beta_mastery(s, f)
        n_eff = s + f
        prior = past.get(topic, [])
        prior_mean = statistics.fmean(u for u, _ in prior) if len(prior) >= 2 else None
        now = statistics.fmean(current[topic]) if len(current.get(topic, [])) >= 2 else None
        if n_eff < 1.5:
            label = "insufficient"
        elif mean >= 0.8 and lower >= 0.6:
            label = "secure"
        elif mean < 0.5:
            label = "not_yet"
        else:
            label = "developing"
        trend = None
        if prior_mean is not None and now is not None:
            k1, n1 = sum(u for u, _ in prior), len(prior)
            # Fisher's test needs counts: an answer counts as right at half marks or more.
            k2, n2 = sum(1 for c in current[topic] if c >= 0.5), len(current[topic])
            shift = (class_change or {}).get(topic, 0.0)  # class now − class before on this topic
            relative = (now - prior_mean) - shift
            if now - prior_mean >= 0.2 and relative >= 0.2 and fisher_greater(k2, n2, k1, n1) <= 0.10:
                trend = "improving"
            elif prior_mean - now >= 0.3 and -relative >= 0.3 and fisher_greater(k1, n1, k2, n2) <= 0.05:
                trend = "slipping"
            else:
                trend = "steady"
        out[topic] = {
            "topic_id": str(topic),
            "topic": ctx.topic_titles.get(topic, "Topic"),
            "mean": round(mean, 3),
            "lower": round(lower, 3),
            "upper": round(upper, 3),
            "evidence": round(n_eff, 2),
            "label": label,
            "now": round(now, 3) if now is not None else None,
            "before": round(prior_mean, 3) if prior_mean is not None else None,
            "before_n": len(prior),
            "now_n": len(current.get(topic, [])),
            "trend": trend,
        }
    return out


def _difficulties(views: list[ItemView], theta: float | None) -> list[tuple[ItemView, float]]:
    """(view, item difficulty) for trusted answers; difficulty from the class fit as b = θ − logit(p)."""
    if theta is None:
        return []
    return [
        (v, theta - math.log(v.p / (1 - v.p)))
        for v in views
        if v.trustworthy and v.p is not None and 0 < v.p < 1
    ]


def _leave_out_pvalue(
    known: list[tuple[ItemView, float]], theta: float, topics: set[uuid.UUID]
) -> float | None:
    """P(this few right on `topics`) given the student's level estimated from all *other* topics."""
    inside = [(v, b) for v, b in known if v.meta.topic_id in topics]
    outside = [(1 if v.correct else 0, b) for v, b in known if v.meta.topic_id not in topics]
    if not inside or len(outside) < 6:
        return None
    own = estimate_theta(outside, prior_mean=theta)
    return poisson_binomial_cdf(sum(1 for v, _ in inside if v.correct), [sigmoid(own - b) for _, b in inside])


def topic_gaps(
    views: list[ItemView], class_p: dict[uuid.UUID, float | None], theta: float | None
) -> list[dict[str, Any]]:
    """Specific topic gaps: under 50%, well below the class on the same questions, at least three
    questions, and unlikely by chance given the student's level on every other topic (P ≤ 0.05, with a
    Bonferroni correction across the topics tested for this student)."""
    known = _difficulties(views, theta)
    per_topic: dict[uuid.UUID, int] = defaultdict(int)
    for v in views:
        if v.trustworthy:
            per_topic[v.meta.topic_id] += 1
    alpha = TOPIC_GAP_ALPHA / max(1, sum(1 for n in per_topic.values() if n >= 3))
    out = []
    for topic in _specifically_weak_topics(views, class_p):
        vs = [v for v in views if v.trustworthy and v.meta.topic_id == topic]
        if len(vs) < 3:
            continue
        p_value = _leave_out_pvalue(known, theta, {topic}) if theta is not None else None
        if p_value is not None and p_value > alpha:
            continue
        cps = [class_p[v.meta.item_id] or 0 for v in vs if class_p.get(v.meta.item_id) is not None]
        out.append(
            {
                "topic": vs[0].meta.topic_title,
                "correct": sum(bool(v.correct) for v in vs),
                "total": len(vs),
                "class_accuracy": round(statistics.fmean(cps), 3) if cps else None,
                "marks_lost": round(sum(v.marks_lost for v in vs), 2),
                "items": [v.display_no for v in vs if not v.correct],
                "p_value": round(p_value, 4) if p_value is not None else None,
            }
        )
    return sorted(out, key=lambda g: -g["marks_lost"])


def root_cause_section(
    views: list[ItemView],
    mastery: dict[uuid.UUID, dict[str, Any]],
    ctx: CourseContext,
    class_p: dict[uuid.UUID, float | None],
    *,
    stamina: dict[str, Any] | None = None,
    theta: float | None = None,
) -> list[dict[str, Any]]:
    """Weak topic + weak prerequisite → the prerequisite is the root cause.

    "Weak" means all three: under 50% correct on the topic; well below the class on the same questions
    (mean gap to the class p-value ≤ −0.3), so a hard topic everyone finds hard isn't a gap; and below the
    student's *own* level (mean Rasch residual ≤ −0.15), so a generally struggling student isn't told they
    have one specific gap. If performance fell in the second half, a topic also needs weak early answers.

    "Own level" is estimated from the topics that are *not* candidate gaps. Otherwise a gap that covers
    most of the paper drags the overall ability estimate down and hides itself.
    """
    fading = bool(stamina and stamina.get("decline") and not stamina.get("ambiguous"))
    half = len(views) / 2
    acc: dict[uuid.UUID, list[int]] = defaultdict(list)
    early: dict[uuid.UUID, list[int]] = defaultdict(list)
    vs_class: dict[uuid.UUID, list[float]] = defaultdict(list)
    vs_self: dict[uuid.UUID, list[float]] = defaultdict(list)
    expect: dict[uuid.UUID, list[float]] = defaultdict(list)
    for v in views:
        if not v.trustworthy:
            continue
        u = 1 if v.correct else 0
        acc[v.meta.topic_id].append(u)
        if v.display_no <= half:
            early[v.meta.topic_id].append(u)
        cp = class_p.get(v.meta.item_id)
        if cp is not None:
            vs_class[v.meta.topic_id].append(u - cp)
        if v.p is not None:
            vs_self[v.meta.topic_id].append(u - v.p)
            expect[v.meta.topic_id].append(v.p)
    candidates = _specifically_weak_topics(views, class_p)
    known = _difficulties(views, theta)
    if theta is not None and candidates:
        rest = [(1 if v.correct else 0, b) for v, b in known if v.meta.topic_id not in candidates]
        if len(rest) >= 6:
            own = estimate_theta(rest, prior_mean=theta)
            vs_self, expect = defaultdict(list), defaultdict(list)
            for v, b in known:
                p_own = sigmoid(own - b)
                vs_self[v.meta.topic_id].append((1 if v.correct else 0) - p_own)
                expect[v.meta.topic_id].append(p_own)

    def low(topic: uuid.UUID, *, seed: bool) -> bool:
        """Below the class *and* below the student's own level. Seeds (the topic where marks were lost)
        need a clear gap; prerequisites being traced may be shakier (2 of 4 is ambiguous on its own)."""
        scores = acc.get(topic, [])
        if len(scores) < 2:
            m = mastery.get(topic)  # a prerequisite not on this paper: use earlier tests
            return bool(not seed and not scores and m and m["label"] == "not_yet")
        mean = statistics.fmean(scores)
        if mean >= 0.5 if seed else mean > 0.5:
            return False
        if vs_class.get(topic) and statistics.fmean(vs_class[topic]) > (-0.3 if seed else -0.2):
            return False
        if vs_self.get(topic) and statistics.fmean(vs_self[topic]) > -0.15:
            return False
        if expect.get(topic) and poisson_binomial_cdf(sum(scores), expect[topic]) > PREREQ_ALPHA:
            return False  # this few right is quite plausible for this student by chance
        return not (fading and (not early.get(topic) or statistics.fmean(early[topic]) > 0.5))

    def strong(topic: uuid.UUID) -> bool:
        scores = acc.get(topic, [])
        return len(scores) >= 2 and statistics.fmean(scores) >= 0.6

    def ancestors(topic: uuid.UUID) -> set[uuid.UUID]:
        out_: set[uuid.UUID] = set()
        frontier = list(ctx.prerequisites.get(topic, frozenset()))
        while frontier:
            t_ = frontier.pop()
            if t_ not in out_:
                out_.add(t_)
                frontier.extend(ctx.prerequisites.get(t_, frozenset()))
        return out_

    def chain_holds(chain: set[uuid.UUID]) -> bool:
        """The chain's answers, pooled, must be unlikely by chance (Poisson-binomial ≤ GAP_ALPHA) given
        the student's level estimated from everything *outside* the chain (leave-chain-out)."""
        p_value = _leave_out_pvalue(known, theta, chain) if theta is not None else None
        if p_value is None:  # too little outside the chain: fall back to the overall level
            ps = [p_ for t_ in chain for p_ in expect.get(t_, [])]
            k = sum(sum(acc.get(t_, [])) for t_ in chain)
            p_value = poisson_binomial_cdf(k, ps) if ps else 0.0
        return p_value <= GAP_ALPHA

    # Trace each weak topic up the prerequisite graph, passing through topics that aren't clearly mastered
    # (a prerequisite the whole class finds hard is ambiguous, not proof of mastery), to the deepest weak
    # ancestor. That ancestor is the root cause, provided the evidence along the chain, pooled, is
    # significant: one chain-level test instead of demanding significance from every small topic.
    roots: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for topic in acc:
        if not low(topic, seed=True):
            continue
        weak_ancestors: list[uuid.UUID] = []
        frontier, seen = list(ctx.prerequisites.get(topic, frozenset())), {topic}
        while frontier:
            pre = frontier.pop(0)
            if pre in seen or strong(pre):
                continue
            seen.add(pre)
            if low(pre, seed=False):
                weak_ancestors.append(pre)
            frontier.extend(ctx.prerequisites.get(pre, frozenset()))
        deepest = [a for a in weak_ancestors if not any(b in ancestors(a) for b in weak_ancestors)]
        for root in deepest:
            between = {a for a in weak_ancestors if root in ancestors(a)}
            if chain_holds({topic, root, *between}):
                roots[root].append(topic)
    out = []
    for root, deps in roots.items():
        scores = acc.get(root, [])
        out.append(
            {
                "root_topic_id": str(root),
                "root": ctx.topic_titles.get(root, "Topic"),
                "dependents": sorted(ctx.topic_titles.get(d, "Topic") for d in deps),
                "dependent_ids": sorted(str(d) for d in deps),
                "root_accuracy": round(statistics.fmean(scores), 3)
                if scores
                else mastery.get(root, {}).get("mean"),
            }
        )
    return out


def attribute_impact(
    views: list[ItemView],
    misconception_tags: set[str],
    gap_topics: set[uuid.UUID],
    capture: bool,
    slip_items: set[int],
    *,
    written_tags: frozenset[str] = frozenset(),
) -> dict[str, Any]:
    buckets: dict[str, dict[str, Any]] = {c: {"marks": 0.0, "items": []} for c in IMPACT_ORDER}
    for v in views:
        if v.marks_lost <= 0:
            continue
        if capture and v.viewed is False:
            cause = "not_reached"
        elif not v.answered:
            cause = "left_blank"
        elif v.rapid:
            cause = "rapid_guess"
        elif v.r and v.r.initial_is_correct is True:
            cause = "changed_right_answer"
        elif v.display_no in slip_items:
            cause = "slip"
        elif v.chosen_tag in misconception_tags:
            cause = "misconception"
        elif written_tags & set(v.error_tags):
            cause = "recurring_error"
        elif v.meta.topic_id in gap_topics:
            cause = "prerequisite_gap"
        elif v.written and v.correct:
            cause = "partly_right"
        else:
            cause = "not_yet_learned"
        v.cause = cause
        buckets[cause]["marks"] += v.marks_lost
        buckets[cause]["items"].append(v.display_no)
    total = sum(b["marks"] for b in buckets.values())
    recoverable = sum(b["marks"] for c, b in buckets.items() if c in RECOVERABLE)
    return {
        "total_lost": round(total, 2),
        "recoverable": round(recoverable, 2),
        "causes": [
            {"cause": c, "marks": round(buckets[c]["marks"], 2), "items": buckets[c]["items"]}
            for c in IMPACT_ORDER
            if buckets[c]["marks"] > 0
        ],
    }


# --- findings ---------------------------------------------------------------------------------


def _impact(impact: dict[str, Any], cause: str) -> float:
    return next((c["marks"] for c in impact["causes"] if c["cause"] == cause), 0.0)


def chain_root_causes(root_causes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merge links like A→B and B→C into one chain A → B → C, starting from the deepest root."""
    by_root = {rc["root"]: rc for rc in root_causes}
    dependents = {d for rc in root_causes for d in rc["dependents"]}
    chains = []
    for rc in root_causes:
        if rc["root"] in dependents:
            continue  # part of a longer chain
        path, frontier = [rc["root"]], list(rc["dependents"])
        while frontier:
            topic = frontier.pop(0)
            if topic in path:
                continue
            path.append(topic)
            frontier.extend(by_root.get(topic, {}).get("dependents", []))
        chains.append(
            {"root": rc["root"], "dependents": path[1:], "chain": path, "root_accuracy": rc["root_accuracy"]}
        )
    return chains


def build_findings(
    s: dict[str, Any], views: list[ItemView], max_marks: float, labels: Mapping[int, str] | None = None
) -> list[Finding]:
    effort, fit, cal, chg, pace = s["effort"], s["fit"], s["calibration"], s["changes"], s["pacing"]
    impact, mast = s["marks_impact"], s["mastery"]
    out: list[Finding] = []

    def sev(marks: float) -> str:
        share = marks / max_marks if max_marks else 0
        return "high" if share >= 0.1 else "medium" if share >= 0.04 else "low"

    if effort["low_effort"]:
        out.append(
            Finding(
                "LOW_EFFORT",
                "high",
                "high",
                _impact(impact, "rapid_guess"),
                {"rapid": effort["rapid"], "answered": effort["answered"], "rte": effort["rte"]},
                items=effort["rapid_items"],
            )
        )
        return out  # no further diagnosis on untrustworthy evidence
    if effort["selective_give_up"]:
        out.append(
            Finding(
                "SELECTIVE_GIVE_UP",
                "medium",
                "medium",
                _impact(impact, "rapid_guess"),
                {"rapid_hard": effort["rapid_hard"], "rapid_total": effort["rapid"]},
                items=effort["rapid_hard_items"],
            )
        )
    if pace.get("time_trouble"):
        m = _impact(impact, "not_reached") + sum(
            v.marks_lost for v in views if v.display_no in pace["rushed_items"]
        )
        out.append(
            Finding(
                "TIME_TROUBLE",
                sev(m),
                "high",
                round(m, 2),
                {
                    "unreached": len(pace["unreached_items"]),
                    "rushed": len(pace["rushed_items"]),
                    "time_used": pace["time_used"],
                    "early_overinvest": pace["early_overinvest"],
                },
                items=pace["unreached_items"] + pace["rushed_items"],
            )
        )
    for m in s["misconceptions"]:
        out.append(
            Finding(
                "MISCONCEPTION",
                m["severity"],
                "high" if m["hits"] >= 3 else "medium",
                m["marks_lost"],
                {
                    "tag": m["tag"],
                    "hits": m["hits"],
                    "exposures": m["exposures"],
                    "high_confidence": m["high_confidence"],
                },
                topic=", ".join(m["topics"]),
                items=m["items"],
            )
        )
    for w in s.get("written_errors", []):
        out.append(
            Finding(
                "RECURRING_ERROR",
                w["severity"],
                "high" if w["hits"] >= 3 else "medium",
                w["marks_lost"],
                {"tag": w["tag"], "hits": w["hits"], "exposures": w["exposures"]},
                topic=", ".join(w["topics"]),
                items=w["items"],
            )
        )
    neg = s.get("negative_marking")
    if (
        neg
        and neg["marks_lost"] >= 2
        and neg["unsure_guesses"] >= 2
        and neg["unsure_guesses"] * 2 >= neg["penalised"]
    ):
        out.append(
            Finding(
                "GUESSING_COST",
                sev(neg["unsure_marks_lost"]),
                "high",
                neg["unsure_marks_lost"],
                {
                    "marks_lost": neg["marks_lost"],
                    "unsure_guesses": neg["unsure_guesses"],
                    "unsure_marks_lost": neg["unsure_marks_lost"],
                },
                items=neg["items"],
            )
        )
    for chain in chain_root_causes(s["root_causes"]):
        out.append(
            Finding(
                "ROOT_CAUSE",
                "high",
                "medium",
                _impact(impact, "prerequisite_gap"),
                chain,
                topic=chain["root"],
            )
        )
    covered = {t for rc in s["root_causes"] for t in [rc["root"], *rc["dependents"]]} | {
        t for m in s["misconceptions"] for t in m["topics"]
    }
    gaps = [g for g in s.get("topic_gaps", []) if g["topic"] not in covered]
    if gaps:
        top = gaps[:3]
        lost = round(sum(g["marks_lost"] for g in top), 2)
        out.append(
            Finding(
                "TOPIC_GAP",
                sev(lost),
                "high" if any(g["total"] >= 4 for g in top) else "medium",
                lost,
                {
                    "topics": [g["topic"] for g in top],
                    "scores": [f"{g['correct']}/{g['total']}" for g in top],
                    "class": [g["class_accuracy"] for g in top],
                },
                topic=top[0]["topic"],
                items=sorted(n for g in top for n in g["items"]),
            )
        )
    if fit.get("estimated") and len(fit["slip_items"]) >= 2:
        m = _impact(impact, "slip")
        out.append(
            Finding("SLIPS", sev(m), "medium", m, {"count": len(fit["slip_items"])}, items=fit["slip_items"])
        )
    if chg["right_to_wrong"] >= 2 and chg["right_to_wrong"] > chg["wrong_to_right"]:
        out.append(
            Finding(
                "SECOND_GUESSING",
                sev(-min(chg["net_marks"], 0)),
                "high",
                _impact(impact, "changed_right_answer"),
                {
                    "right_to_wrong": chg["right_to_wrong"],
                    "wrong_to_right": chg["wrong_to_right"],
                    "net_marks": chg["net_marks"],
                },
                items=chg["changed_right_items"],
            )
        )
    elif chg["wrong_to_right"] >= 2 and chg["net_marks"] > 0:
        out.append(
            Finding(
                "REVIEW_HELPS",
                "low",
                "high",
                0.0,
                {"wrong_to_right": chg["wrong_to_right"], "net_marks": chg["net_marks"]},
                items=chg["fixed_items"],
                positive=True,
            )
        )
    if cal:
        if cal["label"] == "overconfident":
            out.append(
                Finding(
                    "OVERCONFIDENT",
                    "medium",
                    "medium",
                    0.0,
                    {"bias": cal["bias"], "accuracy_when_sure": cal["accuracy_when_sure"]},
                )
            )
        elif cal["label"] == "underconfident":
            out.append(
                Finding(
                    "UNDERCONFIDENT",
                    "low",
                    "medium",
                    0.0,
                    {"bias": cal["bias"], "accuracy_when_unsure": cal["accuracy_when_unsure"]},
                )
            )
        elif cal["label"] == "uninformative":
            out.append(
                Finding("CONFIDENCE_UNINFORMATIVE", "low", "low", 0.0, {"resolution": cal["resolution"]})
            )
    stamina = s["stamina"]
    if stamina and stamina.get("decline"):
        lost_late = sum(
            v.marks_lost
            for v in views
            if v.display_no > len(views) / 2 and v.cause in ("not_yet_learned", "slip")
        )
        ambiguous = bool(stamina.get("ambiguous"))
        out.append(
            Finding(
                "STAMINA_DROP",
                "low" if ambiguous else "medium",
                "low" if ambiguous else "medium",
                round(lost_late, 2),
                {
                    "first_half": stamina["first_half"],
                    "second_half": stamina["second_half"],
                    "drop": stamina["drop"],
                    **({"could_also_be": stamina["competing_topics"]} if ambiguous else {}),
                },
                # An uncertain reading is for faculty to weigh, not something to tell the student.
                audience=("faculty",) if ambiguous else ("student", "faculty"),
            )
        )
    demand = {d["key"]: d for d in s["demand"]}
    concept, application = demand.get("concept"), demand.get("application")
    if concept and application and concept["accuracy"] is not None and application["accuracy"] is not None:
        # Only an *unexplained* application gap: if most application misses already have a cause (a trap,
        # a prerequisite gap, slips), that cause is the finding, not "can't apply".
        app_misses = [
            v for v in views if v.trustworthy and not v.correct and v.meta.cognitive_demand == "application"
        ]
        explained_misses = sum(
            1
            for v in app_misses
            if v.cause in {"misconception", "prerequisite_gap", "slip", "changed_right_answer"}
        )
        unexplained = not app_misses or explained_misses / len(app_misses) < 0.5
        if (
            unexplained
            and concept["accuracy"] >= 0.8
            and application["accuracy"] <= 0.6
            and application["gradable"] >= 3
        ):
            out.append(
                Finding(
                    "APPLICATION_GAP",
                    "medium",
                    "medium",
                    0.0,
                    {"concept": concept["accuracy"], "application": application["accuracy"]},
                )
            )
        trusted_ratio = s["speed"]["application_ratio"]
        concept_ratio = s["speed"].get("concept_ratio")
        explains_pattern = s.get("pattern") == "correct_but_slow"  # the headline pattern needs a reason
        slow_bar, acc_bar = (1.25, 0.6) if explains_pattern else (1.5, 0.7)
        # Specific to application: clearly slower there than on concept questions (someone slow at
        # everything is a different conversation, and the headline pattern already covers it).
        specific = concept_ratio is None or (trusted_ratio or 0) >= 1.2 * concept_ratio
        if (
            application["accuracy"] >= acc_bar
            and trusted_ratio is not None
            and trusted_ratio >= slow_bar
            and specific
        ):
            out.append(
                Finding(
                    "SLOW_APPLICATION",
                    "medium",
                    "high",
                    0.0,
                    {"ratio": trusted_ratio, "concept_ratio": concept_ratio},
                )
            )
    if fit.get("estimated") and len(fit["lucky_items"]) >= 2:
        out.append(
            Finding(
                "FRAGILE", "low", "medium", 0.0, {"count": len(fit["lucky_items"])}, items=fit["lucky_items"]
            )
        )
    explained = {"rapid_guess", "changed_right_answer", "slip", "misconception", "not_reached", "left_blank"}
    slipping = []
    for m in mast:
        if (
            m["trend"] != "slipping"
            or (m["before"] or 0) < 0.8
            or (m["now"] if m["now"] is not None else 1) > 0.5
        ):
            continue
        topic_items = [v for v in views if v.meta.topic_title == m["topic"] and v.marks_lost > 0]
        if topic_items and sum(v.cause in explained for v in topic_items) / len(topic_items) >= 0.5:
            continue  # the drop is already explained by another finding
        slipping.append(m)
    if slipping:
        top = slipping[:3]
        out.append(
            Finding(
                "SLIPPING_TOPIC",
                "medium",
                "medium",
                0.0,
                {
                    "topic": ", ".join(m["topic"] for m in top),
                    "before": top[0]["before"],
                    "now": top[0]["now"],
                },
                topic=top[0]["topic"],
            )
        )
    if fit.get("unusual_pattern"):
        out.append(
            Finding("UNUSUAL_PATTERN", "medium", "medium", 0.0, {"lz": fit["lz"]}, audience=("faculty",))
        )
    secure = [
        m["topic"]
        for m in mast
        if m["now"] is not None
        and (m["label"] == "secure" or (m["now"] >= 0.8 and m["mean"] >= 0.7 and m["evidence"] >= 2))
    ]
    if secure:
        out.append(Finding("STRENGTH", "low", "high", 0.0, {"topics": secure[:4]}, positive=True))

    rank = {"high": 0, "medium": 1, "low": 2}
    out.sort(key=lambda f: (f.positive, -f.impact_marks, rank[f.severity]))
    for i, f in enumerate(out, start=1):
        f.id = f"F{i}"
        render(f, labels)
    return out


# --- orchestration ----------------------------------------------------------------------------


def analyse_student(
    attempt: AttemptObs,
    items: dict[uuid.UUID, ItemMeta],
    fit: RaschFit | None,
    *,
    class_p: dict[uuid.UUID, float | None],
    class_theta_median: float | None,
    history: list[HistoryObs],
    ctx: CourseContext,
    t: Thresholds,
    v1: dict[str, Any],
    class_change: dict[uuid.UUID, float] | None = None,
) -> StudentV2:
    views = build_views(attempt, items)
    effort = effort_section(views, class_p, attempt.capture_enabled)
    fit_s = fit_section(views, fit, attempt.student_id, class_p)
    if fit_s.get("estimated") and class_theta_median is not None:
        diff = fit_s["theta"] - class_theta_median
        fit_s["band"] = (
            "well above the class"
            if diff >= 0.75
            else "below the class"
            if diff <= -0.75
            else "around the class"
        )

    trusted = [v for v in views if v.trustworthy]
    accuracy = sum(bool(v.correct) for v in trusted) / len(trusted) if trusted else None
    timed = [v for v in trusted if v.r and v.r.time_spent_ms > 0]
    ratio = (
        (sum(v.r.time_spent_ms for v in timed if v.r) / sum(v.expected_ms for v in timed)) if timed else None
    )

    def pace(demand: str) -> float | None:
        vs = [v for v in timed if v.meta.cognitive_demand == demand]
        expected = sum(v.expected_ms for v in vs)
        return sum(v.r.time_spent_ms for v in vs if v.r) / expected if len(vs) >= 3 and expected else None

    app_ratio, concept_ratio = pace("application"), pace("concept")
    if effort["low_effort"]:
        pattern = LearningPattern.LOW_EFFORT
    else:
        pattern = classify(accuracy, ratio if attempt.capture_enabled else None, len(trusted), t)

    misconceptions = misconception_section(views)
    mastery = mastery_section(views, history, ctx, class_change)
    stamina = stamina_section(views, class_p)
    root_causes = (
        root_cause_section(
            views,
            mastery,
            ctx,
            class_p,
            stamina=stamina,
            theta=fit.theta.get(attempt.student_id) if fit else None,
        )
        if not effort["low_effort"]
        else []
    )
    # A systematic misconception explains its topic's misses: it is reported once, as the misconception,
    # not again as a prerequisite root (or as a dependent blamed on a shaky prerequisite).
    trap_topics = {t for m in misconceptions for t in m["topics"]}
    kept = []
    for rc in root_causes:
        ids = [d for d in rc["dependent_ids"] if ctx.topic_titles.get(uuid.UUID(d)) not in trap_topics]
        if rc["root"] in trap_topics or not ids:
            continue
        titles = sorted(ctx.topic_titles.get(uuid.UUID(d), "Topic") for d in ids)
        kept.append({**rc, "dependent_ids": ids, "dependents": titles})
    root_causes = kept
    gap_topics = {uuid.UUID(d) for rc in root_causes for d in rc["dependent_ids"]} | {
        uuid.UUID(rc["root_topic_id"]) for rc in root_causes
    }
    written_errors = written_errors_section(views) if not effort["low_effort"] else []
    impact = attribute_impact(
        views,
        {m["tag"] for m in misconceptions},
        gap_topics,
        attempt.capture_enabled,
        set(fit_s.get("slip_items", [])),
        written_tags=frozenset(w["tag"] for w in written_errors),
    )
    sections: dict[str, Any] = {
        **v1,
        "engine": "engine-v2",
        "pattern": pattern.value,
        "effort": effort,
        "fit": fit_s,
        "speed": {
            "time_ratio": round(ratio, 3) if ratio is not None else None,
            "application_ratio": round(app_ratio, 3) if app_ratio is not None else None,
            "concept_ratio": round(concept_ratio, 3) if concept_ratio is not None else None,
        },
        "calibration": calibration_section(views),
        "changes": changes_section(views),
        "pacing": pacing_section(views, attempt),
        "stamina": stamina,
        "misconceptions": misconceptions,
        "written_errors": written_errors,
        "negative_marking": negative_marking_section(views),
        "bloom": bloom_section(views),
        "mastery": sorted(mastery.values(), key=lambda m: m["topic"]),
        "root_causes": root_causes,
        "topic_gaps": topic_gaps(views, class_p, fit.theta.get(attempt.student_id) if fit else None)
        if not effort["low_effort"]
        else [],
        "marks_impact": impact,
    }
    for entry in sections["item_path"]:
        view = next((v for v in views if v.display_no == entry["number"]), None)
        if view:
            entry.update(
                {
                    "rapid": view.rapid,
                    "p": round(view.p, 3) if view.p is not None else None,
                    "cause": view.cause,
                    "chosen_trap": view.chosen_tag,
                }
            )
    # Internal choice: alternatives read "5(a)", "5(b)" in this student's order (stored only when needed).
    labels = number_labels([items[iid].choice_group for iid in attempt.item_order if iid in items])
    if labels:
        sections["question_labels"] = {str(k): v for k, v in labels.items()}
    findings = build_findings(sections, views, sum(v.meta.marks for v in views), labels)
    return StudentV2(
        attempt_id=attempt.attempt_id,
        student_id=attempt.student_id,
        pattern=pattern,
        accuracy=round(accuracy, 4) if accuracy is not None else None,
        time_ratio=round(ratio, 3) if (ratio is not None and attempt.capture_enabled) else None,
        sections=sections,
        findings=findings,
    )
