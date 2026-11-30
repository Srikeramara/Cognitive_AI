import uuid

import pytest

from pathwise.modules.attempts.grading import grade, mark_with_rubric
from pathwise.modules.question_bank.models import QuestionType

A, B, C = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()


def _grade(qt: QuestionType, **kw: object):  # type: ignore[no-untyped-def]
    base = dict(
        marks=2.0,
        correct_option_ids={B},
        selected_option_ids=[],
        numeric_answer=None,
        numeric_tolerance=None,
        numeric_value=None,
        text_value=None,
    )
    base.update(kw)
    return grade(question_type=qt, **base)  # type: ignore[arg-type]


def test_mcq_single_correct_and_incorrect() -> None:
    assert _grade(QuestionType.MCQ_SINGLE, selected_option_ids=[B]).marks_awarded == 2.0
    wrong = _grade(QuestionType.MCQ_SINGLE, selected_option_ids=[A])
    assert wrong.is_correct is False and wrong.marks_awarded == 0.0 and wrong.answered


def test_unanswered_scores_zero_and_is_marked_unanswered() -> None:
    result = _grade(QuestionType.MCQ_SINGLE)
    assert result.answered is False and result.is_correct is False and result.marks_awarded == 0.0


def test_mcq_multi_requires_exact_set() -> None:
    assert _grade(QuestionType.MCQ_MULTI, correct_option_ids={A, B}, selected_option_ids=[B, A]).is_correct
    assert not _grade(QuestionType.MCQ_MULTI, correct_option_ids={A, B}, selected_option_ids=[A]).is_correct
    assert not _grade(
        QuestionType.MCQ_MULTI, correct_option_ids={A, B}, selected_option_ids=[A, B, C]
    ).is_correct


def test_numeric_uses_explicit_tolerance() -> None:
    assert _grade(
        QuestionType.NUMERIC, numeric_answer=36.0, numeric_tolerance=0.5, numeric_value=36.4
    ).is_correct
    assert not _grade(
        QuestionType.NUMERIC, numeric_answer=36.0, numeric_tolerance=0.5, numeric_value=36.6
    ).is_correct


def test_numeric_defaults_to_one_percent_relative_tolerance() -> None:
    assert _grade(QuestionType.NUMERIC, numeric_answer=100.0, numeric_value=100.9).is_correct
    assert not _grade(QuestionType.NUMERIC, numeric_answer=100.0, numeric_value=101.5).is_correct


def test_short_answer_awaits_manual_evaluation() -> None:
    result = _grade(QuestionType.SHORT_ANSWER, text_value="Cl2 is the limiting reagent")
    assert result.is_correct is None and result.marks_awarded is None and result.answered


# --- Indian exam marking schemes -------------------------------------------------------------

D = uuid.uuid4()


def test_neet_style_negative_marking_applies_only_to_wrong_answers() -> None:
    """NEET / JEE Main: +4 right, -1 wrong, 0 left blank."""
    right = _grade(QuestionType.MCQ_SINGLE, marks=4.0, selected_option_ids=[B], negative_marks=1.0)
    wrong = _grade(QuestionType.MCQ_SINGLE, marks=4.0, selected_option_ids=[A], negative_marks=1.0)
    blank = _grade(QuestionType.MCQ_SINGLE, marks=4.0, negative_marks=1.0)
    assert (right.marks_awarded, wrong.marks_awarded, blank.marks_awarded) == (4.0, -1.0, 0.0)
    assert wrong.score == -0.25 and blank.score == 0.0


def test_jee_advanced_partial_credit_on_multi_correct() -> None:
    """JEE Advanced: +4 all correct chosen; +1 per correct option chosen if no wrong one; -2 otherwise."""
    kw = dict(marks=4.0, negative_marks=2.0, partial_multi=True, option_count=4)
    three_correct = {A, B, C}
    assert (
        _grade(
            QuestionType.MCQ_MULTI, correct_option_ids=three_correct, selected_option_ids=[A, B, C], **kw
        ).marks_awarded
        == 4.0
    )
    assert (
        _grade(
            QuestionType.MCQ_MULTI, correct_option_ids=three_correct, selected_option_ids=[A, B], **kw
        ).marks_awarded
        == 2.0
    )
    assert (
        _grade(
            QuestionType.MCQ_MULTI, correct_option_ids=three_correct, selected_option_ids=[C], **kw
        ).marks_awarded
        == 1.0
    )
    assert (
        _grade(
            QuestionType.MCQ_MULTI, correct_option_ids=three_correct, selected_option_ids=[A, D], **kw
        ).marks_awarded
        == -2.0
    )
    # Without the partial scheme, multi-correct stays all-or-nothing.
    strict = _grade(
        QuestionType.MCQ_MULTI, marks=4.0, correct_option_ids=three_correct, selected_option_ids=[A, B]
    )
    assert strict.marks_awarded == 0.0


def test_true_false_and_assertion_reason_grade_like_single_correct() -> None:
    assert _grade(QuestionType.TRUE_FALSE, selected_option_ids=[B]).is_correct
    assert not _grade(QuestionType.TRUE_FALSE, selected_option_ids=[A]).is_correct
    assert _grade(QuestionType.ASSERTION_REASON, selected_option_ids=[B]).score == 1.0


def test_short_answer_auto_matches_accepted_answers_else_waits_for_faculty() -> None:
    ok = _grade(
        QuestionType.SHORT_ANSWER, text_value="  Avogadro's Number. ", accepted_answers=("avogadro's number",)
    )
    assert ok.is_correct and ok.marks_awarded == 2.0
    other = _grade(
        QuestionType.SHORT_ANSWER, text_value="the Avogadro constant", accepted_answers=("avogadro's number",)
    )
    assert other.is_correct is None and other.marks_awarded is None  # a different wording may still be right
    assert _grade(QuestionType.LONG_ANSWER, text_value="An essay").is_correct is None
    # Written answers are never negatively marked.
    assert _grade(QuestionType.LONG_ANSWER, text_value="x", negative_marks=1.0).marks_awarded is None


def test_rubric_marks_scale_to_the_paper_and_errors_deduct() -> None:
    rubric = [
        {"id": "c1", "label": "Principle", "kind": "criterion", "points": 4},
        {"id": "c2", "label": "Derivation", "kind": "criterion", "points": 6},
        {"id": "e1", "label": "Missing units", "kind": "error", "points": 1},
    ]
    part_b = mark_with_rubric(rubric, ["c1", "c2", "e1"], marks=13)  # 13 x (10 - 1) / 10
    assert part_b.marks_awarded == 11.7 and part_b.is_correct
    part_a = mark_with_rubric(rubric, ["c1"], marks=2)  # the same rubric on a 2-mark question
    assert part_a.marks_awarded == 0.8 and not part_a.is_correct
    assert mark_with_rubric(rubric, ["c1"], marks=13, adjustment=20).marks_awarded == 13  # never above max
    assert mark_with_rubric(rubric, ["e1"], marks=13).marks_awarded == 0  # never below zero
    with pytest.raises(ValueError, match="Unknown rubric item"):
        mark_with_rubric(rubric, ["zz"], marks=13)
