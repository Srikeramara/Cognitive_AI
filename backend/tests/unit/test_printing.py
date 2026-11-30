"""What the marking scheme prints: answer keys per question type and the rubric in marks."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any, cast

from pathwise.modules.assessments.printing import _answer, _rubric
from pathwise.modules.question_bank.models import Question, QuestionType


def _q(**fields: Any) -> Question:
    base = {
        "options": [],
        "numeric_answer": None,
        "numeric_tolerance": None,
        "answer_unit": None,
        "rubric": [],
    }
    return cast(Question, SimpleNamespace(**{**base, **fields}))


def test_answer_keys_read_like_a_scheme() -> None:
    options = [SimpleNamespace(label=label, is_correct=label in "AC") for label in "DCBA"]
    assert _answer(_q(question_type=QuestionType.MCQ_MULTI, options=options)) == "A, C"
    numeric = _q(
        question_type=QuestionType.NUMERIC, numeric_answer=0.4, numeric_tolerance=0.01, answer_unit="mol/L"
    )
    assert _answer(numeric) == "0.4 ± 0.01 mol/L"
    assert _answer(_q(question_type=QuestionType.LONG_ANSWER)) is None  # marked against the rubric instead


def test_rubric_points_are_printed_as_marks_for_this_paper() -> None:
    rubric = [
        {"label": "Balanced equation", "kind": "criterion", "points": 1},
        {"label": "Moles of both reactants", "kind": "criterion", "points": 2},
        {"label": "Limiting reagent with reason", "kind": "criterion", "points": 2},
        {"label": "Missing units", "kind": "error", "points": 0.5},
    ]
    lines = _rubric(_q(question_type=QuestionType.LONG_ANSWER, rubric=rubric), 13)
    assert [(line.label, line.marks) for line in lines] == [
        ("Balanced equation", 2.6),
        ("Moles of both reactants", 5.2),
        ("Limiting reagent with reason", 5.2),
        ("Missing units", 1.3),
    ]
