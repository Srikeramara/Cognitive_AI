"""Question numbering with internal choice, as printed on Indian university papers."""

from __future__ import annotations

import random
import uuid

from pathwise.modules.assessments.numbering import item_labels, number_labels
from pathwise.modules.attempts.service import shuffle_keeping_choices


def test_either_or_alternatives_share_a_number_and_dont_use_one_up() -> None:
    # UT-4P: four objective questions, then "answer 5(a) OR 5(b)". It was shown as Q5 and Q6.
    paper = [("q1", None), ("q2", None), ("q3", None), ("q4", None), ("q5a", "5"), ("q5b", "5"), ("q6", None)]
    assert list(item_labels(paper).values()) == ["1", "2", "3", "4", "5(a)", "5(b)", "6"]


def test_groups_are_numbered_where_they_first_appear_and_singletons_are_plain() -> None:
    paper = [("a", "A"), ("b", "B"), ("c", "A"), ("d", "lonely"), ("e", "B"), ("f", "A")]
    assert item_labels(paper) == {"a": "1(a)", "b": "2(a)", "c": "1(b)", "d": "3", "e": "2(b)", "f": "1(c)"}


def test_only_positions_whose_label_differs_are_listed() -> None:
    assert number_labels([None, None, None]) == {}
    assert number_labels([None, "x", "x", None]) == {2: "2(a)", 3: "2(b)", 4: "3"}


def test_shuffling_keeps_an_either_or_pair_together_and_in_order() -> None:
    ids = [uuid.uuid4() for _ in range(7)]
    groups = {ids[4]: "5", ids[5]: "5"}  # 5(a) OR 5(b)
    for seed in range(200):
        order = shuffle_keeping_choices(ids, groups, random.Random(seed))  # noqa: S311 - a seeded shuffle, not security
        assert sorted(order) == sorted(ids)
        a = order.index(ids[4])
        assert order[a + 1] == ids[5]  # side by side, (a) before (b)
        labels = item_labels((i, groups.get(i)) for i in order)
        assert (labels[ids[4]], labels[ids[5]]) == (f"{labels[ids[4]][:-3]}(a)", f"{labels[ids[4]][:-3]}(b)")
