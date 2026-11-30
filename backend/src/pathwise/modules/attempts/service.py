"""Assessment delivery: start/resume, save answers, ingest interaction events, submit and grade."""

from __future__ import annotations

import random
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, NotFoundError, PermissionDeniedError
from pathwise.core.logging import get_logger
from pathwise.modules.academics import access
from pathwise.modules.academics.models import Course, CourseOffering, Enrolment, EnrolmentStatus
from pathwise.modules.academics.service import active_time_multiplier
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentDelivery,
    AssessmentItem,
    AssessmentStatus,
)
from pathwise.modules.assessments.numbering import item_labels
from pathwise.modules.attempts import revaluation
from pathwise.modules.attempts.aggregation import EventRecord, aggregate
from pathwise.modules.attempts.grading import (
    GradeResult,
    choice_totals,
    classify_trajectory,
    grade,
    has_answer,
)
from pathwise.modules.attempts.models import Attempt, AttemptStatus, InteractionEvent, Response
from pathwise.modules.attempts.schemas import (
    AttemptPaper,
    AttemptResult,
    EventBatchResult,
    EventIn,
    ItemResult,
    MyAssessment,
    PaperItem,
    PaperOption,
    ResponseIn,
    RubricFeedback,
    SavedResponse,
    SubmissionReceipt,
)
from pathwise.modules.audit.service import record
from pathwise.modules.identity import sessions
from pathwise.modules.identity.models import Institution
from pathwise.modules.privacy import service as privacy
from pathwise.modules.privacy.models import ConsentPurpose
from pathwise.modules.question_bank.models import OPTION_TYPES, WRITTEN_TYPES, Question, QuestionType

log = get_logger(__name__)

SUBMISSION_GRACE = timedelta(seconds=30)  # network latency allowance after the deadline
_rng = random.SystemRandom()


def _now() -> datetime:
    return datetime.now(UTC)


async def _load_owned_attempt(db: AsyncSession, actor: Actor, attempt_id: uuid.UUID) -> Attempt:
    attempt = await db.get(Attempt, attempt_id)
    if attempt is None or attempt.student_id != actor.id:
        raise NotFoundError("Attempt not found.")
    return attempt


async def _paper_questions(
    db: AsyncSession, assessment_id: uuid.UUID
) -> dict[uuid.UUID, tuple[AssessmentItem, Question]]:
    rows = await db.execute(
        select(AssessmentItem, Question)
        .join(Question, Question.id == AssessmentItem.question_id)
        .where(AssessmentItem.assessment_id == assessment_id)
    )
    return {item.id: (item, q) for item, q in rows.all()}


async def list_my_assessments(db: AsyncSession, actor: Actor) -> list[MyAssessment]:
    rows = await db.execute(
        select(Assessment, Course.code)
        .join(CourseOffering, CourseOffering.id == Assessment.offering_id)
        .join(Course, Course.id == CourseOffering.course_id)
        .join(Enrolment, Enrolment.offering_id == CourseOffering.id)
        .where(
            Enrolment.student_id == actor.id,
            Enrolment.status == EnrolmentStatus.ACTIVE,
            Assessment.status != AssessmentStatus.DRAFT,
        )
        .order_by(Assessment.opens_at.desc().nulls_last())
    )
    now = _now()
    result: list[MyAssessment] = []
    for assessment, course_code in rows.all():
        attempts = list(
            await db.scalars(
                select(Attempt)
                .where(Attempt.assessment_id == assessment.id, Attempt.student_id == actor.id)
                .order_by(Attempt.attempt_number.desc())
            )
        )
        latest = attempts[0] if attempts else None
        in_window = (
            assessment.delivery == AssessmentDelivery.ONLINE
            and assessment.status == AssessmentStatus.PUBLISHED
            and (assessment.opens_at is None or assessment.opens_at <= now)
            and (assessment.closes_at is None or now < assessment.closes_at)
        )
        can_start = in_window and (
            (latest is not None and latest.status == AttemptStatus.IN_PROGRESS)
            or len(attempts) < assessment.max_attempts
        )
        result.append(
            MyAssessment(
                assessment_id=assessment.id,
                offering_id=assessment.offering_id,
                course_code=course_code,
                title=assessment.title,
                short_code=assessment.short_code,
                assessment_type=assessment.assessment_type,
                status=assessment.status,
                duration_minutes=assessment.duration_minutes,
                opens_at=assessment.opens_at,
                closes_at=assessment.closes_at,
                attempts_used=len(attempts),
                max_attempts=assessment.max_attempts,
                latest_attempt_id=latest.id if latest else None,
                latest_attempt_status=latest.status if latest else None,
                can_start=can_start,
                delivery=assessment.delivery,
            )
        )
    return result


async def start_attempt(
    db: AsyncSession, actor: Actor, assessment_id: uuid.UUID, *, capture_consent: bool
) -> AttemptPaper:
    assessment = await db.get(Assessment, assessment_id)
    if assessment is None:
        raise NotFoundError("Assessment not found.")
    await access.get_offering_for_actor(db, actor, assessment.offering_id)  # enrolment check
    now = _now()
    if assessment.delivery == AssessmentDelivery.PAPER:
        raise BusinessRuleError(
            "This test is written on paper. Your marks appear here once your faculty enters them."
        )
    if assessment.status != AssessmentStatus.PUBLISHED:
        raise BusinessRuleError("This assessment is not open.")
    if assessment.opens_at and now < assessment.opens_at:
        raise BusinessRuleError("This assessment has not opened yet.")
    if assessment.closes_at and now >= assessment.closes_at:
        raise BusinessRuleError("This assessment has closed.")

    existing = list(
        await db.scalars(
            select(Attempt)
            .where(Attempt.assessment_id == assessment_id, Attempt.student_id == actor.id)
            .order_by(Attempt.attempt_number.desc())
        )
    )
    if existing and existing[0].status == AttemptStatus.IN_PROGRESS:
        return await get_paper(db, actor, existing[0].id)  # resume
    if len(existing) >= assessment.max_attempts:
        raise BusinessRuleError("You have used all attempts for this assessment.")

    consent_id = None
    if capture_consent:
        consent_id = (await privacy.grant(db, actor, ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE)).id
    else:
        active = await privacy.active_consent(db, actor.id, ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE)
        if active is not None:
            await privacy.withdraw(db, actor, ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE)

    multiplier = await active_time_multiplier(db, actor.id, now.date())
    duration = timedelta(minutes=assessment.duration_minutes * multiplier)
    deadline = now + duration
    if assessment.closes_at is not None:
        # PwD students keep their extra time even if they start close to the closing time.
        latest_allowed = assessment.closes_at + timedelta(
            minutes=assessment.duration_minutes * (multiplier - 1)
        )
        deadline = min(deadline, latest_allowed)

    paper = await _paper_questions(db, assessment_id)
    item_ids = sorted(paper, key=lambda iid: paper[iid][0].position)
    if assessment.shuffle_items:
        item_ids = shuffle_keeping_choices(
            item_ids, {iid: paper[iid][0].choice_group for iid in item_ids}, _rng
        )
    option_order: dict[str, list[str]] = {}
    for iid in item_ids:
        _, q = paper[iid]
        labels = [o.label for o in q.options]
        if assessment.shuffle_options and q.question_type in OPTION_TYPES:
            _rng.shuffle(labels)
        option_order[str(iid)] = labels

    attempt = Attempt(
        assessment_id=assessment_id,
        student_id=actor.id,
        consent_id=consent_id,
        interaction_capture_enabled=capture_consent,
        attempt_number=len(existing) + 1,
        started_at=now,
        deadline_at=deadline,
        time_multiplier=multiplier,
        item_order=item_ids,
        option_order=option_order,
    )
    db.add(attempt)
    await db.flush()
    await record(
        db,
        actor,
        "attempt.started",
        "attempt",
        attempt.id,
        details={"assessment_id": str(assessment_id), "capture": capture_consent, "multiplier": multiplier},
    )
    log.info("attempt_started", attempt_id=str(attempt.id), capture=capture_consent)
    return await get_paper(db, actor, attempt.id)


def shuffle_keeping_choices(
    item_ids: list[uuid.UUID], groups: dict[uuid.UUID, str | None], rng: random.Random
) -> list[uuid.UUID]:
    """Shuffle a paper, but keep an internal choice's alternatives together and in order (5(a) then 5(b)).

    The group moves as one block, placed where its first alternative was drawn.
    """
    blocks: dict[str, list[uuid.UUID]] = {}
    units: list[list[uuid.UUID]] = []
    for iid in item_ids:
        group = groups.get(iid)
        if group and group in blocks:
            blocks[group].append(iid)
            continue
        unit = [iid]
        if group:
            blocks[group] = unit
        units.append(unit)
    rng.shuffle(units)
    return [iid for unit in units for iid in unit]


async def get_paper(db: AsyncSession, actor: Actor, attempt_id: uuid.UUID) -> AttemptPaper:
    attempt = await _load_owned_attempt(db, actor, attempt_id)
    if attempt.status == AttemptStatus.IN_PROGRESS:
        # However long the test (3 h, plus PwD time), this device stays signed in until it ends.
        await sessions.hold_until(db, actor.session_id, attempt.deadline_at)
    assessment = await db.get(Assessment, attempt.assessment_id)
    assert assessment is not None
    paper = await _paper_questions(db, attempt.assessment_id)
    responses = list(await db.scalars(select(Response).where(Response.attempt_id == attempt.id)))

    items: list[PaperItem] = []
    labels = item_labels((iid, paper[iid][0].choice_group) for iid in attempt.item_order)
    for number, iid in enumerate(attempt.item_order, start=1):
        item, q = paper[iid]
        by_label = {o.label: o for o in q.options}
        order = attempt.option_order.get(str(iid), list(by_label))
        items.append(
            PaperItem(
                item_id=iid,
                number=number,
                label=labels[iid],
                question_type=q.question_type,
                stem=q.stem,
                marks=item.marks,
                negative_marks=item.negative_marks,
                word_limit=q.word_limit,
                partial_credit=assessment.multi_correct_partial and q.question_type == QuestionType.MCQ_MULTI,
                answer_unit=q.answer_unit,
                # Options are relabelled A, B, C… in display order so shuffling stays invisible.
                options=[
                    PaperOption(id=by_label[lbl].id, label=chr(ord("A") + i), body=by_label[lbl].body)
                    for i, lbl in enumerate(order)
                ],
            )
        )
    return AttemptPaper(
        attempt_id=attempt.id,
        assessment_id=assessment.id,
        assessment_title=assessment.title,
        status=attempt.status,
        started_at=attempt.started_at,
        deadline_at=attempt.deadline_at,
        server_time=_now(),
        time_multiplier=attempt.time_multiplier,
        interaction_capture_enabled=attempt.interaction_capture_enabled,
        allow_back_navigation=assessment.allow_back_navigation,
        confidence_rating_enabled=assessment.confidence_rating_enabled,
        items=items,
        responses=[
            SavedResponse(
                item_id=r.item_id,
                selected_option_ids=r.selected_option_ids or [],
                numeric_value=r.numeric_value,
                text_value=r.text_value,
                confidence=r.confidence,
                flagged=r.flagged,
            )
            for r in responses
        ],
    )


def _ensure_writable(attempt: Attempt) -> None:
    if attempt.status != AttemptStatus.IN_PROGRESS:
        raise BusinessRuleError("This attempt has already been submitted.")
    if _now() > attempt.deadline_at + SUBMISSION_GRACE:
        raise BusinessRuleError("Time is up for this attempt.")


def add_writing(total: dict[str, int] | None, increment: dict[str, int]) -> dict[str, int]:
    """Running writing record: counts add up; the largest paste is the largest seen."""
    base = total or {}
    out = {
        k: int(base.get(k, 0)) + int(increment.get(k, 0)) for k in ("typed", "pasted", "deleted", "pastes")
    }
    out["largest_paste"] = max(int(base.get("largest_paste", 0)), int(increment.get("largest_paste", 0)))
    return out


async def save_response(
    db: AsyncSession, actor: Actor, attempt_id: uuid.UUID, item_id: uuid.UUID, data: ResponseIn
) -> SavedResponse:
    attempt = await _load_owned_attempt(db, actor, attempt_id)
    _ensure_writable(attempt)
    if item_id not in attempt.item_order:
        raise NotFoundError("Question not found in this attempt.")
    paper = await _paper_questions(db, attempt.assessment_id)
    _, q = paper[item_id]

    valid_options = {o.id for o in q.options}
    if any(oid not in valid_options for oid in data.selected_option_ids):
        raise BusinessRuleError("Selected option does not belong to this question.")
    if q.question_type == QuestionType.MCQ_SINGLE and len(data.selected_option_ids) > 1:
        raise BusinessRuleError("Select only one option for this question.")
    if q.question_type not in OPTION_TYPES and data.selected_option_ids:
        raise BusinessRuleError("This question does not have options.")
    if q.question_type != QuestionType.NUMERIC and data.numeric_value is not None:
        raise BusinessRuleError("This question does not take a numeric answer.")

    response = await db.scalar(
        select(Response).where(Response.attempt_id == attempt.id, Response.item_id == item_id)
    )
    if response is None:
        response = Response(attempt_id=attempt.id, item_id=item_id)
        db.add(response)
    response.selected_option_ids = list(data.selected_option_ids)
    response.numeric_value = data.numeric_value
    response.text_value = data.text_value
    response.confidence = data.confidence
    response.flagged = data.flagged
    # How the written answer got into the box (counts only), kept only with interaction-capture consent.
    # The page sends increments since its last save; adding them up survives a reload or a device change.
    if data.writing is not None and attempt.interaction_capture_enabled and q.question_type in WRITTEN_TYPES:
        response.writing = add_writing(response.writing, data.writing.model_dump())
    await db.flush()
    return SavedResponse(
        item_id=item_id,
        selected_option_ids=response.selected_option_ids,
        numeric_value=response.numeric_value,
        text_value=response.text_value,
        confidence=response.confidence,
        flagged=response.flagged,
    )


async def ingest_events(
    db: AsyncSession, actor: Actor, attempt_id: uuid.UUID, events: list[EventIn]
) -> EventBatchResult:
    attempt = await _load_owned_attempt(db, actor, attempt_id)
    if not attempt.interaction_capture_enabled:
        # Respect the student's choice: acknowledge but store nothing.
        return EventBatchResult(accepted=0, duplicates=0, capture_enabled=False)
    if attempt.status != AttemptStatus.IN_PROGRESS:
        raise BusinessRuleError("This attempt has already been submitted.")
    allowed_items = set(attempt.item_order)
    if any(e.item_id is not None and e.item_id not in allowed_items for e in events):
        raise BusinessRuleError("Event refers to a question that is not part of this attempt.")

    # The device is stored once on the attempt; an event carries it only when it changes (the student
    # resumed on another phone or laptop), which keeps the event log small without losing that fact.
    device_changed = actor.user_agent != attempt.client_info
    if device_changed:
        attempt.client_info = actor.user_agent
    rows = [
        {
            "attempt_id": attempt.id,
            "item_id": e.item_id,
            "sequence_no": e.sequence_no,
            "event_type": e.event_type.value,
            "client_offset_ms": e.client_offset_ms,
            "payload": e.payload,
            "client_info": actor.user_agent if device_changed and i == 0 else None,
        }
        for i, e in enumerate(events)
    ]
    stmt = (
        insert(InteractionEvent)
        .values(rows)
        .on_conflict_do_nothing(index_elements=["attempt_id", "sequence_no"])
        .returning(InteractionEvent.id)
    )
    inserted = len((await db.execute(stmt)).all())
    return EventBatchResult(accepted=inserted, duplicates=len(rows) - inserted, capture_enabled=True)


def _state_of(response: Response) -> dict[str, Any] | None:
    if response.selected_option_ids:
        return {"option_ids": [str(o) for o in response.selected_option_ids]}
    if response.numeric_value is not None:
        return {"value": response.numeric_value}
    return None


def _normalise_state(state: dict[str, Any]) -> tuple[Any, ...]:
    if state.get("cleared"):
        return ("cleared",)
    if "option_ids" in state:
        return ("options", tuple(sorted(str(o) for o in state["option_ids"])))
    try:
        return ("value", round(float(state.get("value")), 9))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return ("unknown",)


def _grade_state(q: Question, marks: float, state: dict[str, Any]) -> bool | None:
    """Correctness of one intermediate answer state from an event payload (None if cleared/ungradable)."""
    if state.get("cleared"):
        return None
    try:
        selected = [uuid.UUID(str(o)) for o in state.get("option_ids", [])]
        value = float(state["value"]) if state.get("value") not in (None, "") else None
    except (ValueError, TypeError):
        return None
    result = grade(
        question_type=q.question_type,
        marks=marks,
        correct_option_ids={o.id for o in q.options if o.is_correct},
        selected_option_ids=selected,
        numeric_answer=q.numeric_answer,
        numeric_tolerance=q.numeric_tolerance,
        numeric_value=value,
        text_value=None,
        option_count=len(q.options),
    )
    return result.is_correct if result.answered else None


def grade_item(q: Question, item: AssessmentItem, assessment: Assessment, response: Response) -> GradeResult:
    """Grade a saved answer with the paper's marking scheme (negative marks, partial credit)."""
    return grade(
        question_type=q.question_type,
        marks=item.marks,
        correct_option_ids={o.id for o in q.options if o.is_correct},
        selected_option_ids=response.selected_option_ids,
        numeric_answer=q.numeric_answer,
        numeric_tolerance=q.numeric_tolerance,
        numeric_value=response.numeric_value,
        text_value=response.text_value,
        negative_marks=item.negative_marks,
        partial_multi=assessment.multi_correct_partial,
        option_count=len(q.options),
        accepted_answers=tuple(q.accepted_answers or ()),
    )


async def _finalise(
    db: AsyncSession, attempt: Attempt, *, submitted_at: datetime, status: AttemptStatus
) -> int:
    """Grade every item and derive behaviour aggregates. Returns the number of answered items."""
    paper = await _paper_questions(db, attempt.assessment_id)
    responses = {
        r.item_id: r for r in await db.scalars(select(Response).where(Response.attempt_id == attempt.id))
    }
    end_offset_ms = int((submitted_at - attempt.started_at).total_seconds() * 1000)
    behaviour = {}
    if attempt.interaction_capture_enabled:
        events = await db.scalars(
            select(InteractionEvent)
            .where(InteractionEvent.attempt_id == attempt.id)
            .order_by(InteractionEvent.sequence_no)
        )
        recorded = list(events)
        attempt.active_time_ms = max((e.client_offset_ms for e in recorded), default=None)
        behaviour = aggregate(
            (
                EventRecord(e.sequence_no, e.event_type, e.item_id, e.client_offset_ms, e.payload or {})
                for e in recorded
            ),
            end_offset_ms=end_offset_ms,
            # No single view can last longer than the student's allowed time (incl. PwD compensatory time).
            max_dwell_ms=int((attempt.deadline_at - attempt.started_at).total_seconds() * 1000),
        )

    assessment = await db.get(Assessment, attempt.assessment_id)
    assert assessment is not None
    pending, answered = 0, 0
    totals: list[tuple[float, float | None, str | None]] = []
    for iid in attempt.item_order:
        item, q = paper[iid]
        response = responses.get(iid)
        if response is None:
            response = Response(attempt_id=attempt.id, item_id=iid, selected_option_ids=[])
            db.add(response)
        result = grade_item(q, item, assessment, response)
        response.is_correct = result.is_correct
        response.marks_awarded = result.marks_awarded
        response.score = result.score
        if b := behaviour.get(iid):
            response.time_spent_ms = b.time_spent_ms
            response.visit_count = b.visit_count
            response.change_count = b.change_count
            response.first_answered_at_ms = b.first_answered_at_ms
            response.first_answer_latency_ms = b.first_answer_latency_ms
            states = list(b.answer_states)
            final_state = _state_of(response)
            # The saved answer is authoritative; add it only if the event log didn't already end on it.
            if final_state and (not states or _normalise_state(states[-1]) != _normalise_state(final_state)):
                states.append(final_state)
            trajectory = classify_trajectory([_grade_state(q, item.marks, st) for st in states])
            response.initial_is_correct = trajectory.initial_is_correct
            response.wrong_to_right = trajectory.wrong_to_right
            response.right_to_wrong = trajectory.right_to_wrong
            response.wrong_to_wrong = trajectory.wrong_to_wrong
        answered += result.answered
        if result.is_correct is None:
            pending += 1
        totals.append(
            (
                item.marks,
                result.marks_awarded if result.answered and result.is_correct is not None else None,
                item.choice_group,
            )
        )

    marks_obtained, max_marks = choice_totals(totals)
    attempt.status = status
    attempt.submitted_at = submitted_at
    attempt.marks_obtained = marks_obtained
    attempt.max_marks = max_marks
    attempt.pending_manual_evaluation = pending
    await db.flush()
    return answered


async def submit(db: AsyncSession, actor: Actor, attempt_id: uuid.UUID) -> SubmissionReceipt:
    attempt = await _load_owned_attempt(db, actor, attempt_id)
    if attempt.status != AttemptStatus.IN_PROGRESS:
        raise BusinessRuleError("This attempt has already been submitted.")
    now = _now()
    late = now > attempt.deadline_at + SUBMISSION_GRACE
    submitted_at = min(now, attempt.deadline_at) if late else now
    status = AttemptStatus.AUTO_SUBMITTED if late else AttemptStatus.SUBMITTED
    answered = await _finalise(db, attempt, submitted_at=submitted_at, status=status)
    await record(db, actor, "attempt.submitted", "attempt", attempt.id, details={"status": status.value})
    log.info("attempt_submitted", attempt_id=str(attempt.id), status=status.value, answered=answered)
    return SubmissionReceipt(
        attempt_id=attempt.id,
        status=status,
        submitted_at=submitted_at,
        answered=answered,
        total_items=len(attempt.item_order),
        message="Submitted successfully. Your marks and feedback will appear once your faculty releases results.",
    )


async def finalise_open_attempts(db: AsyncSession, assessment_id: uuid.UUID) -> int:
    """Auto-submit attempts still in progress (called when an assessment is closed)."""
    attempts = list(
        await db.scalars(
            select(Attempt).where(
                Attempt.assessment_id == assessment_id, Attempt.status == AttemptStatus.IN_PROGRESS
            )
        )
    )
    now = _now()
    for attempt in attempts:
        await _finalise(
            db, attempt, submitted_at=min(now, attempt.deadline_at), status=AttemptStatus.AUTO_SUBMITTED
        )
    if attempts:
        log.info("attempts_auto_submitted", assessment_id=str(assessment_id), count=len(attempts))
    return len(attempts)


async def get_result(db: AsyncSession, actor: Actor, attempt_id: uuid.UUID) -> AttemptResult:
    attempt = await db.get(Attempt, attempt_id)
    if attempt is None:
        raise NotFoundError("Attempt not found.")
    assessment = await db.get(Assessment, attempt.assessment_id)
    assert assessment is not None
    if actor.is_student:
        if attempt.student_id != actor.id:
            raise NotFoundError("Attempt not found.")
        if assessment.status != AssessmentStatus.RESULTS_RELEASED:
            raise PermissionDeniedError("Results for this assessment have not been released yet.")
    else:
        await access.ensure_teaches_offering(db, actor, assessment.offering_id)
    if attempt.status == AttemptStatus.IN_PROGRESS:
        raise BusinessRuleError("This attempt has not been submitted yet.")

    paper = await _paper_questions(db, attempt.assessment_id)
    responses = {
        r.item_id: r for r in await db.scalars(select(Response).where(Response.attempt_id == attempt.id))
    }
    items = []
    labels = item_labels((iid, paper[iid][0].choice_group) for iid in attempt.item_order)
    institution = await db.get(Institution, actor.institution_id)
    until = revaluation.window_end(assessment, institution) if institution else None
    open_now = until is not None and _now() <= until and actor.is_student
    requests = await revaluation.requests_for_attempt(db, attempt.id)

    def attempted(r: Response | None) -> bool:
        # Online: something was answered. Paper: the faculty entered a mark (an empty cell = not attempted).
        if r is None:
            return False
        if assessment.delivery == AssessmentDelivery.PAPER:
            return r.marks_awarded is not None
        return has_answer(r.selected_option_ids, r.numeric_value, r.text_value)

    answered_in_group = {
        paper[iid][0].choice_group: iid
        for iid in attempt.item_order
        if paper[iid][0].choice_group and attempted(responses.get(iid))
    }
    for number, iid in enumerate(attempt.item_order, start=1):
        item, q = paper[iid]
        r = responses.get(iid)
        other = answered_in_group.get(item.choice_group) if item.choice_group else None
        items.append(
            ItemResult(
                item_id=iid,
                number=number,
                label=labels[iid],
                chosen_instead=labels[other] if other and other != iid and not attempted(r) else None,
                revaluation=revaluation.brief(requests[iid]) if iid in requests else None,
                can_request_revaluation=open_now
                and iid not in requests
                and revaluation.eligible(assessment, q, r),
                question_type=q.question_type,
                is_correct=r.is_correct if r else False,
                marks_awarded=r.marks_awarded if r else 0.0,
                marks=item.marks,
                negative_marks=item.negative_marks,
                time_spent_ms=r.time_spent_ms if r else 0,
                explanation=q.explanation,
                rubric_feedback=[
                    RubricFeedback(
                        label=str(ri["label"]),
                        kind=str(ri["kind"]),
                        met=str(ri["id"]) in (r.rubric_selection or []),
                    )
                    for ri in (q.rubric or [])
                    # Show every criterion (met or not) but only the errors actually found.
                    if r
                    and r.marked_at
                    and (ri["kind"] == "criterion" or str(ri["id"]) in (r.rubric_selection or []))
                ],
                marker_comment=r.marker_comment if r else None,
            )
        )
    pct = (
        round(100 * attempt.marks_obtained / attempt.max_marks, 1)
        if attempt.marks_obtained is not None and attempt.max_marks
        else None
    )
    return AttemptResult(
        revaluation_until=until,
        attempt_id=attempt.id,
        marks_obtained=attempt.marks_obtained,
        max_marks=attempt.max_marks,
        percentage=pct,
        pending_manual_evaluation=attempt.pending_manual_evaluation,
        items=items,
    )


async def count_answered(db: AsyncSession, attempt_id: uuid.UUID) -> int:
    rows = await db.scalars(select(Response).where(Response.attempt_id == attempt_id))
    return sum(has_answer(r.selected_option_ids, r.numeric_value, r.text_value) for r in rows)


async def submitted_attempt_count(db: AsyncSession, assessment_id: uuid.UUID) -> int:
    return (
        await db.scalar(
            select(func.count()).where(
                Attempt.assessment_id == assessment_id,
                Attempt.status.in_([AttemptStatus.SUBMITTED, AttemptStatus.AUTO_SUBMITTED]),
            )
        )
        or 0
    )
