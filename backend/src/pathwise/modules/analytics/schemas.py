from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from pathwise.core.schemas import ApiModel
from pathwise.modules.analytics.models import InsightFeedback, LearningPattern


class AnalysisRunResult(ApiModel):
    assessment_id: uuid.UUID
    attempts_analysed: int
    items_analysed: int
    engine_version: str
    computed_at: datetime


class ItemStatisticOut(ApiModel):
    item_id: uuid.UUID
    number: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    topic: str
    difficulty: str
    cognitive_demand: str
    responses_count: int
    difficulty_index: float | None
    discrimination_index: float | None
    median_time_ratio: float | None
    option_distribution: dict[str, Any]
    flags: list[str]
    stem_preview: str


class ScatterPoint(ApiModel):
    student_id: uuid.UUID
    attempt_id: uuid.UUID
    full_name: str
    roll_number: str | None
    accuracy: float | None
    time_ratio: float | None
    pattern: LearningPattern
    marks_obtained: float | None
    max_marks: float | None


class MentoringSuggestion(ApiModel):
    student_id: uuid.UUID
    attempt_id: uuid.UUID
    full_name: str
    roll_number: str | None
    pattern: LearningPattern
    marks_obtained: float | None
    max_marks: float | None
    evidence: list[str]
    persistence: int = Field(description="How many assessments in this class showed the same pattern")


class HeatCell(ApiModel):
    topic: str
    demand: str
    accuracy: float | None
    time_ratio: float | None
    responses: int


class ClassInsights(ApiModel):
    assessment_id: uuid.UUID
    submissions: int
    enrolled: int
    average_pct: float | None
    median_minutes: float | None
    concept_accuracy: float | None
    application_accuracy: float | None
    pattern_counts: dict[str, int]
    heatmap: list[HeatCell]
    co_attainment: list[dict[str, Any]]
    flagged_items: int
    scatter: list[ScatterPoint]
    mentoring_suggestions: list[MentoringSuggestion]


class StudentInsightOut(ApiModel):
    """Student-facing view: no faculty-only evidence wording or alternative explanations."""

    summary_source: Literal["template", "ai"] = Field(
        default="template",
        description="'ai' when the summary was worded by the AI model (checked against the facts)",
    )

    id: uuid.UUID
    attempt_id: uuid.UUID
    assessment_id: uuid.UUID
    pattern: LearningPattern
    accuracy: float | None
    time_ratio: float | None
    summary: str
    strengths: list[str]
    focus_areas: list[str]
    topics: list[dict[str, Any]]
    confidence: dict[str, Any]
    item_path: list[dict[str, Any]]
    signals_used: list[str]
    computed_at: datetime
    # Engine v2 (student-safe subset: no ability estimate or person-fit statistics)
    marks_impact: dict[str, Any] | None = None
    actions: list[dict[str, Any]] = Field(default_factory=list)
    habits: dict[str, Any] = Field(default_factory=dict)
    misconceptions: list[dict[str, Any]] = Field(default_factory=list)
    mastery: list[dict[str, Any]] = Field(default_factory=list)
    root_causes: list[dict[str, Any]] = Field(default_factory=list)
    effort: dict[str, Any] = Field(default_factory=dict)


class FacultyInsightOut(ApiModel):
    id: uuid.UUID
    attempt_id: uuid.UUID
    assessment_id: uuid.UUID
    student_id: uuid.UUID
    pattern: LearningPattern
    accuracy: float | None
    time_ratio: float | None
    baseline_time_ratio: float | None
    summary_for_faculty: str
    summary_for_student: str
    details: dict[str, Any]
    engine_version: str
    computed_at: datetime
    faculty_feedback: InsightFeedback | None
    student_flagged_inaccurate: bool


class StudentRef(ApiModel):
    full_name: str
    roll_number: str | None


class AssessmentReportOut(ApiModel):
    assessment_id: uuid.UUID
    engine_version: str
    computed_at: datetime
    report: dict[str, Any]
    students: dict[str, StudentRef]


class AiPreviewOut(ApiModel):
    enabled: bool
    provider: str
    model: str
    scope: str
    packet: dict[str, Any]
    system_tokens: int
    packet_tokens: int
    max_output_tokens: int
    estimated_cost: float
    note: str
    assessment_estimate: dict[str, Any] | None = None


class AiBriefingOut(ApiModel):
    available: bool = Field(description="False when AI is off, over budget, or the output failed the checks")
    briefing: str | None = None
    plan: list[dict[str, str]] = Field(default_factory=list)
    model: str | None = None
    note: str


class FeedbackIn(ApiModel):
    feedback: InsightFeedback


class ProgressPoint(ApiModel):
    assessment_id: uuid.UUID
    attempt_id: uuid.UUID
    title: str
    short_code: str | None
    opens_at: datetime | None
    percentage: float | None
    accuracy: float | None
    time_ratio: float | None
    pattern: LearningPattern | None
    topics: list[dict[str, Any]]


class StudentProgress(ApiModel):
    student_id: uuid.UUID
    offering_id: uuid.UUID
    points: list[ProgressPoint]


class ReplaySegment(ApiModel):
    number: int
    label: str = Field(
        default="", description='As printed on the paper: "5", or "5(a)" for an either/or alternative'
    )
    paper_number: int
    item_id: uuid.UUID
    start_ms: int
    end_ms: int
    is_revisit: bool
    answer_changed: bool
    flagged: bool
    is_correct: bool | None
    expected_ms: int


class AttemptReplay(ApiModel):
    attempt_id: uuid.UUID
    total_ms: int
    segments: list[ReplaySegment]
    archived: bool = Field(
        default=False, description="The step-by-step events were archived by the retention policy"
    )


class MentoringNoteIn(ApiModel):
    body: str = Field(min_length=1, max_length=5000)
    offering_id: uuid.UUID | None = None


class MentoringNoteOut(ApiModel):
    id: uuid.UUID
    author_id: uuid.UUID
    student_id: uuid.UUID
    offering_id: uuid.UUID | None
    body: str
    created_at: datetime
