from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from pathwise.core.schemas import ApiModel
from pathwise.modules.assessments.models import AssessmentDelivery, AssessmentStatus, AssessmentType
from pathwise.modules.attempts.models import (
    AttemptStatus,
    Confidence,
    InteractionEventType,
    RevaluationStatus,
)
from pathwise.modules.question_bank.models import QuestionType


class StartAttemptRequest(ApiModel):
    interaction_capture_consent: bool = Field(
        description="Student agrees to timing/navigation capture under the current consent notice. "
        "If false, the assessment still runs but no behavioural data is recorded."
    )


class PaperOption(ApiModel):
    id: uuid.UUID
    label: str
    body: str


class PaperItem(ApiModel):
    item_id: uuid.UUID
    number: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    question_type: QuestionType
    stem: str
    marks: float
    negative_marks: float = Field(default=0, description="Lost for a wrong answer (0 = none)")
    word_limit: int | None = None
    partial_credit: bool = Field(
        default=False, description="Multi-correct: partial marks for some correct options"
    )
    answer_unit: str | None
    options: list[PaperOption]


class SavedResponse(ApiModel):
    item_id: uuid.UUID
    selected_option_ids: list[uuid.UUID]
    numeric_value: float | None
    text_value: str | None
    confidence: Confidence | None
    flagged: bool


class AttemptPaper(ApiModel):
    attempt_id: uuid.UUID
    assessment_id: uuid.UUID
    assessment_title: str
    status: AttemptStatus
    started_at: datetime
    deadline_at: datetime
    server_time: datetime
    time_multiplier: float
    interaction_capture_enabled: bool
    allow_back_navigation: bool
    confidence_rating_enabled: bool
    items: list[PaperItem]
    responses: list[SavedResponse]


class WritingStats(ApiModel):
    """How a written answer was produced in the exam box: counts only, never what was typed.

    Sent as increments since the page's last save; the server keeps the running total.
    """

    typed: int = Field(
        default=0, ge=0, le=1_000_000, description="Characters typed (keyboard, IME, dictation)"
    )
    pasted: int = Field(default=0, ge=0, le=1_000_000, description="Characters pasted or dropped in")
    deleted: int = Field(default=0, ge=0, le=1_000_000)
    pastes: int = Field(default=0, ge=0, le=10_000)
    largest_paste: int = Field(default=0, ge=0, le=1_000_000)


class ResponseIn(ApiModel):
    selected_option_ids: list[uuid.UUID] = Field(default_factory=list, max_length=8)
    numeric_value: float | None = None
    text_value: str | None = Field(default=None, max_length=5000)
    confidence: Confidence | None = None
    flagged: bool = False
    writing: WritingStats | None = Field(
        default=None, description="Written answers only, with capture consent"
    )


class EventIn(ApiModel):
    sequence_no: int = Field(ge=0, le=1_000_000)
    event_type: InteractionEventType
    item_id: uuid.UUID | None = None
    client_offset_ms: int = Field(ge=0, le=36_000_000)
    payload: dict[str, Any] = Field(default_factory=dict)


class EventBatch(ApiModel):
    events: list[EventIn] = Field(min_length=1, max_length=500)


class EventBatchResult(ApiModel):
    accepted: int
    duplicates: int
    capture_enabled: bool


class SubmissionReceipt(ApiModel):
    attempt_id: uuid.UUID
    status: AttemptStatus
    submitted_at: datetime
    answered: int
    total_items: int
    message: str


class RubricFeedback(ApiModel):
    label: str
    kind: str  # criterion | error
    met: bool = Field(description="Criterion met, or error found in the answer")


class RevaluationBrief(ApiModel):
    id: uuid.UUID
    status: RevaluationStatus
    reason: str
    marks_before: float | None
    marks_after: float | None
    reply: str | None
    created_at: datetime
    resolved_at: datetime | None


class ItemResult(ApiModel):
    item_id: uuid.UUID
    number: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    question_type: QuestionType
    is_correct: bool | None
    marks_awarded: float | None
    marks: float
    negative_marks: float
    time_spent_ms: int
    explanation: str | None
    # Written answers: how the marker saw it (criteria met, errors noted) and their comment.
    rubric_feedback: list[RubricFeedback] = Field(default_factory=list)
    marker_comment: str | None = None
    chosen_instead: str | None = Field(
        default=None,
        description="Internal choice: this alternative wasn't attempted because the student answered this one",
    )
    revaluation: RevaluationBrief | None = None
    can_request_revaluation: bool = False


class AttemptResult(ApiModel):
    revaluation_until: datetime | None = Field(
        default=None, description="Last moment a student may ask for an answer to be re-marked"
    )
    attempt_id: uuid.UUID
    marks_obtained: float | None
    max_marks: float | None
    percentage: float | None
    pending_manual_evaluation: int
    items: list[ItemResult]


class MyAssessment(ApiModel):
    assessment_id: uuid.UUID
    offering_id: uuid.UUID
    course_code: str
    title: str
    short_code: str | None
    assessment_type: AssessmentType
    status: AssessmentStatus
    duration_minutes: int
    opens_at: datetime | None
    closes_at: datetime | None
    attempts_used: int
    max_attempts: int
    latest_attempt_id: uuid.UUID | None
    latest_attempt_status: AttemptStatus | None
    can_start: bool
    delivery: AssessmentDelivery = AssessmentDelivery.ONLINE


# --- Faculty marking of written answers -------------------------------------------------------


class MarkingItem(ApiModel):
    item_id: uuid.UUID
    number: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    question_type: QuestionType
    stem: str
    marks: float
    rubric: list[dict[str, Any]]
    word_limit: int | None
    answers: int = Field(description="Written answers submitted for this question")
    marked: int
    remaining: int


class MarkingOverview(ApiModel):
    assessment_id: uuid.UUID
    items: list[MarkingItem]
    marked: int
    remaining: int
    reanalyse: bool = Field(description="Answers were marked after the last analysis: run it again")


class MarkingScript(ApiModel):
    """One student's answer, anonymised: the marker sees a script number, never a name."""

    response_id: uuid.UUID
    script: int
    text_value: str
    marked: bool
    marks_awarded: float | None
    rubric_selection: list[str]
    adjustment: float
    comment: str | None
    auto_matched: bool = Field(description="Marked automatically from an accepted answer")


class ScriptsOut(ApiModel):
    item: MarkingItem
    explanation: str | None = Field(description="The model answer / worked solution, for the marker")
    accepted_answers: list[str]
    scripts: list[MarkingScript]


class MarkIn(ApiModel):
    rubric_item_ids: list[str] = Field(default_factory=list, max_length=20)
    adjustment: float = Field(default=0, ge=-100, le=100, description="Marker's own +/- correction, in marks")
    marks: float | None = Field(default=None, ge=0, le=100, description="Only for questions without a rubric")
    comment: str | None = Field(
        default=None, max_length=1000, description="Shown to the student with the result"
    )


# --- Paper tests: question-wise marks entry ---------------------------------------------------


class MarksSheetItem(ApiModel):
    item_id: uuid.UUID
    number: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    marks: float
    choice_group: str | None
    question_type: QuestionType
    stem_preview: str


class MarksSheetRow(ApiModel):
    student_id: uuid.UUID
    full_name: str
    roll_number: str | None
    entered: bool = Field(description="Marks have been entered for this student")
    absent: bool
    marks: dict[str, float | None] = Field(description="Marks per item id; null = not attempted")
    total: float | None


class MarksSheet(ApiModel):
    assessment_id: uuid.UUID
    status: AssessmentStatus
    editable: bool
    max_total: float = Field(description="Each internal-choice group counted once")
    items: list[MarksSheetItem]
    rows: list[MarksSheetRow]


class MarksRowIn(ApiModel):
    student_id: uuid.UUID
    absent: bool = False
    marks: dict[str, float | None] = Field(default_factory=dict)


class MarksSheetIn(ApiModel):
    rows: list[MarksRowIn] = Field(max_length=500)


# --- Revaluation (re-marking on request) ----------------------------------------------------


class RevaluationIn(ApiModel):
    reason: str = Field(min_length=10, max_length=1000, description="What the student thinks was missed")


class RevaluationOut(RevaluationBrief):
    student_id: uuid.UUID
    full_name: str
    roll_number: str | None
    response_id: uuid.UUID
    item_id: uuid.UUID
    label: str
    question_type: QuestionType
    stem: str
    marks: float
    delivery: AssessmentDelivery
    text_value: str | None
    rubric: list[dict[str, Any]]
    rubric_selection: list[str]
    adjustment: float
    current_marks: float | None


class RevaluationResolveIn(ApiModel):
    rubric_item_ids: list[str] = Field(default_factory=list, max_length=20)
    adjustment: float = Field(default=0, ge=-100, le=100)
    marks: float | None = Field(
        default=None, ge=0, le=100, description="Paper tests and answers without a rubric"
    )
    reply: str = Field(min_length=3, max_length=1000, description="Shown to the student with the outcome")


# --- Moderation (second marking of a sample) ------------------------------------------------


class Colleague(ApiModel):
    id: uuid.UUID
    full_name: str


class ModeratorIn(ApiModel):
    moderator_id: uuid.UUID | None


class ModerationDisagreement(ApiModel):
    response_id: uuid.UUID
    script: int
    first: float
    second: float
    decision: str | None


class ModerationItem(ApiModel):
    item_id: uuid.UUID
    label: str
    marks: float
    sample_size: int
    second_marked: int
    mean_abs_diff: float | None
    agreement_pct: float | None = Field(description="Second marks within tolerance of the first")
    disagreements: list[ModerationDisagreement]


class ModerationOverview(ApiModel):
    assessment_id: uuid.UUID
    moderator: Colleague | None
    can_second_mark: bool
    can_decide: bool
    tolerance: str
    items: list[ModerationItem]


class ModerationScript(ApiModel):
    response_id: uuid.UUID
    script: int
    text_value: str
    second_marked: bool
    marks_awarded: float | None
    rubric_selection: list[str]
    adjustment: float


class ModerationScripts(ApiModel):
    item: MarkingItem
    scripts: list[ModerationScript]


class SecondMarkIn(ApiModel):
    rubric_item_ids: list[str] = Field(default_factory=list, max_length=20)
    adjustment: float = Field(default=0, ge=-100, le=100)
    marks: float | None = Field(default=None, ge=0, le=100)


class ModerationDecisionIn(ApiModel):
    use: Literal["first", "second"]


class ModerationAssignment(ApiModel):
    assessment_id: uuid.UUID
    title: str
    short_code: str | None
    course_code: str
    teacher: str
    sample_total: int
    second_marked: int


# --- Writing integrity ----------------------------------------------------------------------

IntegrityLevel = Literal["strong", "moderate", "weak"]


class IntegritySignal(ApiModel):
    code: str
    family: Literal["process", "similarity", "text"]
    level: IntegrityLevel
    text: str


class IntegrityAnswer(ApiModel):
    response_id: uuid.UUID
    attempt_id: uuid.UUID
    student_id: uuid.UUID
    full_name: str
    roll_number: str | None
    item_id: uuid.UUID
    label: str
    words: int
    level: IntegrityLevel
    provisions: bool = Field(description="Has exam provisions (assistive input can look like pasting)")
    process_recorded: bool
    signals: list[IntegritySignal]


class IntegrityPairSide(ApiModel):
    response_id: uuid.UUID
    full_name: str
    roll_number: str | None


class IntegrityPair(ApiModel):
    item_id: uuid.UUID
    label: str
    a: IntegrityPairSide
    b: IntegrityPairSide
    shared_words: int
    overlap_pct: float
    level: IntegrityLevel
    excerpt: str


class IntegrityReport(ApiModel):
    assessment_id: uuid.UUID
    written_items: int
    answers_checked: int
    with_process_data: int
    counts: dict[str, int]
    answers: list[IntegrityAnswer]
    pairs: list[IntegrityPair]
    limits: list[str]


class IntegritySummaryRow(ApiModel):
    assessment_id: uuid.UUID
    title: str
    short_code: str | None
    course_code: str
    answers_checked: int
    strong: int
    moderate: int
    weak: int
