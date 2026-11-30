"""Engine v2 orchestration: one call analyses a whole assessment."""

from __future__ import annotations

import statistics
import uuid
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from pathwise.modules.analytics.engine import core
from pathwise.modules.analytics.engine.classroom import TAG_PRIOR, class_report
from pathwise.modules.analytics.engine.stats import RaschFit, fit_rasch
from pathwise.modules.analytics.engine.student import (
    CourseContext,
    HistoryObs,
    StudentV2,
    analyse_student,
    rapid_threshold_ms,
)


@dataclass(slots=True)
class AssessmentAnalysis:
    students: dict[uuid.UUID, StudentV2]  # by attempt id
    item_stats: list[core.ItemStats]
    report: dict[str, Any]
    fit: RaschFit | None


def rapid_pairs(
    items: dict[uuid.UUID, core.ItemMeta], attempts: list[core.AttemptObs]
) -> set[tuple[uuid.UUID, uuid.UUID]]:
    out = set()
    for a in attempts:
        if not a.capture_enabled:
            continue
        for iid, r in a.responses.items():
            if (
                r.answered
                and iid in items
                and r.time_spent_ms < rapid_threshold_ms(items[iid], a.time_multiplier)
            ):
                out.add((a.attempt_id, iid))
    return out


def analyse_assessment(
    items: dict[uuid.UUID, core.ItemMeta],
    attempts: list[core.AttemptObs],
    history: dict[uuid.UUID, list[HistoryObs]],
    ctx: CourseContext,
    *,
    t: core.Thresholds,
    baselines: dict[uuid.UUID, float] | None = None,
) -> AssessmentAnalysis:
    v1_stats = core.item_statistics(items, attempts, t)
    stats_by_item = {s.item_id: s for s in v1_stats}
    class_p = {iid: st.difficulty_index for iid, st in stats_by_item.items()}
    rapid = rapid_pairs(items, attempts)

    # Rasch on trustworthy evidence only: answered, gradable, not a rapid guess.
    obs: dict[tuple[uuid.UUID, uuid.UUID], int] = {}
    for a in attempts:
        for iid, r in a.responses.items():
            if r.answered and r.is_correct is not None and (a.attempt_id, iid) not in rapid and iid in items:
                obs[(a.student_id, iid)] = 1 if r.is_correct else 0
    fit = (
        fit_rasch(obs, item_prior_mean={iid: TAG_PRIOR.get(m.difficulty, 0.0) for iid, m in items.items()})
        if obs
        else None
    )
    thetas = [fit.theta[a.student_id] for a in attempts if fit and a.student_id in fit.theta]
    theta_median = statistics.median(thetas) if thetas else None

    # How the class as a whole moved on each topic since earlier tests (harder questions this time drag
    # everyone down; that is not one student slipping).
    now_scores: dict[uuid.UUID, list[int]] = defaultdict(list)
    for a in attempts:
        for iid, r in a.responses.items():
            if r.answered and r.is_correct is not None and (a.attempt_id, iid) not in rapid and iid in items:
                now_scores[items[iid].topic_id].append(1 if r.is_correct else 0)
    before_scores: dict[uuid.UUID, list[int]] = defaultdict(list)
    for obs_list in history.values():
        for h in obs_list:
            before_scores[h.topic_id].append(1 if h.correct else 0)
    class_change = {
        topic: statistics.fmean(now_scores[topic]) - statistics.fmean(before_scores[topic])
        for topic in now_scores
        if len(now_scores[topic]) >= 10 and len(before_scores.get(topic, [])) >= 10
    }

    students: dict[uuid.UUID, StudentV2] = {}
    for a in attempts:
        v1 = core.analyse_attempt(
            a, items, t, baseline_time_ratio=(baselines or {}).get(a.student_id)
        ).details()
        students[a.attempt_id] = analyse_student(
            a,
            items,
            fit,
            class_p=class_p,
            class_theta_median=theta_median,
            history=history.get(a.student_id, []),
            ctx=ctx,
            t=t,
            v1=v1,
            class_change=class_change,
        )
    report = class_report(items, attempts, students, fit=fit, v1_stats=stats_by_item, rapid=rapid)
    return AssessmentAnalysis(students=students, item_stats=v1_stats, report=report, fit=fit)
