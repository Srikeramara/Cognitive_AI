import uuid

import pytest

from pathwise.modules.analytics import engine
from pathwise.modules.analytics.models import LearningPattern as P

T = engine.Thresholds()


@pytest.mark.parametrize(
    ("accuracy", "ratio", "expected"),
    [
        (0.9, 0.9, P.FLUENT),
        (0.9, 1.6, P.CORRECT_BUT_SLOW),
        (0.5, 0.6, P.FAST_BUT_ERROR_PRONE),
        (0.5, 1.6, P.SLOW_AND_INCORRECT),
        (0.9, None, P.INSUFFICIENT_DATA),
    ],
)
def test_classify_quadrants(accuracy: float, ratio: float | None, expected: P) -> None:
    assert engine.classify(accuracy, ratio, 10, T) == expected


def test_classify_needs_minimum_items() -> None:
    assert engine.classify(1.0, 1.0, 3, T) == P.INSUFFICIENT_DATA


def _paper(n: int, demand: str = "application") -> dict[uuid.UUID, engine.ItemMeta]:
    topic = uuid.uuid4()
    items = {}
    for i in range(n):
        iid = uuid.uuid4()
        items[iid] = engine.ItemMeta(
            item_id=iid,
            number=i + 1,
            topic_id=topic,
            topic_title="Limiting reagent",
            unit_sequence=3,
            course_outcome_code="CO3",
            difficulty="medium",
            cognitive_demand=demand,
            expected_time_seconds=100,
            marks=2,
        )
    return items


def _attempt(
    items: dict[uuid.UUID, engine.ItemMeta],
    *,
    correct: int,
    seconds_each: int,
    multiplier: float = 1.0,
    capture: bool = True,
) -> engine.AttemptObs:
    responses = {}
    for k, iid in enumerate(items):
        ok = k < correct
        responses[iid] = engine.ResponseObs(
            item_id=iid,
            answered=True,
            is_correct=ok,
            marks_awarded=2.0 if ok else 0.0,
            time_spent_ms=seconds_each * 1000,
            visit_count=1,
            change_count=0,
            confidence=None,
        )
    return engine.AttemptObs(
        attempt_id=uuid.uuid4(),
        student_id=uuid.uuid4(),
        time_multiplier=multiplier,
        capture_enabled=capture,
        marks_obtained=2.0 * correct,
        max_marks=2.0 * len(items),
        item_order=tuple(items),
        responses=responses,
    )


def test_pwd_compensatory_time_is_not_counted_as_slowness() -> None:
    items = _paper(10)
    # 130 s per item against 100 s expected: slow without accommodation …
    assert (
        engine.analyse_attempt(_attempt(items, correct=9, seconds_each=130), items, T).pattern
        == P.CORRECT_BUT_SLOW
    )
    # … but within expectation for a student with UGC compensatory time (20 min/hour ≈ 1.333×).
    adjusted = engine.analyse_attempt(
        _attempt(items, correct=9, seconds_each=130, multiplier=1.333), items, T
    )
    assert adjusted.pattern == P.FLUENT
    assert adjusted.time_ratio == pytest.approx(0.975, abs=0.01)


def test_without_consent_no_timing_indicators_are_produced() -> None:
    items = _paper(10)
    analysis = engine.analyse_attempt(_attempt(items, correct=9, seconds_each=300, capture=False), items, T)
    assert analysis.time_ratio is None
    assert analysis.pattern == P.INSUFFICIENT_DATA
    assert any("not consented" in e for e in analysis.evidence)


def test_focus_areas_and_co_breakdown() -> None:
    items = _paper(10)
    analysis = engine.analyse_attempt(_attempt(items, correct=4, seconds_each=90), items, T)
    assert analysis.focus_areas == ["Limiting reagent"]
    assert analysis.outcomes == [{"code": "CO3", "obtained": 8.0, "max": 20, "fraction": 0.4}]


def test_item_statistics_discrimination_and_ambiguity_flag() -> None:
    iid = uuid.uuid4()
    key, near, other = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    meta = engine.ItemMeta(
        item_id=iid,
        number=1,
        topic_id=uuid.uuid4(),
        topic_title="Limiting reagent",
        unit_sequence=3,
        course_outcome_code="CO3",
        difficulty="hard",
        cognitive_demand="application",
        expected_time_seconds=180,
        marks=2,
        option_labels={key: "B", near: "C", other: "A"},
        correct_option_ids=frozenset({key}),
    )
    attempts = []
    for k in range(20):
        strong = k < 10
        pick = (key if k % 2 == 0 else near) if strong else other
        r = engine.ResponseObs(
            item_id=iid,
            answered=True,
            is_correct=pick == key,
            marks_awarded=None,
            time_spent_ms=180_000,
            visit_count=1,
            change_count=0,
            confidence=None,
            selected_option_ids=(pick,),
        )
        attempts.append(
            engine.AttemptObs(
                attempt_id=uuid.uuid4(),
                student_id=uuid.uuid4(),
                time_multiplier=1.0,
                capture_enabled=True,
                marks_obtained=45.0 if strong else 15.0,
                max_marks=50.0,
                item_order=(iid,),
                responses={iid: r},
            )
        )
    [stats] = engine.item_statistics({iid: meta}, attempts, T)
    assert stats.difficulty_index == 0.25
    assert stats.discrimination_index == 0.6  # upper 27 % = 5 strong students (3 picked the key), lower = 0
    assert "possibly_ambiguous" in stats.flags
    assert stats.option_distribution["correct_labels"] == ["B"]


def test_co_attainment_levels_follow_nba_cutoffs() -> None:
    rows = [[{"code": "CO3", "fraction": f}] for f in (0.9, 0.8, 0.7, 0.65, 0.3)]  # 4/5 ≥ 60 % → 80 %
    [co3] = engine.co_attainment(rows, T)
    assert co3["students_attained_pct"] == 80.0 and co3["attainment_level"] == 3
    [low] = engine.co_attainment([[{"code": "CO1", "fraction": f}] for f in (0.7, 0.2, 0.1)], T)
    assert low["attainment_level"] == 0
