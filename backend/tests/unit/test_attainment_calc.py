"""Course attainment arithmetic: the rules an NBA / NAAC evaluator checks by hand."""

from __future__ import annotations

import uuid

from pathwise.modules.attainment import calc
from pathwise.modules.attainment.calc import PaperItem, Part, Rules

CO1, CO2, PO1, PO2 = (uuid.uuid4() for _ in range(4))
R = Rules()


def test_internal_choice_assesses_only_the_better_alternative_for_its_co() -> None:
    q1, a, b, untagged = (uuid.uuid4() for _ in range(4))
    paper = [
        PaperItem(q1, 2, None, CO1),
        PaperItem(a, 10, "5", CO1),
        PaperItem(b, 10, "5", CO2),  # the alternatives test different outcomes
        PaperItem(untagged, 4, None, None),
    ]
    # Answered both: 5(b) scored more, so CO2 is what this student was assessed on, not CO1.
    assert calc.co_marks(paper, {q1: 2, a: 3, b: 7, untagged: 4}) == {CO1: (2.0, 2.0), CO2: (7.0, 10.0)}
    # Answered neither: the first alternative stands, at 0.
    assert calc.co_marks(paper, {q1: 1}) == {CO1: (1.0, 12.0)}
    # Negative marking never pushes a CO below zero; a still-unmarked answer counts as 0.
    assert calc.co_marks([PaperItem(q1, 4, None, CO1)], {q1: -1}) == {CO1: (0.0, 4.0)}
    assert calc.co_marks([PaperItem(q1, 4, None, CO1)], {q1: None}) == {CO1: (0.0, 4.0)}


def test_a_student_exactly_at_the_target_attains_and_levels_follow_the_cut_offs() -> None:
    assert calc.part([0.6, 0.59, 0.61, 0.2], R) == Part(students=4, attained_pct=50.0, level=1)
    assert calc.part([0.6] * 6 + [0.1] * 4, R) == Part(10, 60.0, 2)
    assert calc.part([0.9] * 7 + [0.1] * 3, R) == Part(10, 70.0, 3)
    assert calc.part([0.9] * 4 + [0.1] * 6, R) == Part(10, 40.0, 0)
    assert calc.part([], R) is None  # nobody assessed is not the same as nobody attaining
    # 7/15 marks is 46.7%: below; 9/15 is exactly 60%: attains (no floating-point near miss).
    assert calc.part([9 / 15], R) == Part(1, 100.0, 3) and calc.part([7 / 15], R) == Part(1, 0.0, 0)


def test_survey_counts_agree_and_strongly_agree() -> None:
    assert calc.survey_part([5, 4, 4, 3, 5], R) == Part(5, 80.0, 3)
    assert calc.survey_part([2, 3, 4, 4, 3], R) == Part(5, 40.0, 0)
    assert calc.survey_part([], R) is None


def test_missing_parts_drop_out_instead_of_counting_as_zero() -> None:
    internal, end, survey = Part(60, 66.7, 2), Part(60, 55.0, 1), Part(40, 80.0, 3)
    assert calc.direct(internal, None, R) == 2.0  # mid-semester: internal tests only
    assert calc.direct(internal, end, R) == 1.4  # 40% x 2 + 60% x 1
    assert calc.direct(None, end, R) == 1.0  # a CO only the university paper assessed
    assert calc.direct(None, None, R) is None
    assert calc.final(1.4, None, R) == 1.4  # no survey yet
    assert calc.final(1.4, survey, R) == 1.72  # 80% x 1.4 + 20% x 3
    assert calc.final(None, survey, R) is None  # opinions alone never establish attainment


def test_po_attainment_is_the_strength_weighted_mean_of_its_cos() -> None:
    mappings = [(CO1, PO1, 3), (CO2, PO1, 1), (CO2, PO2, 2)]
    assert calc.po_attainment({CO1: 2.2, CO2: 1.28}, mappings) == {PO1: 1.97, PO2: 1.28}
    # A CO not assessed yet is left out of the mean, and a PO with nothing behind it is None, not 0.
    assert calc.po_attainment({CO1: 2.2, CO2: None}, mappings) == {PO1: 2.2, PO2: None}
    assert calc.mean([2.0, None, 1.0]) == 1.5 and calc.mean([None]) is None


def test_rules_are_data_with_safe_defaults() -> None:
    assert Rules.from_dict(None) == Rules() == Rules.from_dict({})
    custom = Rules.from_dict({"target_score_pct": 50, "level_cutoffs_pct": [40, 55, 75], "target_level": 2.5})
    assert (custom.target_score_pct, custom.level_cutoffs_pct, custom.target_level) == (50, (40, 55, 75), 2.5)
    assert custom.internal_weight_pct == 40  # anything not stored keeps its default
    assert Rules.from_dict({"level_cutoffs_pct": "high"}).level_cutoffs_pct == (50, 60, 70)
    assert Rules.from_dict(custom.to_dict()) == custom
    assert calc.part([0.5, 0.5, 0.2, 0.2], custom) == Part(4, 50.0, 1)
    text = Rules().describe()
    assert "60% of its marks" in text and "40% internal tests + 60% end-semester" in text
    assert "80% direct + 20% course-exit survey" in text and "Target level 2 of 3" in text


def test_a_test_counts_only_when_closed_with_scripts_and_fully_marked() -> None:
    """Seen on the demo class: a quiz with 22 answers still to mark was counted with those answers at 0,
    which pulled CO3 down to 36% for a reason that had nothing to do with the students."""
    from pathwise.modules.assessments.models import Assessment, AssessmentStatus, AssessmentType  # noqa: PLC0415
    from pathwise.modules.attainment.service import _Test  # noqa: PLC0415

    def test(status: AssessmentStatus, *, scripts: int, pending: int = 0) -> _Test:
        a = Assessment(
            status=status, assessment_type=AssessmentType.QUIZ, title="Class Test 2", short_code="CT-2"
        )
        awarded = {uuid.uuid4(): {} for _ in range(scripts)}
        return _Test(assessment=a, items=[], labels={}, positions={}, awarded=awarded, pending=pending)

    assert test(AssessmentStatus.CLOSED, scripts=58).counted
    waiting = test(AssessmentStatus.CLOSED, scripts=58, pending=22)
    assert not waiting.counted and waiting.reason == "22 written answer(s) still to mark"
    assert test(AssessmentStatus.RESULTS_RELEASED, scripts=0).reason == "No answer scripts yet"
    assert test(AssessmentStatus.PUBLISHED, scripts=30).reason == "Still open: counted once it is closed"
    assert test(AssessmentStatus.DRAFT, scripts=0).reason == "Still a draft"
