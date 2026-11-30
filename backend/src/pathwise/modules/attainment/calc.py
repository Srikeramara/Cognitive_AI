"""Course-level attainment arithmetic (pure: no database, no clock).

What an NBA / NAAC evaluator asks of a course, in the usual order:

1. Direct attainment of each course outcome (CO), from the marks students actually scored:
   a student *attains* a CO at ``target_score_pct`` of the marks set on it, and the class reaches level
   1, 2 or 3 by the share of students attaining (``level_cutoffs_pct``).
   Internal tests are pooled per student across the semester; the end-semester exam is its own part.
2. Indirect attainment, from the course-exit survey ("After this course I can ..."), by the same rule:
   the share answering Agree or Strongly agree.
3. Final attainment = direct x ``direct_weight_pct`` + indirect x the rest, compared with a target level.
4. Programme outcomes (POs): each CO feeds the POs it is mapped to, weighted by the mapping strength.

Every institute sets these numbers a little differently, and regulators change the report formats, so
the rules are data (set by the institute admin), never constants in the formulas.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Self

SURVEY_SCALE = (1, 5)  # Strongly disagree ... Strongly agree
SURVEY_AGREE_FROM = 4  # Agree or Strongly agree counts as "can do this"


@dataclass(frozen=True)
class Rules:
    target_score_pct: int = 60
    level_cutoffs_pct: tuple[int, int, int] = (50, 60, 70)
    internal_weight_pct: int = 40  # of direct attainment; the end-semester exam carries the rest
    direct_weight_pct: int = 80  # of final attainment; the course-exit survey carries the rest
    target_level: float = 2.0

    @classmethod
    def from_dict(cls, raw: Mapping[str, Any] | None) -> Self:
        """Stored rules over the defaults; anything missing or malformed falls back to the default."""
        d, raw = cls(), raw or {}
        cutoffs = raw.get("level_cutoffs_pct")
        if (
            not isinstance(cutoffs, list | tuple)
            or len(cutoffs) != 3
            or not all(isinstance(c, int | float) for c in cutoffs)
        ):
            cutoffs = d.level_cutoffs_pct
        return cls(
            target_score_pct=int(raw.get("target_score_pct", d.target_score_pct)),
            level_cutoffs_pct=(int(cutoffs[0]), int(cutoffs[1]), int(cutoffs[2])),
            internal_weight_pct=int(raw.get("internal_weight_pct", d.internal_weight_pct)),
            direct_weight_pct=int(raw.get("direct_weight_pct", d.direct_weight_pct)),
            target_level=float(raw.get("target_level", d.target_level)),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "target_score_pct": self.target_score_pct,
            "level_cutoffs_pct": list(self.level_cutoffs_pct),
            "internal_weight_pct": self.internal_weight_pct,
            "direct_weight_pct": self.direct_weight_pct,
            "target_level": self.target_level,
        }

    def describe(self) -> str:
        """The method in one sentence, printed on every sheet so the numbers can be checked by hand."""
        c1, c2, c3 = self.level_cutoffs_pct
        return (
            f"A student attains a CO at {self.target_score_pct}% of its marks. "
            f"Class level by share of students attaining: level 1 at {c1}%, level 2 at {c2}%, level 3 at {c3}%. "
            f"Direct = {self.internal_weight_pct}% internal tests + {100 - self.internal_weight_pct}% "
            f"end-semester exam. Final = {self.direct_weight_pct}% direct + {100 - self.direct_weight_pct}% "
            f"course-exit survey. Target level {self.target_level:g} of 3."
        )


@dataclass(frozen=True)
class PaperItem:
    """One question on a paper, as far as attainment cares."""

    item_id: uuid.UUID
    marks: float
    choice_group: str | None
    outcome: uuid.UUID | None  # the course outcome the question is tagged with


@dataclass(frozen=True)
class Part:
    """One source of evidence for a CO: how many were assessed and how many attained."""

    students: int
    attained_pct: float
    level: int


def co_marks(
    items: Sequence[PaperItem], awarded: Mapping[uuid.UUID, float | None]
) -> dict[uuid.UUID, tuple[float, float]]:
    """One student's (marks obtained, marks set) per CO on one paper.

    Internal choice ("answer 5(a) OR 5(b)"): only the alternative that counts, the better one, is
    assessed for its CO. Unanswered and not-yet-marked answers count as 0; negative marks never push a
    CO below 0.
    """

    def got(item_id: uuid.UUID) -> float:
        return awarded.get(item_id) or 0.0

    best: dict[str, PaperItem] = {}
    for item in items:
        if item.choice_group:
            held = best.get(item.choice_group)
            if held is None or got(item.item_id) > got(held.item_id):
                best[item.choice_group] = item
    out: dict[uuid.UUID, tuple[float, float]] = {}
    for item in items:
        if item.outcome is None:
            continue
        if item.choice_group and best[item.choice_group].item_id != item.item_id:
            continue
        obtained, set_on = out.get(item.outcome, (0.0, 0.0))
        out[item.outcome] = (obtained + max(0.0, got(item.item_id)), set_on + item.marks)
    return out


def level_for(share_pct: float, rules: Rules) -> int:
    return sum(share_pct >= cut for cut in rules.level_cutoffs_pct)


def part(fractions: Iterable[float], rules: Rules) -> Part | None:
    """Fractions are each assessed student's share of the marks (0..1). None when nobody was assessed."""
    values = list(fractions)
    if not values:
        return None
    share = 100 * sum(100 * f >= rules.target_score_pct - 1e-9 for f in values) / len(values)
    return Part(students=len(values), attained_pct=round(share, 1), level=level_for(share, rules))


def survey_part(ratings: Iterable[int], rules: Rules) -> Part | None:
    values = list(ratings)
    if not values:
        return None
    share = 100 * sum(r >= SURVEY_AGREE_FROM for r in values) / len(values)
    return Part(students=len(values), attained_pct=round(share, 1), level=level_for(share, rules))


def weighted(parts: Sequence[tuple[float | None, float]]) -> float | None:
    """Weighted mean of the parts that exist. A missing part (end-semester marks not entered yet, no
    survey) drops out and the others carry its weight, so a mid-semester figure is still meaningful."""
    present = [(value, weight) for value, weight in parts if value is not None and weight > 0]
    total = sum(weight for _, weight in present)
    if not present or total <= 0:
        return None
    return round(sum(value * weight for value, weight in present) / total, 2)


def direct(internal: Part | None, end_semester: Part | None, rules: Rules) -> float | None:
    return weighted(
        [
            (internal.level if internal else None, rules.internal_weight_pct),
            (end_semester.level if end_semester else None, 100 - rules.internal_weight_pct),
        ]
    )


def final(direct_level: float | None, survey: Part | None, rules: Rules) -> float | None:
    if direct_level is None:
        return None  # a survey alone never establishes attainment
    return weighted(
        [
            (direct_level, rules.direct_weight_pct),
            (survey.level if survey else None, 100 - rules.direct_weight_pct),
        ]
    )


def po_attainment(
    co_final: Mapping[uuid.UUID, float | None], mappings: Iterable[tuple[uuid.UUID, uuid.UUID, int]]
) -> dict[uuid.UUID, float | None]:
    """PO attainment from one course: the strength-weighted mean of the COs mapped to each PO.

    ``mappings`` are (course outcome, programme outcome, strength 1-3). A PO whose mapped COs have no
    attainment yet is None, not 0.
    """
    by_po: dict[uuid.UUID, list[tuple[float | None, float]]] = {}
    for co, po, strength in mappings:
        by_po.setdefault(po, []).append((co_final.get(co), float(strength)))
    return {po: weighted(parts) for po, parts in by_po.items()}


def mean(values: Iterable[float | None]) -> float | None:
    present = [v for v in values if v is not None]
    return round(sum(present) / len(present), 2) if present else None
