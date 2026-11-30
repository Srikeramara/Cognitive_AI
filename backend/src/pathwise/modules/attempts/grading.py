"""Pure grading rules (no I/O), unit-tested in isolation."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from itertools import pairwise

from pathwise.modules.question_bank.models import QuestionType

DEFAULT_RELATIVE_TOLERANCE = 0.01  # 1 % when the question does not specify an absolute tolerance


@dataclass(frozen=True, slots=True)
class GradeResult:
    is_correct: bool | None  # None = awaiting manual evaluation
    marks_awarded: float | None  # negative when negative marking applies
    answered: bool
    # Share of the item's marks earned: 1 = full, 0.5 = half (partial credit), < 0 = negative marking.
    score: float | None = None


@dataclass(frozen=True, slots=True)
class Trajectory:
    initial_is_correct: bool | None
    wrong_to_right: int
    right_to_wrong: int
    wrong_to_wrong: int


def classify_trajectory(states: list[bool | None]) -> Trajectory:
    """Classify answer changes from the correctness of each successive answer state.

    ``None`` states (cleared or ungradable) are skipped, so right → cleared → wrong counts as right → wrong.
    """
    graded = [s for s in states if s is not None]
    wr = rw = ww = 0
    for before, after in pairwise(graded):
        if not before and after:
            wr += 1
        elif before and not after:
            rw += 1
        elif not before and not after:
            ww += 1
    return Trajectory(graded[0] if graded else None, wr, rw, ww)


def has_answer(selected: list[uuid.UUID] | None, numeric_value: float | None, text_value: str | None) -> bool:
    return bool(selected) or numeric_value is not None or bool(text_value and text_value.strip())


def normalise_text(value: str) -> str:
    """For matching short answers: case, spacing, and surrounding punctuation don't matter."""
    return re.sub(r"\s+", " ", value).strip().strip(".,;:!?\"'").casefold()


def grade(  # noqa: PLR0911 - one return per question type reads clearest
    *,
    question_type: QuestionType,
    marks: float,
    correct_option_ids: set[uuid.UUID],
    selected_option_ids: list[uuid.UUID] | None,
    numeric_answer: float | None,
    numeric_tolerance: float | None,
    numeric_value: float | None,
    text_value: str | None,
    negative_marks: float = 0.0,
    partial_multi: bool = False,
    option_count: int | None = None,
    accepted_answers: tuple[str, ...] = (),
) -> GradeResult:
    """Grade one answer.

    * Objective questions (MCQ, true/false, assertion–reason, numeric): right earns ``marks``; a wrong
      *answered* question loses ``negative_marks`` (NEET/JEE style); a blank question scores 0.
    * Multi-correct with ``partial_multi`` (JEE Advanced style): every correct option chosen, and no wrong
      one, earns full marks; some correct options and no wrong one earn ``marks / option_count`` each;
      any wrong option is treated as a wrong answer.
    * Short answer: matched against ``accepted_answers`` when given; otherwise, or if it doesn't match,
      it waits for the faculty member (a different wording may still be right).
    * Long answer: always marked by faculty against the rubric.
    """
    answered = has_answer(selected_option_ids, numeric_value, text_value)
    if not answered:
        return GradeResult(is_correct=False, marks_awarded=0.0, answered=False, score=0.0)

    def right() -> GradeResult:
        return GradeResult(is_correct=True, marks_awarded=marks, answered=True, score=1.0)

    def wrong() -> GradeResult:
        penalty = -abs(negative_marks)
        return GradeResult(
            is_correct=False,
            marks_awarded=penalty,
            answered=True,
            score=penalty / marks if marks else 0.0,
        )

    match question_type:
        case QuestionType.MCQ_SINGLE | QuestionType.TRUE_FALSE | QuestionType.ASSERTION_REASON:
            return right() if set(selected_option_ids or []) == correct_option_ids else wrong()
        case QuestionType.MCQ_MULTI:
            chosen = set(selected_option_ids or [])
            if chosen == correct_option_ids:
                return right()
            if partial_multi and chosen and chosen <= correct_option_ids and option_count:
                earned = round(marks * len(chosen) / option_count, 2)
                return GradeResult(
                    is_correct=False, marks_awarded=earned, answered=True, score=earned / marks
                )
            return wrong()
        case QuestionType.NUMERIC:
            if numeric_value is None or numeric_answer is None:
                return wrong()
            tolerance = (
                numeric_tolerance
                if numeric_tolerance is not None
                else max(abs(numeric_answer) * DEFAULT_RELATIVE_TOLERANCE, 1e-9)
            )
            return right() if abs(numeric_value - numeric_answer) <= tolerance else wrong()
        case QuestionType.SHORT_ANSWER:
            given = normalise_text(text_value or "")
            if accepted_answers and given in {normalise_text(a) for a in accepted_answers}:
                return right()
            return GradeResult(is_correct=None, marks_awarded=None, answered=True)
        case QuestionType.LONG_ANSWER:
            return GradeResult(is_correct=None, marks_awarded=None, answered=True)
    return wrong()


@dataclass(frozen=True, slots=True)
class RubricMark:
    marks_awarded: float
    score: float
    is_correct: bool  # at least half the marks: what right/wrong views of the data use


def mark_with_rubric(
    rubric: list[dict[str, object]], selected: list[str], *, marks: float, adjustment: float = 0.0
) -> RubricMark:
    """Faculty marking: ticked criteria earn their points, ticked errors deduct theirs, scaled to the item.

    Rubric points are relative (say 10), so one question and rubric work whether a paper gives it
    2 marks or 13. ``adjustment`` is the faculty member's own correction in marks (+/-).
    """
    by_id = {str(r["id"]): r for r in rubric}
    unknown = [i for i in selected if i not in by_id]
    if unknown:
        raise ValueError(f"Unknown rubric item(s): {', '.join(unknown)}")
    total = sum(float(str(r["points"])) for r in rubric if r.get("kind") == "criterion") or 1.0
    earned = sum(float(str(by_id[i]["points"])) for i in selected if by_id[i].get("kind") == "criterion")
    deducted = sum(float(str(by_id[i]["points"])) for i in selected if by_id[i].get("kind") == "error")
    value = marks * (earned - deducted) / total + adjustment
    value = round(min(marks, max(0.0, value)), 2)
    return RubricMark(
        marks_awarded=value, score=value / marks if marks else 0.0, is_correct=value >= marks / 2
    )


def choice_totals(rows: list[tuple[float, float | None, str | None]]) -> tuple[float, float]:
    """(marks obtained, maximum marks) for a paper with internal choice.

    ``rows`` are (item marks, marks awarded or None if unanswered/unmarked, choice group or None). Each
    choice group ("answer 11(a) OR 11(b)") counts once: its largest maximum towards the total, and the
    best awarded alternative towards the marks (if a student answers both, the better one counts).
    """
    obtained = maximum = 0.0
    groups: dict[str, list[tuple[float, float | None]]] = {}
    for item_marks, awarded, group in rows:
        if group:
            groups.setdefault(group, []).append((item_marks, awarded))
        else:
            maximum += item_marks
            obtained += awarded or 0.0
    for alternatives in groups.values():
        maximum += max(m for m, _ in alternatives)
        given = [a for _, a in alternatives if a is not None]
        obtained += max(given) if given else 0.0
    return round(obtained, 2), round(maximum, 2)
