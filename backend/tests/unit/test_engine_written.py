"""The engine on Indian exam formats: partial credit, recurring written errors, negative-marking guesses."""

from __future__ import annotations

import uuid

from pathwise.modules.analytics import engine

TOPIC = uuid.uuid4()
UNITS = {"e-units": "missing units", "e-ratio": "ignores the mole ratio"}


def _item(number: int, *, kind: str = "long_answer", marks: float = 13) -> engine.ItemMeta:
    return engine.ItemMeta(
        item_id=uuid.uuid4(),
        number=number,
        topic_id=TOPIC,
        topic_title="Stoichiometry",
        unit_sequence=3,
        course_outcome_code="CO3",
        difficulty="medium",
        cognitive_demand="application",
        expected_time_seconds=600 if kind == "long_answer" else 90,
        marks=marks,
        question_type=kind,
        error_tags=UNITS if kind == "long_answer" else {},
    )


def _response(
    item: engine.ItemMeta,
    *,
    awarded: float,
    ticked: tuple[str, ...] = (),
    confidence: str | None = None,
    seconds: int = 300,
) -> engine.ResponseObs:
    return engine.ResponseObs(
        item_id=item.item_id,
        answered=True,
        is_correct=awarded >= item.marks / 2,
        marks_awarded=awarded,
        time_spent_ms=seconds * 1000,
        visit_count=1,
        change_count=0,
        confidence=confidence,
        score=awarded / item.marks,
        rubric_selection=ticked,
    )


def _analyse(items: list[engine.ItemMeta], responses: list[engine.ResponseObs]) -> engine.StudentV2:
    attempt = engine.AttemptObs(
        attempt_id=uuid.uuid4(),
        student_id=uuid.uuid4(),
        time_multiplier=1.0,
        capture_enabled=True,
        marks_obtained=sum(r.marks_awarded or 0 for r in responses),
        max_marks=sum(i.marks for i in items),
        item_order=tuple(i.item_id for i in items),
        responses={r.item_id: r for r in responses},
    )
    analysis = engine.analyse_assessment(
        {i.item_id: i for i in items},
        [attempt],
        {},
        engine.CourseContext(topic_titles={TOPIC: "Stoichiometry"}, prerequisites={}),
        t=engine.Thresholds(),
    )
    return analysis.students[attempt.attempt_id]


def test_partial_marks_count_in_proportion_not_as_wrong() -> None:
    items = [_item(n) for n in range(1, 6)]
    # 11.7, 9.1, 6.5 (half), 10.4 and 13 of 13: every answer earned real credit.
    student = _analyse(
        items, [_response(i, awarded=a) for i, a in zip(items, [11.7, 9.1, 6.5, 10.4, 13], strict=True)]
    )
    topic = student.sections["topics"][0]
    assert topic["correct"] == round(
        (11.7 + 9.1 + 6.5 + 10.4 + 13) / 13, 2
    )  # 3.9 of 5, not "4 right, 1 wrong"
    lost = {c["cause"]: c["marks"] for c in student.sections["marks_impact"]["causes"]}
    assert lost["partly_right"] == round(1.3 + 3.9 + 6.5 + 2.6, 2)


def test_a_mistake_ticked_on_most_answers_is_a_recurring_error() -> None:
    items = [_item(n) for n in range(1, 5)]
    responses = [
        _response(items[0], awarded=11.7, ticked=("e-units",)),
        _response(items[1], awarded=10.4, ticked=("e-units",)),
        _response(items[2], awarded=13),
        _response(items[3], awarded=9.1, ticked=("e-units", "e-ratio")),
    ]
    student = _analyse(items, responses)
    errors = {w["tag"]: (w["hits"], w["exposures"]) for w in student.sections["written_errors"]}
    assert errors == {"missing units": (3, 4)}  # "ignores the mole ratio" once is not a pattern
    finding = next(f for f in student.findings if f.code == "RECURRING_ERROR")
    assert finding.items == [1, 2, 4] and "missing units" in finding.student_text
    causes = {c["cause"] for c in student.sections["marks_impact"]["causes"]}
    assert "recurring_error" in causes  # and it counts as a quick win
    assert student.sections["marks_impact"]["recoverable"] > 0


def test_unsure_guesses_under_negative_marking_are_called_out() -> None:
    items = [_item(n, kind="mcq_single", marks=4) for n in range(1, 13)]
    responses = [_response(i, awarded=4, confidence="high", seconds=80) for i in items[:7]]
    # Five wrong answers at -1 each, four of them marked "not sure": a strategy problem, not knowledge.
    responses += [_response(i, awarded=-1, confidence="low", seconds=80) for i in items[7:11]]
    responses += [_response(items[11], awarded=-1, confidence="high", seconds=80)]
    student = _analyse(items, responses)
    neg = student.sections["negative_marking"]
    assert neg == {
        "penalised": 5,
        "marks_lost": 5.0,
        "unsure_guesses": 4,
        "unsure_marks_lost": 4.0,
        "items": [8, 9, 10, 11, 12],
    }
    finding = next(f for f in student.findings if f.code == "GUESSING_COST")
    assert "leaving a question blank costs nothing" in finding.student_action
    # Knowledge measures don't go below zero because of penalties.
    assert student.sections["topics"][0]["correct"] == 7


def test_evidence_reads_whole_counts_without_decimals() -> None:
    """Partial credit made the correct-count fractional; reports then read "20.0/25 questions correct"."""
    items = [_item(n, kind="mcq_single", marks=2) for n in range(1, 6)] + [_item(6, marks=4)]
    responses = [_response(i, awarded=2 if i.number < 5 else 0) for i in items[:5]]
    attempt = engine.AttemptObs(
        attempt_id=uuid.uuid4(),
        student_id=uuid.uuid4(),
        time_multiplier=1.0,
        capture_enabled=True,
        marks_obtained=8,
        max_marks=14,
        item_order=tuple(i.item_id for i in items),
        responses={r.item_id: r for r in responses},
    )
    whole = engine.analyse_attempt(attempt, {i.item_id: i for i in items}, engine.Thresholds())
    assert "4/5 questions correct (80%)." in whole.evidence  # the unanswered long answer is not counted

    half = _response(items[5], awarded=2)  # half the marks on the long answer: half a question's credit
    attempt.responses[half.item_id] = half
    partial = engine.analyse_attempt(attempt, {i.item_id: i for i in items}, engine.Thresholds())
    assert "4.5/6 questions correct (75%)." in partial.evidence
