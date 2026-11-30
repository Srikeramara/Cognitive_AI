"""Demo data for the way most Indian college exams are actually written: by hand.

Three assessments, built with the same service code faculty use, so the demo exercises the real paths:

* **Written Test 1 (WT-1)**: online, results released. True/false, assertion–reason, two short answers
  (auto-marked when they match an accepted answer, otherwise marked by faculty) and two long answers
  marked against a rubric. A quarter of the class habitually leaves out units, so the analysis shows a
  *recurring written error* for them.
* **Class Test 2 (CT-2)**: online, closed, marking in progress: some scripts of the long answer are still
  unmarked, so results can't be released yet.
* **Unit Test 4 (UT-4P)**: written on paper; faculty entered question-wise marks; Q5(a) OR Q5(b) is an
  internal choice. Analysed and released like any online test (without timing).

A separate random generator keeps every other seeded assessment unchanged.
"""

from __future__ import annotations

import random
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.config import get_settings
from pathwise.modules.academics.models import CourseOffering, CourseOutcome, Topic
from pathwise.modules.analytics import service as analytics_service
from pathwise.modules.assessments.models import (
    Assessment,
    AssessmentDelivery,
    AssessmentItem,
    AssessmentStatus,
    AssessmentType,
)
from pathwise.modules.attempts import marking, moderation, paper, revaluation
from pathwise.modules.attempts import service as attempts_service
from pathwise.modules.attempts.models import (
    Attempt,
    AttemptStatus,
    InteractionEvent,
    InteractionEventType,
    Response,
    RevaluationRequest,
)
from pathwise.modules.attempts.schemas import (
    MarkIn,
    MarksRowIn,
    MarksSheetIn,
    ModeratorIn,
    RevaluationResolveIn,
    SecondMarkIn,
)
from pathwise.modules.identity.models import User
from pathwise.modules.question_bank.models import (
    WRITTEN_TYPES,
    CognitiveDemand,
    Difficulty,
    Question,
    QuestionOption,
    QuestionSource,
    QuestionStatus,
    QuestionType,
)

UNITS = "Missing or wrong units"
AR_OPTIONS = (
    "Both A and R are true, and R is the correct explanation of A",
    "Both A and R are true, but R is not the correct explanation of A",
    "A is true, but R is false",
    "A is false, but R is true",
)


@dataclass(frozen=True)
class Spec:
    qtype: QuestionType
    topic: str
    co: str
    stem: str
    explanation: str
    difficulty: Difficulty = Difficulty.MEDIUM
    demand: CognitiveDemand = CognitiveDemand.CONCEPT
    bloom: int = 2
    seconds: int = 60
    options: tuple[tuple[str, bool], ...] = ()
    rubric: tuple[tuple[str, str, str, float], ...] = ()  # id, label, kind, points
    accepted: tuple[str, ...] = ()
    word_limit: int | None = None
    # Written answers by quality tier: tier → (answer text, rubric ids a marker ticks)
    answers: dict[str, tuple[str, tuple[str, ...]]] = field(default_factory=dict)


TF_MOLAR_VOLUME = Spec(
    QuestionType.TRUE_FALSE,
    "Gas laws",
    "CO5",
    "True or false: one mole of any ideal gas occupies 22.4 L at STP (273 K, 1 atm).",
    "True. At 273 K and 1 atm the molar volume of an ideal gas is 22.4 L (22.7 L at 1 bar, the newer IUPAC STP).",
    difficulty=Difficulty.EASY,
    bloom=1,
    seconds=30,
    options=(("True", True), ("False", False)),
)
AR_MOLALITY = Spec(
    QuestionType.ASSERTION_REASON,
    "Molarity & molality",
    "CO4",
    "Assertion (A): The molality of a solution does not change with temperature.\n"
    "Reason (R): Molality is defined using the mass of the solvent, and mass does not change with temperature.",
    "Both are true and R explains A: molality uses kilograms of solvent, which don't change on heating; "
    "molarity uses litres of solution, which do.",
    bloom=2,
    seconds=60,
    options=tuple((body, i == 0) for i, body in enumerate(AR_OPTIONS)),
)
SA_MOLE = Spec(
    QuestionType.SHORT_ANSWER,
    "Avogadro's number & the mole",
    "CO2",
    "What is the SI unit of amount of substance?",
    "The mole (symbol mol).",
    difficulty=Difficulty.EASY,
    bloom=1,
    seconds=30,
    accepted=("mole", "mol", "moles"),
)
SA_CONSERVATION = Spec(
    QuestionType.SHORT_ANSWER,
    "Balancing equations",
    "CO3",
    "Name the law which states that mass is neither created nor destroyed in a chemical reaction.",
    "The law of conservation of mass (Lavoisier). It is why equations must be balanced.",
    difficulty=Difficulty.EASY,
    bloom=1,
    seconds=40,
    accepted=("law of conservation of mass", "conservation of mass"),
)
LA_LIMITING = Spec(
    QuestionType.LONG_ANSWER,
    "Limiting reagent",
    "CO3",
    "10 g of hydrogen reacts with 64 g of oxygen to form water. Identify the limiting reagent, "
    "explaining your reasoning, and calculate the mass of water formed. Show every step.",
    "2H₂ + O₂ → 2H₂O. n(H₂) = 10/2 = 5 mol, n(O₂) = 64/32 = 2 mol. 2 mol O₂ needs 4 mol H₂ and 5 mol is "
    "available, so O₂ is limiting. Water = 2 × 2 = 4 mol = 72 g. Comparing grams (10 g < 64 g) gives the "
    "wrong answer.",
    difficulty=Difficulty.MEDIUM,
    demand=CognitiveDemand.APPLICATION,
    bloom=3,
    seconds=420,
    word_limit=200,
    rubric=(
        ("c1", "Writes the balanced equation 2H₂ + O₂ → 2H₂O", "criterion", 1),
        ("c2", "Converts both masses to moles (H₂ = 5 mol, O₂ = 2 mol)", "criterion", 2),
        ("c3", "Identifies O₂ as limiting using the mole ratio", "criterion", 2),
        ("c4", "Mass of water = 72 g", "criterion", 1),
        ("e1", "Compares masses instead of moles", "error", 0),
        ("e2", UNITS, "error", 0.5),
    ),
    answers={
        "full": (
            "2H2 + O2 -> 2H2O. Moles of H2 = 10/2 = 5 mol and moles of O2 = 64/32 = 2 mol. From the equation "
            "2 mol of O2 needs 4 mol of H2; we have 5 mol, so H2 is in excess and O2 is the limiting reagent. "
            "Water formed = 2 x 2 = 4 mol = 4 x 18 = 72 g.",
            ("c1", "c2", "c3", "c4"),
        ),
        "no_units": (
            "2H2 + O2 -> 2H2O. n(H2) = 10/2 = 5, n(O2) = 64/32 = 2. 2 O2 needs 4 H2 and there are 5, so O2 is "
            "limiting. Water = 4 x 18 = 72",
            ("c1", "c2", "c3", "c4", "e2"),
        ),
        "partial": (
            "2H2 + O2 -> 2H2O. Moles of H2 = 5 mol, moles of O2 = 2 mol. Hydrogen is left over at the end.",
            ("c1", "c2"),
        ),
        "mass_ratio": (
            "2H2 + O2 -> 2H2O. Only 10 g of hydrogen is there compared with 64 g of oxygen, so hydrogen is "
            "the limiting reagent because it is less. Mass of water = 10 + 64 = 74 g.",
            ("c1", "e1"),
        ),
        "weak": ("Limiting reagent is the one that finishes first. Hydrogen.", ()),
    },
)
LA_MOLALITY = Spec(
    QuestionType.LONG_ANSWER,
    "Molarity & molality",
    "CO4",
    "Define molarity and molality, with units. Explain why molality is preferred over molarity when "
    "a solution is studied at different temperatures.",
    "Molarity: mol of solute per litre of solution (mol/L). Molality: mol of solute per kg of solvent "
    "(mol/kg). Volume expands on heating, so molarity changes; mass doesn't, so molality stays the same.",
    bloom=2,
    seconds=300,
    word_limit=150,
    rubric=(
        ("c1", "Defines molarity: mol of solute per litre of solution", "criterion", 1),
        ("c2", "Defines molality: mol of solute per kg of solvent", "criterion", 1),
        ("c3", "Explains that volume changes with temperature but mass does not", "criterion", 2),
        ("e1", "Confuses solution with solvent", "error", 0),
        ("e2", UNITS, "error", 0.5),
    ),
    answers={
        "full": (
            "Molarity (M) is the number of moles of solute per litre of solution, unit mol/L. Molality (m) is "
            "the number of moles of solute per kilogram of solvent, unit mol/kg. The volume of a liquid "
            "expands when it is heated, so molarity changes with temperature, but mass does not change, so "
            "molality stays the same.",
            ("c1", "c2", "c3"),
        ),
        "no_units": (
            "Molarity = moles of solute / volume of solution. Molality = moles of solute / mass of solvent. "
            "Mass does not depend on temperature but volume does, so molality is preferred.",
            ("c1", "c2", "c3", "e2"),
        ),
        "partial": (
            "Molarity is moles of solute per litre of solution (mol/L). Molality is moles per kg of solution. "
            "Molality is better at different temperatures.",
            ("c1", "e1"),
        ),
        "mass_ratio": (
            "Molarity is moles per litre and molality is moles per kg of solvent. Both change with "
            "temperature equally.",
            ("c1", "c2"),
        ),
        "weak": ("Molarity and molality are both concentration. Molality is better.", ()),
    },
)
SA_MOLAR_VOLUME = Spec(
    QuestionType.SHORT_ANSWER,
    "Gas laws",
    "CO5",
    "What volume does one mole of an ideal gas occupy at STP (273 K, 1 atm)?",
    "22.4 L.",
    difficulty=Difficulty.EASY,
    bloom=1,
    seconds=30,
    accepted=("22.4 L", "22.4 litres", "22.4 liters", "22.4 dm3"),
)
LA_YIELD = Spec(
    QuestionType.LONG_ANSWER,
    "Percent yield",
    "CO3",
    "12.0 g of magnesium reacts with excess hydrochloric acid and 0.80 g of hydrogen gas is collected. "
    "Calculate the percent yield, and give two reasons why the actual yield is usually less than the "
    "theoretical yield.",
    "Mg + 2HCl → MgCl₂ + H₂. 12.0/24 = 0.50 mol Mg → 0.50 mol H₂ = 1.0 g (theoretical). Percent yield = "
    "0.80/1.0 × 100 = 80%. Reasons: gas lost while collecting, side reactions, incomplete reaction.",
    demand=CognitiveDemand.APPLICATION,
    bloom=3,
    seconds=360,
    word_limit=200,
    rubric=(
        ("c1", "Balanced equation Mg + 2HCl → MgCl₂ + H₂", "criterion", 1),
        ("c2", "Theoretical yield of H₂ = 1.0 g", "criterion", 2),
        ("c3", "Percent yield = 80%", "criterion", 1),
        ("c4", "Two valid reasons (gas lost, side reactions, incomplete reaction)", "criterion", 1),
        ("e1", "Divides theoretical by actual (yield above 100%)", "error", 0),
        ("e2", UNITS, "error", 0.5),
    ),
    answers={
        "full": (
            "Mg + 2HCl -> MgCl2 + H2. Moles of Mg = 12/24 = 0.5 mol, so 0.5 mol H2 = 1.0 g is the theoretical "
            "yield. Percent yield = 0.80/1.0 x 100 = 80%. The actual yield is less because some gas escapes "
            "while collecting it, and the reaction may not go to completion.",
            ("c1", "c2", "c3", "c4"),
        ),
        "no_units": (
            "Mg + 2HCl -> MgCl2 + H2. 12/24 = 0.5 so H2 = 0.5 x 2 = 1.0. Yield = 0.8/1 = 80%. Some gas is lost "
            "and there can be side reactions.",
            ("c1", "c2", "c3", "c4", "e2"),
        ),
        "partial": (
            "Mg + 2HCl -> MgCl2 + H2. Actual yield is less because of impurities and gas escaping.",
            ("c1", "c4"),
        ),
        "mass_ratio": (
            "Mg + 2HCl -> MgCl2 + H2. Theoretical = 1.0 g. Percent yield = 1.0/0.8 x 100 = 125%.",
            ("c1", "c2", "e1"),
        ),
        "weak": ("Percent yield = actual/theoretical. It is less because of errors.", ()),
    },
)
LA_EMPIRICAL = Spec(
    QuestionType.LONG_ANSWER,
    "Mass–mole–particle conversions",
    "CO2",
    "A compound contains 40.0% carbon, 6.7% hydrogen and 53.3% oxygen by mass. Determine its empirical "
    "formula, showing every step.",
    "Per 100 g: C 40.0/12 = 3.33, H 6.7/1 = 6.7, O 53.3/16 = 3.33 mol. Divide by 3.33: 1 : 2 : 1 → CH₂O.",
    demand=CognitiveDemand.APPLICATION,
    bloom=3,
    seconds=480,
)
LA_DECOMPOSITION = Spec(
    QuestionType.LONG_ANSWER,
    "Mole ratios & multi-step conversions",
    "CO3",
    "5.0 g of calcium carbonate is heated until it decomposes completely. Calculate the mass of carbon "
    "dioxide produced and its volume at STP.",
    "CaCO₃ → CaO + CO₂. 5.0/100 = 0.050 mol → 0.050 mol CO₂ = 2.2 g, occupying 0.050 × 22.4 = 1.12 L at STP.",
    demand=CognitiveDemand.APPLICATION,
    bloom=3,
    seconds=480,
)

TIERS = ("full", "no_units", "partial", "mass_ratio", "weak")
COMMENTS = {
    "mass_ratio": "Compare moles, not grams: the reaction works in moles. Redo it with n = m/M first.",
    "no_units": "Right working, but write the units on every quantity; they carry marks in the university exam.",
}


def _tier(rng: random.Random, p: float, careless_units: bool) -> str | None:
    if rng.random() < 0.05:
        return None  # left blank
    r = rng.random()
    if r < p * 0.75:
        tier = "full"
    elif r < p:
        tier = "partial"
    elif r < p + (1 - p) * 0.55:
        tier = "mass_ratio"
    else:
        tier = "weak"
    return "no_units" if careless_units and tier == "full" else tier


async def seed_written(
    session: AsyncSession,
    *,
    actor: Actor,
    offering: CourseOffering,
    faculty: User,
    students: list[tuple[User, float]],
    topics: dict[str, Topic],
    cos: dict[str, CourseOutcome],
    paper_mcqs: list[Question],
    opens: dict[str, datetime],
    moderator: Actor | None = None,
    consents: dict[uuid.UUID, uuid.UUID] | None = None,
) -> None:
    """``students`` pairs each student with their chance of answering a medium question correctly."""
    rng = random.Random(11)
    wrng = random.Random(23)  # writing records and timings: separate, so every other seeded mark is unchanged
    consents = consents or {}
    now = datetime.now(UTC)

    async def question(s: Spec, marks: float) -> Question:
        q = Question(
            course_id=offering.course_id,
            topic_id=topics[s.topic].id,
            course_outcome_id=cos[s.co].id,
            author_id=faculty.id,
            question_type=s.qtype,
            stem=s.stem,
            explanation=s.explanation,
            difficulty=s.difficulty,
            cognitive_demand=s.demand,
            bloom_level=s.bloom,
            expected_time_seconds=s.seconds,
            skills=[],
            default_marks=marks,
            source=QuestionSource.FACULTY,
            status=QuestionStatus.APPROVED,
            rubric=[
                {"id": i, "label": label, "kind": kind, "points": pts} for i, label, kind, pts in s.rubric
            ],
            accepted_answers=list(s.accepted),
            word_limit=s.word_limit,
            options=[
                QuestionOption(label=chr(65 + n), body=body, is_correct=ok)
                for n, (body, ok) in enumerate(s.options)
            ],
        )
        session.add(q)
        await session.flush()
        return q

    async def assessment(
        title: str,
        code: str,
        kind: AssessmentType,
        when: datetime,
        minutes: int,
        items: list[tuple[Question, float, str | None]],
        delivery: AssessmentDelivery = AssessmentDelivery.ONLINE,
    ) -> tuple[Assessment, list[AssessmentItem]]:
        a = Assessment(
            offering_id=offering.id,
            created_by=faculty.id,
            title=title,
            short_code=code,
            assessment_type=kind,
            status=AssessmentStatus.CLOSED,
            delivery=delivery,
            duration_minutes=minutes,
            opens_at=when,
            closes_at=when + timedelta(hours=3),
            published_at=when - timedelta(days=3),
            shuffle_items=False,
        )
        session.add(a)
        await session.flush()
        rows = [
            AssessmentItem(assessment_id=a.id, question_id=q.id, position=n, marks=m, choice_group=group)
            for n, (q, m, group) in enumerate(items, start=1)
        ]
        session.add_all(rows)
        await session.flush()
        return a, rows

    async def sit(
        a: Assessment,
        rows: list[AssessmentItem],
        specs: list[Spec],
        qs: list[Question],
        user: User,
        p: float,
        careless_units: bool,
        capture: bool = False,
    ) -> tuple[uuid.UUID, dict[uuid.UUID, str | None]]:
        """One student's online attempt: its id, and the quality tier of each written answer."""
        assert a.opens_at is not None
        started = a.opens_at + timedelta(minutes=rng.randint(0, 10))
        attempt = Attempt(
            assessment_id=a.id,
            student_id=user.id,
            consent_id=consents.get(user.id) if capture else None,
            interaction_capture_enabled=capture,
            attempt_number=1,
            started_at=started,
            deadline_at=started + timedelta(minutes=a.duration_minutes),
            time_multiplier=1.0,
            item_order=[i.id for i in rows],
            option_order={},
            status=AttemptStatus.IN_PROGRESS,
        )
        session.add(attempt)
        await session.flush()
        tiers: dict[uuid.UUID, str | None] = {}
        for item, s, q in zip(rows, specs, qs, strict=True):
            r = Response(attempt_id=attempt.id, item_id=item.id, selected_option_ids=[])
            if s.options:
                right = rng.random() < min(0.97, p + 0.08)
                wrong = [o for o in q.options if not o.is_correct]
                # The classic assertion–reason trap: "both true, but R doesn't explain A".
                pick = (
                    next(o for o in q.options if o.is_correct)
                    if right
                    else (
                        wrong[0]
                        if s.qtype == QuestionType.ASSERTION_REASON and rng.random() < 0.6
                        else rng.choice(wrong)
                    )
                )
                r.selected_option_ids = [pick.id]
            elif s.accepted:
                right = rng.random() < min(0.97, p + 0.08)
                variants = (
                    [s.accepted[0], s.accepted[0].upper(), f"{s.accepted[-1]}.", _unmatched(s)]
                    if right
                    else _wrong_short(s)
                )
                r.text_value = rng.choice(variants)
                tiers[item.id] = "full" if right else "weak"
            else:
                tier = _tier(rng, p, careless_units)
                tiers[item.id] = tier
                if tier is not None:
                    r.text_value = s.answers[tier][0]
            if capture and r.text_value and s.qtype in WRITTEN_TYPES:
                # Typed in the box, with the usual corrections (what the exam page records, counts only).
                deleted = int(len(r.text_value) * wrng.uniform(0.05, 0.15))
                r.writing = {
                    "typed": len(r.text_value) + deleted,
                    "pasted": 0,
                    "deleted": deleted,
                    "pastes": 0,
                    "largest_paste": 0,
                }
            session.add(r)
        await session.flush()
        submitted = started + timedelta(
            minutes=rng.randint(int(a.duration_minutes * 0.6), a.duration_minutes)
        )
        if capture:
            end_ms = int((submitted - started).total_seconds() * 1000)
            views = sorted(wrng.randint(0, end_ms // 2) for _ in rows)
            views[0] = 0
            events = [
                ("session_start", None, 0),
                *[("item_view", i.id, t) for i, t in zip(rows, views, strict=True)],
            ]
            session.add_all(
                [
                    InteractionEvent(
                        attempt_id=attempt.id,
                        item_id=item_id,
                        sequence_no=n,
                        event_type=InteractionEventType(kind),
                        client_offset_ms=offset,
                        payload={},
                    )
                    for n, (kind, item_id, offset) in enumerate([*events, ("submit", None, end_ms)])
                ]
            )
            await session.flush()
        await attempts_service._finalise(
            session, attempt, submitted_at=submitted, status=AttemptStatus.SUBMITTED
        )
        return attempt.id, tiers

    async def mark_scripts(
        a: Assessment,
        rows: list[AssessmentItem],
        specs: list[Spec],
        tiers: dict[uuid.UUID, dict[uuid.UUID, str | None]],
        *,
        leave: dict[uuid.UUID, int],
    ) -> None:
        """Mark every answer still waiting, except ``leave[item]`` scripts of an item (marking in progress)."""
        by_item = {i.id: (i, s) for i, s in zip(rows, specs, strict=True)}
        waiting = list(
            await session.scalars(
                select(Response)
                .join(Attempt, Attempt.id == Response.attempt_id)
                .where(
                    Attempt.assessment_id == a.id,
                    Response.is_correct.is_(None),
                    Response.text_value.is_not(None),
                )
                .order_by(Attempt.student_id)
            )
        )
        skipped: dict[uuid.UUID, int] = {}
        for resp in waiting:
            item, s = by_item[resp.item_id]
            if skipped.get(item.id, 0) < leave.get(item.id, 0):
                skipped[item.id] = skipped.get(item.id, 0) + 1
                continue
            tier = tiers[resp.attempt_id].get(item.id)
            if s.rubric:
                assert tier is not None
                data = MarkIn(rubric_item_ids=list(s.answers[tier][1]), comment=COMMENTS.get(tier))
            else:  # a short answer worded differently from the accepted ones: the marker decides
                data = MarkIn(marks=item.marks if tier == "full" else 0)
            await marking.mark(session, actor, resp.id, data)

    # --- Written Test 1: online, fully marked, results released ---------------------------------
    wt_specs = [TF_MOLAR_VOLUME, AR_MOLALITY, SA_MOLE, SA_CONSERVATION, LA_LIMITING, LA_MOLALITY]
    wt_marks = [1, 1, 1, 1, 6, 4]
    wt_qs = [await question(s, m) for s, m in zip(wt_specs, wt_marks, strict=True)]
    wt, wt_rows = await assessment(
        "Written Test 1 · Mole concept & solutions",
        "WT-1",
        AssessmentType.UNIT_TEST,
        opens["WT-1"],
        45,
        [(q, m, None) for q, m in zip(wt_qs, wt_marks, strict=True)],
    )
    careless = {u.id for u, _ in students if rng.random() < 0.25}
    wt_tiers: dict[uuid.UUID, dict[uuid.UUID, str | None]] = {}
    for user, p in students:
        if rng.random() < 0.03:
            continue  # absent
        attempt_id, tiers = await sit(wt, wt_rows, wt_specs, wt_qs, user, p, user.id in careless)
        wt_tiers[attempt_id] = tiers
    await mark_scripts(wt, wt_rows, wt_specs, wt_tiers, leave={})
    await analytics_service.run_analysis(session, actor, wt.id, get_settings())
    wt.status, wt.results_released_at = (
        AssessmentStatus.RESULTS_RELEASED,
        min(now, opens["WT-1"] + timedelta(days=4)),
    )
    await session.flush()
    if moderator is not None:
        await _moderate(session, actor, moderator, wt, wt_rows, wt_specs)
    await _revaluations(session, actor, wt, wt_rows[4], wt_rows[5])

    # --- Class Test 2: online, closed, long answers half marked ---------------------------------
    ct_specs = [SA_MOLAR_VOLUME, LA_YIELD]
    ct_marks = [1, 5]
    ct_qs = [await question(s, m) for s, m in zip(ct_specs, ct_marks, strict=True)]
    ct, ct_rows = await assessment(
        "Class Test 2 · Percent yield",
        "CT-2",
        AssessmentType.QUIZ,
        opens["CT-2"],
        30,
        [(q, m, None) for q, m in zip(ct_qs, ct_marks, strict=True)],
    )
    ct_tiers: dict[uuid.UUID, dict[uuid.UUID, str | None]] = {}
    ct_attempt_of: dict[uuid.UUID, uuid.UUID] = {}
    for user, p in students:
        if rng.random() < 0.03:
            continue
        attempt_id, tiers = await sit(
            ct, ct_rows, ct_specs, ct_qs, user, p, user.id in careless, capture=user.id in consents
        )
        ct_tiers[attempt_id] = tiers
        ct_attempt_of[user.id] = attempt_id
    await _plant_integrity_cases(session, ct_rows[1], ct_tiers, ct_attempt_of, students, consents)
    await mark_scripts(ct, ct_rows, ct_specs, ct_tiers, leave={ct_rows[1].id: 22})
    if moderator is not None:
        await moderation.set_moderator(session, actor, ct.id, ModeratorIn(moderator_id=moderator.id))

    # --- Unit Test 4: written on paper, marks entered question-wise -----------------------------
    q5a, q5b = await question(LA_EMPIRICAL, 6), await question(LA_DECOMPOSITION, 6)
    ut, ut_rows = await assessment(
        "Unit Test 4 (written on paper)",
        "UT-4P",
        AssessmentType.UNIT_TEST,
        opens["UT-4P"],
        60,
        [*[(q, 2.0, None) for q in paper_mcqs], (q5a, 6.0, "5"), (q5b, 6.0, "5")],
        delivery=AssessmentDelivery.PAPER,
    )
    sheet_rows = []
    for user, p in students:
        if rng.random() < 0.03:
            sheet_rows.append(MarksRowIn(student_id=user.id, absent=True))
            continue
        marks: dict[str, float | None] = {
            str(i.id): (2.0 if rng.random() < p else 0.0) for i in ut_rows[: len(paper_mcqs)]
        }
        chosen, other = (ut_rows[-2], ut_rows[-1]) if rng.random() < 0.6 else (ut_rows[-1], ut_rows[-2])
        marks[str(other.id)] = None
        marks[str(chosen.id)] = (
            None if rng.random() < 0.05 else round(min(6.0, max(0.0, rng.gauss(p * 6, 1.2))) * 2) / 2
        )
        sheet_rows.append(MarksRowIn(student_id=user.id, marks=marks))
    await paper.save(session, actor, ut.id, MarksSheetIn(rows=sheet_rows))
    await analytics_service.run_analysis(session, actor, ut.id, get_settings())
    ut.status, ut.results_released_at = (
        AssessmentStatus.RESULTS_RELEASED,
        min(now, opens["UT-4P"] + timedelta(days=5)),
    )
    await session.flush()


def _unmatched(s: Spec) -> str:
    """A right answer worded so it doesn't match exactly: it waits for the marker."""
    return {
        SA_MOLE.stem: "The mole (mol)",
        SA_CONSERVATION.stem: "Law of conservation of mass (Lavoisier)",
        SA_MOLAR_VOLUME.stem: "22.4",
    }.get(s.stem, s.accepted[0])


def _wrong_short(s: Spec) -> list[str]:
    return {
        SA_MOLE.stem: ["gram", "kilogram", "molarity"],
        SA_CONSERVATION.stem: ["Law of definite proportions", "Law of multiple proportions"],
        SA_MOLAR_VOLUME.stem: ["24 L", "1 L", "11.2 L"],
    }.get(s.stem, ["I don't know"])


# --- Integrity, moderation and revaluation demo cases ---------------------------------------

CHATBOT_YIELD = (
    "**Step 1: Balanced equation**\nMg + 2HCl → MgCl₂ + H₂\n\n"
    "**Step 2: Theoretical yield**\nMoles of Mg = 12.0 g ÷ 24.0 g/mol = 0.500 mol, so 0.500 mol of H₂ forms "
    "= 0.500 × 2.0 g/mol = 1.00 g.\n\n**Step 3: Percent yield**\nPercent yield = (0.80 g ÷ 1.00 g) × 100 = **80%**"
    "\n\n**Why the actual yield is lower:**\n- Some hydrogen gas escapes during collection.\n"
    "- Impurities or side reactions use up some of the magnesium.\n\nI hope this helps!"
)
COPIED_YIELD = (
    "We got the percent yield like this: twelve grams of magnesium ribbon is half a mole, the acid is in excess "
    "so half a mole of hydrogen should come which is one gram, but our tube only trapped point eight grams so "
    "the yield is eighty percent, and the missing gas leaks around the rubber cork while some ribbon stays "
    "coated with oxide and never reacts."
)
STRAIGHT_YIELD = (
    "Mg + 2HCl -> MgCl2 + H2. Molar mass of magnesium is 24 so 12.0 g is 0.5 mol. From the equation one mol of "
    "magnesium gives one mol of hydrogen gas so 0.5 mol of hydrogen is formed. Molar mass of hydrogen gas is 2 "
    "so the theoretical yield is 0.5 x 2 = 1.0 g. The actual yield is 0.80 g. Percent yield = actual / "
    "theoretical x 100 = 0.80 / 1.0 x 100 = 80%. The actual yield is less than theoretical because some gas "
    "escapes while collecting it in the tube and some magnesium may not react completely due to the oxide "
    "coating on its surface."
)


async def _plant_integrity_cases(
    session: AsyncSession,
    item: AssessmentItem,
    tiers: dict[uuid.UUID, dict[uuid.UUID, str | None]],
    attempt_of: dict[uuid.UUID, uuid.UUID],
    students: list[tuple[User, float]],
    consents: dict[uuid.UUID, uuid.UUID],
) -> None:
    """CT-2's long answer: a pasted chatbot answer, two students with the same copied answer, and a
    straight-through typist (weak sign only). Everyone else typed their own answer."""
    present = [u for u, _ in students if u.id in attempt_of and u.id in consents][30:34]
    if len(present) < 4:
        return
    cases = [
        (CHATBOT_YIELD, "full", {"typed": 0, "pasted": len(CHATBOT_YIELD), "deleted": 0, "pastes": 1}),
        (COPIED_YIELD, "partial", None),
        (COPIED_YIELD.replace("rubber cork", "rubber stopper"), "partial", None),
        (STRAIGHT_YIELD, "full", {"typed": len(STRAIGHT_YIELD), "pasted": 0, "deleted": 1, "pastes": 0}),
    ]
    for user, (text, tier, writing) in zip(present, cases, strict=True):
        attempt_id = attempt_of[user.id]
        response = await session.scalar(
            select(Response).where(Response.attempt_id == attempt_id, Response.item_id == item.id)
        )
        assert response is not None
        response.text_value = text
        deleted = len(text) // 12
        response.writing = (
            {**writing, "largest_paste": writing["pasted"]}
            if writing
            else {
                "typed": len(text) + deleted,
                "pasted": 0,
                "deleted": deleted,
                "pastes": 0,
                "largest_paste": 0,
            }
        )
        tiers[attempt_id][item.id] = tier
    await session.flush()


async def _moderate(
    session: AsyncSession,
    actor: Actor,
    moderator: Actor,
    wt: Assessment,
    rows: list[AssessmentItem],
    specs: list[Spec],
) -> None:
    """Dr. Rao second-marked WT-1's sample: close agreement, and one long answer he valued 2 marks higher."""
    await moderation.set_moderator(session, actor, wt.id, ModeratorIn(moderator_id=moderator.id))
    disagreement_placed = False
    for item, spec in zip(rows, specs, strict=True):
        if spec.qtype not in WRITTEN_TYPES:
            continue
        for r in await moderation._sample_for(session, wt.id, item.id):
            if spec.rubric:
                ticks = list(r.rubric_selection or [])
                if spec is LA_LIMITING and not disagreement_placed:
                    # "Converts both masses to moles" is worth 2 of 6: he sees it differently, a 2-mark gap.
                    ticks = [t for t in ticks if t != "c2"] if "c2" in ticks else [*ticks, "c2"]
                    disagreement_placed = True
                data = SecondMarkIn(rubric_item_ids=ticks, adjustment=r.marking_adjustment)
            else:
                data = SecondMarkIn(marks=r.marks_awarded)
            await moderation.second_mark(session, moderator, r.id, data)


async def _revaluations(
    session: AsyncSession,
    actor: Actor,
    wt: Assessment,
    la_limiting: AssessmentItem,
    la_molality: AssessmentItem,
) -> None:
    """Arjun asked for Q6 to be re-marked (still waiting); another student's request was answered."""
    released = wt.results_released_at or datetime.now(UTC)
    arjun = await session.scalar(select(User).where(User.email == "arjun.sharma@aranya.example"))
    if arjun is not None:
        response = await session.scalar(
            select(Response)
            .join(Attempt, Attempt.id == Response.attempt_id)
            .where(
                Attempt.assessment_id == wt.id,
                Attempt.student_id == arjun.id,
                Response.item_id == la_molality.id,
            )
        )
        if response is not None:
            session.add(
                RevaluationRequest(
                    response_id=response.id,
                    assessment_id=wt.id,
                    student_id=arjun.id,
                    reason="My second line defines molality as moles of solute per kg of solvent, not solution. "
                    "Please check it again.",
                    marks_before=response.marks_awarded,
                    created_at=released + timedelta(days=2),
                )
            )
    # Someone who lost half a mark for units that were actually there.
    units = await session.scalar(
        select(Response)
        .join(Attempt, Attempt.id == Response.attempt_id)
        .where(
            Attempt.assessment_id == wt.id,
            Response.item_id == la_limiting.id,
            Response.rubric_selection.contains(["e2"]),
        )
        .order_by(Attempt.student_id)
        .limit(1)
    )
    if units is not None:
        attempt = await session.get(Attempt, units.attempt_id)
        assert attempt is not None
        req = RevaluationRequest(
            response_id=units.id,
            assessment_id=wt.id,
            student_id=attempt.student_id,
            reason="I wrote 72 g in the last line; I think the units deduction is a mistake.",
            marks_before=units.marks_awarded,
            created_at=released + timedelta(days=1),
        )
        session.add(req)
        await session.flush()
        ticks = [t for t in units.rubric_selection if t != "e2"]
        await revaluation.resolve(
            session,
            actor,
            req.id,
            RevaluationResolveIn(
                rubric_item_ids=ticks, reply="You're right: 72 g is there. Deduction removed."
            ),
        )
        req.resolved_at = released + timedelta(days=3)
    await session.flush()
