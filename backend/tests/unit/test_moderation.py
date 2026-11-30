"""Moderation thresholds and sample size.

Lesson: a 2-mark gap on a 10-mark question was not flagged because the rule said "more than 20%". Many
universities send a script for a third valuation at a 15% gap, so disagreement starts at 15% (at least 1 mark).
"""

from __future__ import annotations

from pathwise.modules.attempts.moderation import agrees, disagrees, sample_size


def test_a_gap_of_15_percent_or_more_is_a_disagreement() -> None:
    assert disagrees(8, 10, 10)  # 20%
    assert disagrees(8.5, 10, 10)  # 15%
    assert not disagrees(9, 10, 10)  # 10%: close enough
    assert agrees(9, 10, 10) and agrees(1.5, 2, 2)  # within 10%, or half a mark on small questions
    assert disagrees(1, 2, 2)  # at least one mark apart on a 2-mark question
    assert not agrees(8, 10, 10) and disagrees(10, 12, 13)


def test_sample_is_ten_percent_at_least_three_at_most_ten() -> None:
    assert [sample_size(n) for n in (2, 5, 30, 60, 250)] == [2, 3, 3, 6, 10]


def test_scripts_already_second_marked_stay_in_the_sample_as_marking_continues() -> None:
    import uuid  # noqa: PLC0415
    from types import SimpleNamespace  # noqa: PLC0415
    from typing import Any, cast  # noqa: PLC0415

    from pathwise.modules.attempts.moderation import _sample  # noqa: PLC0415

    aid = uuid.uuid4()
    early: list[Any] = [SimpleNamespace(id=uuid.uuid4()) for _ in range(20)]
    first = _sample(aid, cast(Any, early), set())
    done = {r.id for r in first}
    later = early + [SimpleNamespace(id=uuid.uuid4()) for _ in range(40)]  # 40 more marked afterwards
    again = _sample(aid, cast(Any, later), done)
    assert done <= {r.id for r in again} and len(again) == 6
