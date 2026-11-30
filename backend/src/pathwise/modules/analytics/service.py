"""Runs the analytics engine over an assessment and serves class / student / item insights."""

from __future__ import annotations

import statistics
import uuid
from collections import defaultdict
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.config import Settings
from pathwise.core.errors import BusinessRuleError, NotFoundError, PermissionDeniedError
from pathwise.core.logging import get_logger
from pathwise.modules.academics import access
from pathwise.modules.academics.models import (
    Course,
    CourseOffering,
    CourseOutcome,
    Enrolment,
    EnrolmentStatus,
    SyllabusUnit,
    Topic,
    TopicPrerequisite,
)
from pathwise.modules.analytics import engine
from pathwise.modules.analytics.ai import packets as ai_packets
from pathwise.modules.analytics.ai import prompts as ai_prompts
from pathwise.modules.analytics.ai import service as ai_service
from pathwise.modules.analytics.models import (
    AssessmentReport,
    InsightFeedback,
    ItemStatistic,
    LearningPattern,
    MentoringNote,
    StudentInsight,
)
from pathwise.modules.analytics.narrative import Narrator, default_narrator
from pathwise.modules.analytics.schemas import (
    AiBriefingOut,
    AiPreviewOut,
    AnalysisRunResult,
    AssessmentReportOut,
    AttemptReplay,
    ClassInsights,
    FacultyInsightOut,
    HeatCell,
    ItemStatisticOut,
    MentoringSuggestion,
    ProgressPoint,
    ReplaySegment,
    ScatterPoint,
    StudentInsightOut,
    StudentProgress,
    StudentRef,
)
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentDelivery,
    AssessmentItem,
    AssessmentStatus,
    InsightReleasePolicy,
)
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attainment.rules import apply as apply_rules
from pathwise.modules.attainment.rules import rules_for
from pathwise.modules.attempts.models import (
    Attempt,
    AttemptStatus,
    InteractionEvent,
    InteractionEventType,
    Response,
)
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import StudentProfile, User
from pathwise.modules.question_bank.models import Question

log = get_logger(__name__)

_SUBMITTED = (AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED)
_PATTERN_SEVERITY = {
    LearningPattern.SLOW_AND_INCORRECT: 0,
    LearningPattern.FAST_BUT_ERROR_PRONE: 1,
    LearningPattern.CORRECT_BUT_SLOW: 2,
}


def thresholds_from(settings: Settings) -> engine.Thresholds:
    return engine.Thresholds(
        accuracy=settings.analytics_accuracy_threshold,
        slow_time_ratio=settings.analytics_slow_time_ratio,
        min_items=settings.analytics_min_items,
    )


# --- Loading engine inputs --------------------------------------------------------------------


async def _load_items(
    db: AsyncSession, assessment_id: uuid.UUID
) -> tuple[dict[uuid.UUID, engine.ItemMeta], dict[uuid.UUID, Question]]:
    rows = await db.execute(
        select(AssessmentItem, Question, Topic, SyllabusUnit, CourseOutcome.code)
        .join(Question, Question.id == AssessmentItem.question_id)
        .join(Topic, Topic.id == Question.topic_id)
        .join(SyllabusUnit, SyllabusUnit.id == Topic.unit_id)
        .outerjoin(CourseOutcome, CourseOutcome.id == Question.course_outcome_id)
        .where(AssessmentItem.assessment_id == assessment_id)
        .order_by(AssessmentItem.position)
    )
    items: dict[uuid.UUID, engine.ItemMeta] = {}
    questions: dict[uuid.UUID, Question] = {}
    for item, q, topic, unit, co_code in rows.all():
        questions[item.id] = q
        items[item.id] = engine.ItemMeta(
            item_id=item.id,
            number=item.position,
            topic_id=topic.id,
            topic_title=topic.title,
            unit_sequence=unit.sequence,
            course_outcome_code=co_code,
            difficulty=q.difficulty.value,
            cognitive_demand=q.cognitive_demand.value,
            expected_time_seconds=q.expected_time_seconds,
            marks=item.marks,
            option_labels={o.id: o.label for o in q.options},
            correct_option_ids=frozenset(o.id for o in q.options if o.is_correct),
            bloom_level=q.bloom_level,
            option_rationales={
                o.id: tag
                for o in q.options
                if not o.is_correct and (tag := engine.normalise_tag(o.distractor_rationale))
            },
            question_type=q.question_type.value,
            choice_group=item.choice_group,
            error_tags={
                str(r["id"]): tag
                for r in (q.rubric or [])
                if r.get("kind") == "error" and (tag := engine.normalise_tag(str(r.get("label", ""))))
            },
        )
    return items, questions


async def _load_attempts(db: AsyncSession, assessment_id: uuid.UUID) -> list[engine.AttemptObs]:
    attempts = list(
        await db.scalars(
            select(Attempt).where(Attempt.assessment_id == assessment_id, Attempt.status.in_(_SUBMITTED))
        )
    )
    if not attempts:
        return []
    # Time used, on the same (client) clock as the dwell times; falls back to server time without capture.
    # Saved on the attempt at submission; only attempts from before that read the raw events.
    legacy = [a.id for a in attempts if a.active_time_ms is None and a.interaction_capture_enabled]
    client_duration = (
        {
            attempt_id: int(last)
            for attempt_id, last in (
                await db.execute(
                    select(InteractionEvent.attempt_id, func.max(InteractionEvent.client_offset_ms))
                    .where(InteractionEvent.attempt_id.in_(legacy))
                    .group_by(InteractionEvent.attempt_id)
                )
            ).all()
        }
        if legacy
        else {}
    )
    assessment = await db.get(Assessment, assessment_id)
    on_paper = bool(assessment and assessment.delivery == AssessmentDelivery.PAPER)
    responses: dict[uuid.UUID, dict[uuid.UUID, engine.ResponseObs]] = defaultdict(dict)
    for r in await db.scalars(select(Response).where(Response.attempt_id.in_([a.id for a in attempts]))):
        responses[r.attempt_id][r.item_id] = engine.ResponseObs(
            item_id=r.item_id,
            # On paper, a question was attempted if the faculty member entered marks for it.
            answered=(r.marks_awarded is not None)
            if on_paper
            else bool(r.selected_option_ids) or r.numeric_value is not None or bool(r.text_value),
            is_correct=r.is_correct,
            marks_awarded=r.marks_awarded,
            time_spent_ms=r.time_spent_ms,
            visit_count=r.visit_count,
            change_count=r.change_count,
            confidence=r.confidence.value if r.confidence else None,
            selected_option_ids=tuple(r.selected_option_ids or ()),
            initial_is_correct=r.initial_is_correct,
            wrong_to_right=r.wrong_to_right,
            right_to_wrong=r.right_to_wrong,
            wrong_to_wrong=r.wrong_to_wrong,
            first_answer_latency_ms=r.first_answer_latency_ms,
            score=r.score,
            rubric_selection=tuple(r.rubric_selection or ()),
        )
    return [
        engine.AttemptObs(
            attempt_id=a.id,
            student_id=a.student_id,
            time_multiplier=a.time_multiplier,
            capture_enabled=a.interaction_capture_enabled,
            marks_obtained=a.marks_obtained or 0.0,
            max_marks=a.max_marks or 0.0,
            item_order=tuple(a.item_order),
            responses=responses[a.id],
            time_used_ms=a.active_time_ms
            or client_duration.get(a.id)
            or (int((a.submitted_at - a.started_at).total_seconds() * 1000) if a.submitted_at else None),
            allowed_ms=int((a.deadline_at - a.started_at).total_seconds() * 1000),
        )
        for a in attempts
    ]


async def _course_context(db: AsyncSession, course_id: uuid.UUID) -> engine.CourseContext:
    topics = list(
        await db.scalars(
            select(Topic)
            .join(SyllabusUnit, SyllabusUnit.id == Topic.unit_id)
            .where(SyllabusUnit.course_id == course_id)
        )
    )
    ids = [t.id for t in topics]
    prereqs: dict[uuid.UUID, set[uuid.UUID]] = defaultdict(set)
    if ids:
        for edge in await db.scalars(select(TopicPrerequisite).where(TopicPrerequisite.topic_id.in_(ids))):
            prereqs[edge.topic_id].add(edge.prerequisite_topic_id)
    return engine.CourseContext(
        topic_titles={t.id: t.title for t in topics},
        prerequisites={k: frozenset(v) for k, v in prereqs.items()},
    )


async def _load_history(
    db: AsyncSession, assessment: Assessment, student_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[engine.HistoryObs]]:
    """Trustworthy earlier answers per student and topic (same class, earlier assessments; age 1 = most recent)."""
    if not student_ids:
        return {}
    earlier = list(
        await db.scalars(
            select(Assessment)
            .where(
                Assessment.offering_id == assessment.offering_id,
                Assessment.id != assessment.id,
                Assessment.status.in_([AssessmentStatus.CLOSED, AssessmentStatus.RESULTS_RELEASED]),
                Assessment.opens_at < (assessment.opens_at or datetime.now(UTC)),
            )
            .order_by(Assessment.opens_at.desc())
        )
    )
    if not earlier:
        return {}
    age = {a.id: i for i, a in enumerate(earlier, start=1)}
    rows = await db.execute(
        select(Response, Attempt, Question)
        .join(Attempt, Attempt.id == Response.attempt_id)
        .join(AssessmentItem, AssessmentItem.id == Response.item_id)
        .join(Question, Question.id == AssessmentItem.question_id)
        .where(
            Attempt.assessment_id.in_(list(age)),
            Attempt.student_id.in_(student_ids),
            Attempt.status.in_(_SUBMITTED),
        )
    )
    out: dict[uuid.UUID, list[engine.HistoryObs]] = defaultdict(list)
    for r, a, q in rows.all():
        answered = bool(r.selected_option_ids) or r.numeric_value is not None
        if not answered or r.is_correct is None:
            continue
        threshold = max(3_000, int(q.expected_time_seconds * 1000 * a.time_multiplier * 0.10))
        if a.interaction_capture_enabled and r.time_spent_ms < threshold:
            continue  # rapid guesses are not evidence of knowledge
        out[a.student_id].append(
            engine.HistoryObs(a.student_id, q.topic_id, bool(r.is_correct), age[a.assessment_id])
        )
    return out


async def _baselines(
    db: AsyncSession, assessment: Assessment, student_ids: list[uuid.UUID]
) -> dict[uuid.UUID, float]:
    """Mean time ratio of each student's earlier assessments in the same class (their personal baseline)."""
    if not student_ids:
        return {}
    earlier = select(Assessment.id).where(
        Assessment.offering_id == assessment.offering_id,
        Assessment.id != assessment.id,
        Assessment.opens_at < (assessment.opens_at or datetime.now(UTC)),
    )
    rows = await db.execute(
        select(StudentInsight.student_id, func.avg(StudentInsight.time_ratio))
        .where(
            StudentInsight.assessment_id.in_(earlier),
            StudentInsight.student_id.in_(student_ids),
            StudentInsight.time_ratio.is_not(None),
        )
        .group_by(StudentInsight.student_id)
    )
    return {sid: round(float(avg), 3) for sid, avg in rows.all() if avg is not None}


# --- Running the analysis ---------------------------------------------------------------------


async def _save_item_stats(
    db: AsyncSession, assessment_id: uuid.UUID, stats: list[engine.ItemStats], now: datetime
) -> None:
    existing = {
        s.item_id: s
        for s in await db.scalars(select(ItemStatistic).where(ItemStatistic.assessment_id == assessment_id))
    }
    for st in stats:
        row = existing.get(st.item_id) or ItemStatistic(assessment_id=assessment_id, item_id=st.item_id)
        row.responses_count = st.responses_count
        row.difficulty_index = st.difficulty_index
        row.discrimination_index = st.discrimination_index
        row.median_time_ratio = st.median_time_ratio
        row.option_distribution = st.option_distribution
        row.flags = st.flags
        row.computed_at = now
        row.engine_version = engine.ENGINE_VERSION
        db.add(row)


async def run_analysis(
    db: AsyncSession,
    actor: Actor,
    assessment_id: uuid.UUID,
    settings: Settings,
    narrator: Narrator = default_narrator,
) -> AnalysisRunResult:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    if assessment.status not in (AssessmentStatus.CLOSED, AssessmentStatus.RESULTS_RELEASED):
        raise BusinessRuleError("Close the assessment before running the analysis.")

    t = thresholds_from(settings)
    items, _ = await _load_items(db, assessment_id)
    attempts = await _load_attempts(db, assessment_id)
    student_ids = [a.student_id for a in attempts]
    baselines = await _baselines(db, assessment, student_ids)
    offering = await db.get(CourseOffering, assessment.offering_id)
    assert offering is not None
    ctx = await _course_context(db, offering.course_id)
    history = await _load_history(db, assessment, student_ids)
    analysis = engine.analyse_assessment(items, attempts, history, ctx, t=t, baselines=baselines)
    now = datetime.now(UTC)

    existing_insights = {
        i.attempt_id: i
        for i in await db.scalars(select(StudentInsight).where(StudentInsight.assessment_id == assessment_id))
    }
    for obs in attempts:
        student = analysis.students[obs.attempt_id]
        row = existing_insights.get(obs.attempt_id) or StudentInsight(
            attempt_id=obs.attempt_id, assessment_id=assessment_id, student_id=obs.student_id
        )
        row.pattern = student.pattern
        row.accuracy = student.accuracy
        row.time_ratio = student.time_ratio
        row.baseline_time_ratio = baselines.get(obs.student_id)
        row.details = student.details()
        row.summary_for_student = narrator.student_summary(student)
        row.summary_for_faculty = narrator.faculty_summary(student)
        row.engine_version = engine.ENGINE_VERSION
        row.computed_at = now
        db.add(row)  # faculty feedback on an existing row is preserved

    report = await db.scalar(select(AssessmentReport).where(AssessmentReport.assessment_id == assessment_id))
    if report is None:
        report = AssessmentReport(assessment_id=assessment_id)
    report.report = analysis.report
    report.engine_version = engine.ENGINE_VERSION
    report.computed_at = now
    db.add(report)

    await _save_item_stats(db, assessment_id, analysis.item_stats, now)

    assessment.analysed_at = now
    await db.flush()
    await record(
        db,
        actor,
        "analysis.run",
        "assessment",
        assessment_id,
        details={"attempts": len(attempts), "engine": engine.ENGINE_VERSION},
    )
    log.info("analysis_completed", assessment_id=str(assessment_id), attempts=len(attempts), items=len(items))
    return AnalysisRunResult(
        assessment_id=assessment_id,
        attempts_analysed=len(attempts),
        items_analysed=len(items),
        engine_version=engine.ENGINE_VERSION,
        computed_at=now,
    )


# --- Class level ------------------------------------------------------------------------------


async def class_insights(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, settings: Settings
) -> ClassInsights:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)

    rows = list(
        (
            await db.execute(
                select(StudentInsight, Attempt, User, StudentProfile)
                .join(Attempt, Attempt.id == StudentInsight.attempt_id)
                .join(User, User.id == StudentInsight.student_id)
                .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
                .where(StudentInsight.assessment_id == assessment_id)
            )
        ).all()
    )
    if not rows:
        raise BusinessRuleError("No analysis yet. Close the assessment and run the analysis first.")

    enrolled = await db.scalar(
        select(func.count()).where(
            Enrolment.offering_id == assessment.offering_id, Enrolment.status == EnrolmentStatus.ACTIVE
        )
    )
    pct = [
        100 * a.marks_obtained / a.max_marks
        for _, a, _, _ in rows
        if a.max_marks and a.marks_obtained is not None
    ]
    minutes = [(a.submitted_at - a.started_at).total_seconds() / 60 for _, a, _, _ in rows if a.submitted_at]

    pattern_counts: dict[str, int] = defaultdict(int)
    heat: dict[tuple[str, str], list[int]] = defaultdict(
        lambda: [0, 0, 0, 0]
    )  # correct, gradable, time, expected
    demand_totals: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for insight, _, _, _ in rows:
        pattern_counts[insight.pattern.value] += 1
        for cell in insight.details.get("topic_demand", []):
            acc = heat[(cell["label"].rsplit(" · ", 1)[0], cell["demand"])]
            acc[0] += cell["correct"]
            acc[1] += cell["gradable"]
            acc[2] += cell["time_ms"]
            acc[3] += cell["expected_ms"]
        for d in insight.details.get("demand", []):
            demand_totals[d["key"]][0] += d["correct"]
            demand_totals[d["key"]][1] += d["gradable"]

    def ratio(a: int, b: int) -> float | None:
        return round(a / b, 4) if b else None

    persistence = await _pattern_persistence(db, assessment.offering_id, [i.student_id for i, *_ in rows])
    suggestions = sorted(
        (
            MentoringSuggestion(
                student_id=u.id,
                attempt_id=a.id,
                full_name=u.full_name,
                roll_number=p.roll_number if p else None,
                pattern=i.pattern,
                marks_obtained=a.marks_obtained,
                max_marks=a.max_marks,
                evidence=list(i.details.get("evidence", []))[:3],
                persistence=persistence.get((u.id, i.pattern), 1),
            )
            for i, a, u, p in rows
            if i.pattern in _PATTERN_SEVERITY
        ),
        key=lambda s: (-s.persistence, _PATTERN_SEVERITY[s.pattern], s.full_name),
    )
    flagged = await db.scalar(
        select(func.count()).where(
            ItemStatistic.assessment_id == assessment_id,
            func.cardinality(ItemStatistic.flags) > 0,
            func.array_position(ItemStatistic.flags, "insufficient_responses").is_(None),
        )
    )
    return ClassInsights(
        assessment_id=assessment_id,
        submissions=len(rows),
        enrolled=enrolled or 0,
        average_pct=round(statistics.fmean(pct), 1) if pct else None,
        median_minutes=round(statistics.median(minutes), 1) if minutes else None,
        concept_accuracy=ratio(*demand_totals["concept"]) if "concept" in demand_totals else None,
        application_accuracy=ratio(*demand_totals["application"]) if "application" in demand_totals else None,
        pattern_counts=dict(pattern_counts),
        heatmap=[
            HeatCell(
                topic=topic,
                demand=demand,
                accuracy=ratio(v[0], v[1]),
                time_ratio=round(v[2] / v[3], 3) if v[3] else None,
                responses=v[1],
            )
            for (topic, demand), v in sorted(heat.items())
        ],
        co_attainment=engine.co_attainment(
            (i.details.get("outcomes", []) for i, *_ in rows),
            apply_rules(await rules_for(db, actor.institution_id), thresholds_from(settings)),
        ),
        flagged_items=flagged or 0,
        scatter=[
            ScatterPoint(
                student_id=u.id,
                attempt_id=a.id,
                full_name=u.full_name,
                roll_number=p.roll_number if p else None,
                accuracy=i.accuracy,
                time_ratio=i.time_ratio,
                pattern=i.pattern,
                marks_obtained=a.marks_obtained,
                max_marks=a.max_marks,
            )
            for i, a, u, p in rows
        ],
        mentoring_suggestions=suggestions,
    )


async def _pattern_persistence(
    db: AsyncSession, offering_id: uuid.UUID, student_ids: list[uuid.UUID]
) -> dict[tuple[uuid.UUID, LearningPattern], int]:
    rows = await db.execute(
        select(StudentInsight.student_id, StudentInsight.pattern, func.count())
        .join(Assessment, Assessment.id == StudentInsight.assessment_id)
        .where(Assessment.offering_id == offering_id, StudentInsight.student_id.in_(student_ids))
        .group_by(StudentInsight.student_id, StudentInsight.pattern)
    )
    return {(sid, pattern): count for sid, pattern, count in rows.all()}


async def item_statistics(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> list[ItemStatisticOut]:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    items, questions = await _load_items(db, assessment_id)
    stats = {
        s.item_id: s
        for s in await db.scalars(select(ItemStatistic).where(ItemStatistic.assessment_id == assessment_id))
    }
    if not stats:
        raise BusinessRuleError("No analysis yet. Close the assessment and run the analysis first.")
    out = []
    labels = item_labels(
        (iid, m.choice_group) for iid, m in sorted(items.items(), key=lambda kv: kv[1].number)
    )
    for iid, meta in items.items():
        s = stats.get(iid)
        if s is None:
            continue
        out.append(
            ItemStatisticOut(
                item_id=iid,
                number=meta.number,
                label=labels[iid],
                topic=meta.topic_title,
                difficulty=meta.difficulty,
                cognitive_demand=meta.cognitive_demand,
                responses_count=s.responses_count,
                difficulty_index=s.difficulty_index,
                discrimination_index=s.discrimination_index,
                median_time_ratio=s.median_time_ratio,
                option_distribution=s.option_distribution,
                flags=list(s.flags),
                stem_preview=questions[iid].stem[:160],
            )
        )
    # Flagged items first, then by item number.
    return sorted(out, key=lambda x: (not [f for f in x.flags if f != "insufficient_responses"], x.number))


async def assessment_report(db: AsyncSession, actor: Actor, assessment_id: uuid.UUID) -> AssessmentReportOut:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    row = await db.scalar(select(AssessmentReport).where(AssessmentReport.assessment_id == assessment_id))
    if row is None:
        raise BusinessRuleError("No analysis yet. Close the assessment and run the analysis first.")
    people = await db.execute(
        select(User.id, User.full_name, StudentProfile.roll_number)
        .join(Attempt, Attempt.student_id == User.id)
        .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
        .where(Attempt.assessment_id == assessment_id)
    )
    return AssessmentReportOut(
        assessment_id=assessment_id,
        engine_version=row.engine_version,
        computed_at=row.computed_at,
        report=row.report,
        students={str(uid): StudentRef(full_name=name, roll_number=roll) for uid, name, roll in people.all()},
    )


# --- AI previews (nothing is sent anywhere) ----------------------------------------------------


async def _codes(db: AsyncSession, assessment: Assessment) -> tuple[str, str]:
    offering = await db.get(CourseOffering, assessment.offering_id)
    course = await db.get(Course, offering.course_id) if offering else None
    return (course.code if course else "COURSE"), (assessment.short_code or assessment.title)


async def ai_preview_attempt(
    db: AsyncSession, actor: Actor, attempt_id: uuid.UUID, settings: Settings
) -> AiPreviewOut:
    insight, attempt, assessment = await _insight_for_attempt(db, attempt_id)
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    course_code, code = await _codes(db, assessment)
    packet = ai_packets.student_packet(
        course_code=course_code,
        assessment_code=code,
        marks=f"{attempt.marks_obtained or 0:g}/{attempt.max_marks or 0:g}",
        details=insight.details,
        pattern=insight.pattern.value,
    )
    return AiPreviewOut(**asdict(ai_service.preview(settings, packet)))


async def ai_briefing(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, settings: Settings
) -> AiBriefingOut:
    """Faculty asked for an AI-worded class briefing (one call per assessment, cached by its findings)."""
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    row = await db.scalar(select(AssessmentReport).where(AssessmentReport.assessment_id == assessment_id))
    if row is None:
        raise BusinessRuleError("No analysis yet. Close the assessment and run the analysis first.")
    if settings.ai_provider == "disabled":
        return AiBriefingOut(
            available=False, note="AI is turned off. The teaching plan above is the deterministic one."
        )
    course_code, code = await _codes(db, assessment)
    packet = ai_packets.class_packet(course_code=course_code, assessment_code=code, report=row.report)
    worded = await ai_service.narrate(
        db, settings, institution_id=actor.institution_id, subject_id=assessment.id, packet=packet
    )
    if not worded:
        return AiBriefingOut(
            available=False,
            model=settings.ai_model,
            note="The AI briefing isn't available right now (over budget, unreachable, or it didn't pass the "
            "checks). The teaching plan above is unaffected.",
        )
    return AiBriefingOut(
        available=True,
        briefing=str(worded["briefing"]),
        plan=[
            {"move": str(p.get("move", "")), "text": str(p.get("text", ""))}
            for p in worded.get("plan", [])
            if isinstance(p, dict)
        ],
        model=settings.ai_model,
        note="Worded by the AI model from this class's findings only (no names), and checked against them.",
    )


async def ai_preview_assessment(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, settings: Settings
) -> AiPreviewOut:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    row = await db.scalar(select(AssessmentReport).where(AssessmentReport.assessment_id == assessment_id))
    if row is None:
        raise BusinessRuleError("No analysis yet. Close the assessment and run the analysis first.")
    course_code, code = await _codes(db, assessment)
    packet = ai_packets.class_packet(course_code=course_code, assessment_code=code, report=row.report)
    out = ai_service.preview(settings, packet)
    students = int(row.report.get("students") or 0)
    # Typical student packet size from this assessment's insights, for a whole-assessment estimate.
    sample = await db.scalar(
        select(StudentInsight).where(StudentInsight.assessment_id == assessment_id).limit(1)
    )
    student_tokens = 0
    if sample is not None:
        sp = ai_packets.student_packet(
            course_code=course_code,
            assessment_code=code,
            marks="0/0",
            details=sample.details,
            pattern=sample.pattern.value,
        )
        student_tokens = ai_packets.estimate_tokens(ai_prompts.STUDENT_SYSTEM + ai_packets.canonical(sp))
    per_student = student_tokens + settings.ai_max_output_tokens
    total = out.system_tokens + out.packet_tokens + out.max_output_tokens + students * per_student
    cost = (
        (out.system_tokens + out.packet_tokens + students * student_tokens) * settings.ai_input_cost_per_mtok
        + (out.max_output_tokens + students * settings.ai_max_output_tokens)
        * settings.ai_output_cost_per_mtok
    ) / 1_000_000
    return AiPreviewOut(
        **asdict(out),
        assessment_estimate={
            "students": students,
            "calls": 1 + students,
            "tokens_per_student": per_student,
            "total_tokens": total,
            "total_cost": round(cost, 4),
            "note": "Student narratives are generated only when a student opens feedback, then cached.",
        },
    )


# --- Student level ----------------------------------------------------------------------------


async def _insight_for_attempt(
    db: AsyncSession, attempt_id: uuid.UUID
) -> tuple[StudentInsight, Attempt, Assessment]:
    insight = await db.scalar(select(StudentInsight).where(StudentInsight.attempt_id == attempt_id))
    if insight is None:
        raise NotFoundError("No insight for this attempt yet.")
    attempt = await db.get(Attempt, attempt_id)
    assessment = await db.get(Assessment, insight.assessment_id)
    assert attempt is not None and assessment is not None
    return insight, attempt, assessment


async def faculty_insight(db: AsyncSession, actor: Actor, attempt_id: uuid.UUID) -> FacultyInsightOut:
    insight, _, assessment = await _insight_for_attempt(db, attempt_id)
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    await record(
        db,
        actor,
        "insight.viewed",
        "student_insight",
        insight.id,
        details={"student_id": str(insight.student_id)},
    )
    return FacultyInsightOut.model_validate(insight)


async def student_insight(
    db: AsyncSession, actor: Actor, attempt_id: uuid.UUID, settings: Settings | None = None
) -> StudentInsightOut:
    insight, attempt, assessment = await _insight_for_attempt(db, attempt_id)
    if attempt.student_id != actor.id:
        raise NotFoundError("No insight for this attempt yet.")
    policy = assessment.insight_release_policy
    if policy == InsightReleasePolicy.NEVER or (
        policy == InsightReleasePolicy.AFTER_RESULTS
        and assessment.status != AssessmentStatus.RESULTS_RELEASED
    ):
        raise PermissionDeniedError("Your feedback will be available once your faculty releases results.")
    signals = ["Accuracy per question", "Topic and course outcome of each question"]
    if attempt.interaction_capture_enabled:
        signals += ["Time on each question vs expected time", "Revisits", "Answer changes"]
    if insight.details.get("confidence") and any(insight.details["confidence"].values()):
        signals.append("Your confidence ratings")
    if insight.baseline_time_ratio is not None:
        signals.append("Your own earlier assessments in this course")
    d = insight.details
    student_findings = [
        {k: f[k] for k in ("id", "code", "severity", "impact_marks", "items", "positive", "topic")}
        | {"text": f["student_text"], "action": f["student_action"]}
        for f in d.get("findings", [])
        if "student" in f.get("audience", []) and f.get("student_text")
    ]
    calibration = d.get("calibration") or {}
    pacing = d.get("pacing") or {}
    summary, source = insight.summary_for_student, "template"
    if settings is not None and settings.ai_provider != "disabled":
        # Worded by the AI model from the anonymised findings packet the first time it's opened, then cached;
        # used only if it passes the guard, otherwise the deterministic wording stays.
        course_code, code = await _codes(db, assessment)
        packet = ai_packets.student_packet(
            course_code=course_code,
            assessment_code=code,
            marks=f"{attempt.marks_obtained or 0:g}/{attempt.max_marks or 0:g}",
            details=d,
            pattern=insight.pattern.value,
        )
        worded = await ai_service.narrate(
            db, settings, institution_id=actor.institution_id, subject_id=attempt.id, packet=packet
        )
        if worded:
            summary, source = str(worded["summary"]), "ai"
            better = {
                str(a["finding"]): str(a["text"]) for a in worded.get("actions", []) if isinstance(a, dict)
            }
            for f in student_findings:
                if f["id"] in better:
                    f["action"] = better[f["id"]]
    return StudentInsightOut(
        summary_source=source,
        id=insight.id,
        attempt_id=attempt_id,
        assessment_id=insight.assessment_id,
        pattern=insight.pattern,
        accuracy=insight.accuracy,
        time_ratio=insight.time_ratio,
        summary=summary,
        strengths=d.get("strengths", []),
        focus_areas=d.get("focus_areas", []),
        topics=d.get("topics", []),
        confidence=d.get("confidence", {}),
        item_path=d.get("item_path", []),
        signals_used=signals,
        computed_at=insight.computed_at,
        marks_impact=d.get("marks_impact"),
        actions=student_findings,
        habits={
            "calibration": {
                k: calibration.get(k)
                for k in ("label", "rated", "accuracy_when_sure", "accuracy_when_unsure")
            }
            if calibration
            else None,
            "changes": {
                k: (d.get("changes") or {}).get(k) for k in ("wrong_to_right", "right_to_wrong", "net_marks")
            },
            "pacing": {
                "time_trouble": pacing.get("time_trouble"),
                "unreached": len(pacing.get("unreached_items") or []),
                "rushed": len(pacing.get("rushed_items") or []),
                "time_used": pacing.get("time_used"),
            }
            if pacing.get("available")
            else None,
            # An uncertain drop (fatigue vs a topic gap) is for faculty to weigh, not for the student.
            "stamina_drop": bool(
                (d.get("stamina") or {}).get("decline") and not (d.get("stamina") or {}).get("ambiguous")
            ),
        },
        misconceptions=[
            {k: m[k] for k in ("tag", "hits", "exposures", "items", "topics")}
            for m in d.get("misconceptions", [])
        ],
        mastery=[
            {k: m[k] for k in ("topic", "label", "mean", "lower", "upper", "evidence", "trend", "now")}
            for m in d.get("mastery", [])
        ],
        root_causes=[{k: rc[k] for k in ("root", "dependents")} for rc in d.get("root_causes", [])],
        effort={
            k: (d.get("effort") or {}).get(k) for k in ("low_effort", "rapid", "answered", "capture_enabled")
        },
    )


async def record_feedback(
    db: AsyncSession, actor: Actor, insight_id: uuid.UUID, feedback: InsightFeedback
) -> None:
    insight = await db.get(StudentInsight, insight_id)
    if insight is None:
        raise NotFoundError("Insight not found.")
    assessment = await db.get(Assessment, insight.assessment_id)
    assert assessment is not None
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    insight.faculty_feedback = feedback
    insight.faculty_feedback_by = actor.id
    insight.faculty_feedback_at = datetime.now(UTC)
    await record(
        db, actor, "insight.feedback", "student_insight", insight.id, details={"feedback": feedback.value}
    )


async def student_flag_inaccurate(db: AsyncSession, actor: Actor, insight_id: uuid.UUID) -> None:
    insight = await db.get(StudentInsight, insight_id)
    if insight is None or insight.student_id != actor.id:
        raise NotFoundError("Insight not found.")
    insight.student_flagged_inaccurate = True
    await record(db, actor, "insight.flagged_by_student", "student_insight", insight.id)


async def student_progress(
    db: AsyncSession, actor: Actor, student_id: uuid.UUID, offering_id: uuid.UUID
) -> StudentProgress:
    if actor.is_student:
        if student_id != actor.id:
            raise NotFoundError("Student not found.")
        await access.get_offering_for_actor(db, actor, offering_id)
    else:
        await access.ensure_teaches_offering(db, actor, offering_id)
    rows = await db.execute(
        select(Assessment, Attempt, StudentInsight)
        .join(Attempt, (Attempt.assessment_id == Assessment.id) & (Attempt.student_id == student_id))
        .outerjoin(StudentInsight, StudentInsight.attempt_id == Attempt.id)
        .where(Assessment.offering_id == offering_id, Attempt.status.in_(_SUBMITTED))
        .order_by(Assessment.opens_at.nulls_last(), Attempt.attempt_number)
    )
    points = []
    for assessment, attempt, insight in rows.all():
        visible = not actor.is_student or assessment.status == AssessmentStatus.RESULTS_RELEASED
        if not visible:
            continue
        points.append(
            ProgressPoint(
                assessment_id=assessment.id,
                attempt_id=attempt.id,
                title=assessment.title,
                short_code=assessment.short_code,
                opens_at=assessment.opens_at,
                percentage=round(100 * attempt.marks_obtained / attempt.max_marks, 1)
                if attempt.max_marks and attempt.marks_obtained is not None
                else None,
                accuracy=insight.accuracy if insight else None,
                time_ratio=insight.time_ratio if insight else None,
                pattern=insight.pattern if insight else None,
                topics=insight.details.get("topics", []) if insight else [],
            )
        )
    return StudentProgress(student_id=student_id, offering_id=offering_id, points=points)


async def attempt_replay(db: AsyncSession, actor: Actor, attempt_id: uuid.UUID) -> AttemptReplay:
    attempt = await db.get(Attempt, attempt_id)
    if attempt is None:
        raise NotFoundError("Attempt not found.")
    assessment = await db.get(Assessment, attempt.assessment_id)
    assert assessment is not None
    await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    if attempt.submitted_at is None:
        raise BusinessRuleError("The attempt has not been submitted yet.")

    number_of = {iid: n for n, iid in enumerate(attempt.item_order, start=1)}
    items, _ = await _load_items(db, assessment.id)
    label_of = item_labels((iid, items[iid].choice_group) for iid in attempt.item_order if iid in items)
    correctness = {
        r.item_id: r.is_correct
        for r in await db.scalars(select(Response).where(Response.attempt_id == attempt_id))
    }
    events = list(
        await db.scalars(
            select(InteractionEvent)
            .where(InteractionEvent.attempt_id == attempt_id)
            .order_by(InteractionEvent.sequence_no)
        )
    )
    total_ms = int((attempt.submitted_at - attempt.started_at).total_seconds() * 1000)
    segments: list[ReplaySegment] = []
    visits: dict[uuid.UUID, int] = defaultdict(int)
    current: dict[str, Any] | None = None

    def close(end: int) -> None:
        if current is not None:
            segments.append(ReplaySegment(**current, end_ms=max(end, current["start_ms"])))

    for ev in events:
        if ev.event_type == InteractionEventType.ITEM_VIEW and ev.item_id:
            close(ev.client_offset_ms)
            visits[ev.item_id] += 1
            current = {
                "number": number_of.get(ev.item_id, 0),
                "label": label_of.get(ev.item_id, ""),
                "paper_number": items[ev.item_id].number,
                "item_id": ev.item_id,
                "start_ms": ev.client_offset_ms,
                "is_revisit": visits[ev.item_id] > 1,
                "answer_changed": False,
                "flagged": False,
                "is_correct": correctness.get(ev.item_id),
                "expected_ms": int(items[ev.item_id].expected_time_seconds * 1000 * attempt.time_multiplier),
            }
        elif current is not None and ev.item_id == current["item_id"]:
            if ev.event_type == InteractionEventType.ANSWER_CHANGE:
                current["answer_changed"] = True
            elif ev.event_type == InteractionEventType.FLAG:
                current["flagged"] = True
        if ev.event_type == InteractionEventType.SUBMIT:
            close(ev.client_offset_ms)
            current = None
    close(total_ms)
    await record(db, actor, "attempt.replay_viewed", "attempt", attempt_id)
    # Captured once, removed by the retention policy: say so rather than showing an empty timeline.
    archived = attempt.interaction_capture_enabled and not events and attempt.active_time_ms is not None
    return AttemptReplay(attempt_id=attempt_id, total_ms=total_ms, segments=segments, archived=archived)


# --- Mentoring notes --------------------------------------------------------------------------


async def add_note(
    db: AsyncSession, actor: Actor, student_id: uuid.UUID, body: str, offering_id: uuid.UUID | None
) -> MentoringNote:
    student = await db.get(User, student_id)
    if student is None or student.institution_id != actor.institution_id:
        raise NotFoundError("Student not found.")
    if offering_id is not None:
        await access.ensure_teaches_offering(db, actor, offering_id)
    note = MentoringNote(author_id=actor.id, student_id=student_id, offering_id=offering_id, body=body)
    db.add(note)
    await db.flush()
    await record(db, actor, "mentoring_note.created", "mentoring_note", note.id)
    return note


async def list_notes(db: AsyncSession, actor: Actor, student_id: uuid.UUID) -> list[MentoringNote]:
    rows = await db.scalars(
        select(MentoringNote)
        .where(MentoringNote.student_id == student_id, MentoringNote.author_id == actor.id)
        .order_by(MentoringNote.created_at.desc())
    )
    return list(rows)
