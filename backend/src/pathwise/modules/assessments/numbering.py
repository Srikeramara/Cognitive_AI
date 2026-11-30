"""How questions are numbered on a paper, as students and faculty read it.

Alternatives of an internal choice ("answer 11(a) OR 11(b)") share one number with letters, and don't use
up a number of their own: Q1-Q4, 5(a), 5(b), 6. A group with a single question is just a numbered question.
Pure (no database): the analysis engine uses it too.
Numbering follows the order given, so it works for the paper's own order and for a student's shuffled
order alike (shuffling keeps a choice group together).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Hashable, Iterable, Sequence


def item_labels[K: Hashable](items: Iterable[tuple[K, str | None]]) -> dict[K, str]:
    """``(key, choice_group)`` in paper order → ``{key: "5(a)"}``."""
    ordered = list(items)
    sizes = Counter(group for _, group in ordered if group)
    labels: dict[K, str] = {}
    group_number: dict[str, int] = {}
    group_seen: Counter[str] = Counter()
    n = 0
    for key, group in ordered:
        if group and sizes[group] > 1:
            if group not in group_number:
                n += 1
                group_number[group] = n
            labels[key] = f"{group_number[group]}({chr(ord('a') + group_seen[group])})"
            group_seen[group] += 1
        else:
            n += 1
            labels[key] = str(n)
    return labels


def number_labels(groups: Sequence[str | None]) -> dict[int, str]:
    """Labels keyed by 1-based position, only where they differ from the plain number (none, usually)."""
    labels = item_labels(enumerate(groups, start=1))
    return {position: label for position, label in labels.items() if label != str(position)}
