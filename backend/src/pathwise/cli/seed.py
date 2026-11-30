"""Seed a realistic local demo dataset (fictional Indian institute, course CY1101, simulated attempts).

    python -m pathwise.cli.seed            # refuses if demo data already exists
    python -m pathwise.cli.seed --reset    # wipes ALL tables first (local development only)

Demo sign-in (local only, never use in production): institute code ``AIT``, password ``Pathwise@2026``
    admin   : admin@aranya.example        (Prof. R. Venkatesh)
    faculty : meera.iyer@aranya.example   (Dr. Meera Iyer)
    student : arjun.sharma@aranya.example (Arjun Sharma, 24CSE1047)
"""

from __future__ import annotations

import argparse
import asyncio
import math
import random
import uuid
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.cli import chemistry as chem
from pathwise.cli import scenarios as sc
from pathwise.cli.seed_written import seed_written
from pathwise.cli.simulation import Behaviour, SimItem, SimOption, plan_attempt
from pathwise.core.config import Environment, get_settings
from pathwise.core.logging import configure_logging, get_logger
from pathwise.core.security import hash_password
from pathwise.db.registry import Base
from pathwise.db.session import build_engine, build_session_factory
from pathwise.modules.academics.models import (
    AcademicTerm,
    AccommodationKind,
    CoPoMapping,
    Course,
    CourseOffering,
    CourseOutcome,
    Enrolment,
    Programme,
    ProgrammeOutcome,
    StudentAccommodation,
    SyllabusUnit,
    TermType,
    Topic,
    TopicOutcomeLink,
    TopicPrerequisite,
)
from pathwise.modules.analytics import service as analytics_service
from pathwise.modules.assessments.models import Assessment, AssessmentItem, AssessmentStatus, AssessmentType
from pathwise.modules.attainment.models import ActionStatus, AttainmentAction
from pathwise.modules.attempts import service as attempts_service
from pathwise.modules.attempts.models import Attempt, AttemptStatus, Confidence, InteractionEvent, Response
from pathwise.modules.identity.models import (
    Department,
    FacultyProfile,
    Institution,
    StudentProfile,
    User,
    UserRole,
)
from pathwise.modules.privacy.models import ConsentPurpose, ConsentRecord, PrivacyNotice
from pathwise.modules.question_bank.models import (
    CognitiveDemand,
    Difficulty,
    Question,
    QuestionOption,
    QuestionSource,
    QuestionStatus,
    QuestionType,
)

log = get_logger("pathwise.seed")
IST = ZoneInfo("Asia/Kolkata")
DEMO_PASSWORD = "Pathwise@2026"  # noqa: S105 - local demo only

FIRST = [
    "Aarav",
    "Vivaan",
    "Aditya",
    "Vihaan",
    "Arnav",
    "Sai",
    "Reyansh",
    "Krishna",
    "Ishaan",
    "Rohan",
    "Kabir",
    "Aditi",
    "Diya",
    "Saanvi",
    "Ira",
    "Myra",
    "Anika",
    "Kavya",
    "Meghana",
    "Pooja",
    "Lakshmi",
    "Harini",
    "Nikhil",
    "Pranav",
    "Siddharth",
    "Karthik",
    "Varun",
    "Tanvi",
    "Shreya",
    "Riya",
    "Neha",
    "Gaurav",
    "Manoj",
    "Deepika",
    "Swathi",
    "Yash",
    "Tejas",
    "Bhavya",
    "Nandini",
    "Farhan",
    "Zoya",
    "Imran",
    "Gurpreet",
    "Simran",
    "Abhishek",
    "Keerthana",
    "Lavanya",
    "Rahul",
    "Vikram",
    "Sana",
    "Joel",
    "Ankita",
    "Suresh",
    "Divya",
    "Hari",
]
LAST = [
    "Sharma",
    "Verma",
    "Iyer",
    "Nair",
    "Reddy",
    "Rao",
    "Patil",
    "Kulkarni",
    "Gupta",
    "Singh",
    "Menon",
    "Pillai",
    "Das",
    "Banerjee",
    "Mukherjee",
    "Joshi",
    "Desai",
    "Shetty",
    "Naidu",
    "Choudhary",
    "Khan",
    "Sheikh",
    "Gill",
    "Fernandes",
    "Thomas",
    "Hegde",
    "Bhat",
    "Mishra",
    "Pandey",
    "Agarwal",
]

# Named students referenced throughout the prototype, with fixed behaviour archetypes.
NAMED = {
    "24CSE1047": ("Arjun Sharma", "correct_but_slow"),
    "24CSE1012": ("Ananya Rao", "fluent"),
    "24CSE1033": ("Rahul Singh", "fast_but_error_prone"),
    "24CSE1051": ("Sneha Patil", "slow_and_incorrect"),
    "24CSE1020": ("Fatima Sheikh", "fluent_one_gap"),
}


@dataclass(frozen=True)
class Archetype:
    p_correct: float
    concept_ratio: float
    application_ratio: float
    change_prob: float
    skip_prob: float
    growth: float  # accuracy deficit in the earliest assessment (improves over the term)


ARCHETYPES = {
    "fluent": Archetype(0.88, 0.80, 0.85, 0.08, 0.02, 0.05),
    "fluent_one_gap": Archetype(0.92, 0.85, 0.90, 0.08, 0.02, 0.0),
    "correct_but_slow": Archetype(0.85, 1.05, 1.65, 0.30, 0.15, 0.18),
    "fast_but_error_prone": Archetype(0.55, 0.50, 0.60, 0.12, 0.05, 0.05),
    "slow_and_incorrect": Archetype(0.48, 1.50, 1.85, 0.25, 0.20, 0.10),
}


def ist(y: int, m: int, d: int, hh: int = 9, mm: int = 0) -> datetime:
    return datetime(y, m, d, hh, mm, tzinfo=IST).astimezone(UTC)


async def reset(session: AsyncSession) -> None:
    tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    await session.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    await session.commit()


def actor_for(user: User) -> Actor:
    return Actor(
        id=user.id,
        institution_id=user.institution_id,
        role=user.role,
        full_name=user.full_name,
        request_id="seed",
        ip_address=None,
        user_agent="pathwise-seed",
    )


async def seed(session: AsyncSession, rng: random.Random) -> None:
    password_hash = hash_password(DEMO_PASSWORD)

    # --- Institution & people ------------------------------------------------------------------
    inst = Institution(
        name="Aranya Institute of Technology",
        code="AIT",
        city="Bengaluru",
        state="Karnataka",
        timezone="Asia/Kolkata",
        grievance_officer_email="grievance@aranya.example",
    )
    session.add(inst)
    await session.flush()
    chem_dept = Department(institution_id=inst.id, name="Department of Chemistry", code="CHEM")
    cse_dept = Department(institution_id=inst.id, name="Computer Science & Engineering", code="CSE")
    session.add_all([chem_dept, cse_dept])
    await session.flush()

    admin = User(
        institution_id=inst.id,
        email="admin@aranya.example",
        full_name="Prof. R. Venkatesh",
        role=UserRole.ADMIN,
        password_hash=password_hash,
    )
    faculty = User(
        institution_id=inst.id,
        email="meera.iyer@aranya.example",
        full_name="Dr. Meera Iyer",
        role=UserRole.FACULTY,
        password_hash=password_hash,
    )
    # A colleague in the department: moderates (second-marks) written answers in the demo.
    moderator = User(
        institution_id=inst.id,
        email="arvind.rao@aranya.example",
        full_name="Dr. Arvind Rao",
        role=UserRole.FACULTY,
        password_hash=password_hash,
    )
    session.add_all([admin, faculty, moderator])
    await session.flush()
    session.add(
        FacultyProfile(
            user_id=moderator.id,
            department_id=chem_dept.id,
            designation="Associate Professor",
            employee_code="AIT-CHEM-009",
        )
    )
    session.add(
        FacultyProfile(
            user_id=faculty.id,
            department_id=chem_dept.id,
            designation="Assistant Professor",
            employee_code="AIT-CHEM-017",
        )
    )

    programme = Programme(
        institution_id=inst.id,
        department_id=cse_dept.id,
        code="BTECH-CSE",
        name="B.Tech Computer Science & Engineering",
        degree="B.Tech",
        duration_years=4,
    )
    session.add(programme)
    await session.flush()
    pos = [
        ProgrammeOutcome(
            programme_id=programme.id,
            code="PO1",
            title="Engineering knowledge",
            statement="Apply knowledge of mathematics, science and engineering fundamentals to solve complex engineering problems.",
        ),
        ProgrammeOutcome(
            programme_id=programme.id,
            code="PO2",
            title="Problem analysis",
            statement="Identify, formulate and analyse complex engineering problems reaching substantiated conclusions.",
        ),
    ]
    session.add_all(pos)

    term = AcademicTerm(
        institution_id=inst.id,
        name="Odd Semester 2026-27",
        academic_year="2026-27",
        term_type=TermType.ODD,
        starts_on=date(2026, 7, 15),
        ends_on=date(2026, 12, 20),
    )
    session.add(term)

    students: list[tuple[User, str]] = []
    rolls: dict[uuid.UUID, str] = {}
    used_names = {name for name, _ in NAMED.values()}
    for i in range(1001, 1061):
        roll = f"24CSE{i}"
        if roll in NAMED:
            name, archetype = NAMED[roll]
        else:
            while True:
                name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
                if name not in used_names:
                    used_names.add(name)
                    break
            archetype = rng.choices(
                ["fluent", "correct_but_slow", "fast_but_error_prone", "slow_and_incorrect"],
                weights=[45, 20, 17, 18],
            )[0]
        email = f"{name.lower().replace(' ', '.')}@aranya.example"
        user = User(
            institution_id=inst.id,
            email=email,
            full_name=name,
            role=UserRole.STUDENT,
            password_hash=password_hash,
        )
        session.add(user)
        await session.flush()
        students.append((user, archetype))
        rolls[user.id] = roll
        session.add(
            StudentProfile(
                user_id=user.id,
                institution_id=inst.id,
                programme_id=programme.id,
                admission_year=2024,
                current_semester=1,
                section="A",
                roll_number=roll,
            )
        )
    await session.flush()

    # One student with UGC compensatory time (20 min/hour).
    pwd_student = students[7][0]
    session.add(
        StudentAccommodation(
            student_id=pwd_student.id,
            kind=AccommodationKind.COMPENSATORY_TIME,
            time_multiplier=round(80 / 60, 3),
            valid_from=date(2026, 7, 15),
            source="PwD Cell",
            notes="Compensatory time as per UGC guidelines.",
        )
    )

    # --- Course structure (OBE) ----------------------------------------------------------------
    course = Course(
        institution_id=inst.id,
        department_id=chem_dept.id,
        code="CY1101",
        title="Fundamentals of Chemistry",
        lecture_hours=3,
        tutorial_hours=1,
        practical_hours=0,
        credits=4,
        semester_number=1,
    )
    session.add(course)
    await session.flush()
    co_specs = [
        ("CO1", "Explain atomic structure and periodic trends.", 2),
        ("CO2", "Apply the mole concept to convert between mass, moles and particles.", 3),
        ("CO3", "Solve stoichiometric problems, including limiting reagent and yield.", 3),
        ("CO4", "Calculate the concentration of solutions.", 3),
        ("CO5", "Classify chemical reactions and apply gas laws.", 4),
    ]
    cos = {
        code: CourseOutcome(course_id=course.id, code=code, statement=s, bloom_level=b)
        for code, s, b in co_specs
    }
    session.add_all(cos.values())
    await session.flush()
    for code, po_strengths in {
        "CO1": (2, 1),
        "CO2": (3, 2),
        "CO3": (3, 3),
        "CO4": (3, 2),
        "CO5": (2, 2),
    }.items():
        for po, strength in zip(pos, po_strengths, strict=True):
            session.add(
                CoPoMapping(course_outcome_id=cos[code].id, programme_outcome_id=po.id, strength=strength)
            )

    units_spec = [
        (
            "Atomic Structure & Periodicity",
            9,
            ["Subatomic particles & isotopes", "Electron configuration", "Periodic trends"],
            "CO1",
        ),
        (
            "Mole Concept & Molar Mass",
            8,
            ["Avogadro's number & the mole", "Molar mass", "Mass–mole–particle conversions"],
            "CO2",
        ),
        (
            "Stoichiometry & Limiting Reagent",
            10,
            [
                "Balancing equations",
                "Mole ratios & multi-step conversions",
                "Limiting reagent",
                "Percent yield",
            ],
            "CO3",
        ),
        ("Solutions & Concentration", 7, ["Molarity & molality", "Dilution"], "CO4"),
        ("Chemical Reactions & Gaseous State", 8, ["Types of chemical reactions", "Gas laws"], "CO5"),
    ]
    topics: dict[str, Topic] = {}
    for seq, (title, hours, topic_titles, co_code) in enumerate(units_spec, start=1):
        unit = SyllabusUnit(course_id=course.id, sequence=seq, title=title, planned_hours=hours)
        session.add(unit)
        await session.flush()
        for tseq, ttitle in enumerate(topic_titles, start=1):
            topic = Topic(unit_id=unit.id, sequence=tseq, title=ttitle, approved=ttitle != "Percent yield")
            session.add(topic)
            await session.flush()
            session.add(TopicOutcomeLink(topic_id=topic.id, course_outcome_id=cos[co_code].id))
            topics[ttitle] = topic
    for dependent, prereq in [
        ("Mole ratios & multi-step conversions", "Mass–mole–particle conversions"),
        ("Limiting reagent", "Mole ratios & multi-step conversions"),
        ("Percent yield", "Limiting reagent"),
        ("Molarity & molality", "Molar mass"),
    ]:
        session.add(TopicPrerequisite(topic_id=topics[dependent].id, prerequisite_topic_id=topics[prereq].id))

    offering = CourseOffering(
        course_id=course.id, term_id=term.id, programme_id=programme.id, section="A", faculty_id=faculty.id
    )
    session.add(offering)
    await session.flush()
    session.add_all([Enrolment(offering_id=offering.id, student_id=u.id) for u, _ in students])
    # Attainment: what the faculty did about the results so far ("action taken" in the course file).
    session.add_all(
        [
            AttainmentAction(
                offering_id=offering.id,
                course_outcome_id=cos["CO3"].id,
                observation=(
                    "After Unit Test 2, CO3 was the weakest outcome: many students used the masses directly "
                    "and ignored the mole ratio in the balanced equation."
                ),
                action=(
                    "A 20-minute re-teach on mole ratios with one worked example, then four practice problems "
                    "as homework. Checked again in Unit Test 3."
                ),
                status=ActionStatus.DONE,
                done_on=date(2026, 10, 6),
                created_by=faculty.id,
            ),
            AttainmentAction(
                offering_id=offering.id,
                course_outcome_id=cos["CO1"].id,
                observation="No test so far has a question tagged with CO1, so its attainment can't be shown.",
                action=(
                    "Set two CO1 questions in Mid-Semester Examination 2, and tag the atomic-structure "
                    "questions already in the bank with CO1."
                ),
                status=ActionStatus.PLANNED,
                created_by=faculty.id,
            ),
        ]
    )

    # --- Privacy notices & consent -------------------------------------------------------------
    notice = PrivacyNotice(
        institution_id=inst.id,
        purpose=ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE,
        version="2026.1",
        body=(
            "During online assessments Pathwise records the time you spend on each question, how you move "
            "between questions, when you change an answer, and for written answers how many characters were "
            "typed, pasted or deleted (never what you typed). This is used to give you and your faculty feedback "
            "on how you approach questions, and so your faculty can see whether written answers were written in "
            "the exam. It never changes your marks. Pathwise does not use your "
            "webcam, microphone or screen, and records nothing outside the assessment. You may withdraw consent "
            "at any time; you can still take assessments without it. Grievance Officer: grievance@aranya.example."
        ),
        effective_from=ist(2026, 7, 15),
    )
    session.add(notice)
    session.add(
        PrivacyNotice(
            institution_id=inst.id,
            purpose=ConsentPurpose.CONFIDENCE_RATING,
            version="2026.1",
            body="Optionally rate your confidence on each question. Used only for your personal feedback.",
            effective_from=ist(2026, 7, 15),
        )
    )
    await session.flush()
    decliners = {students[3][0].id, students[41][0].id}
    consents: dict[uuid.UUID, uuid.UUID] = {}
    for user, _ in students:
        if user.id in decliners:
            continue
        consent = ConsentRecord(
            user_id=user.id,
            notice_id=notice.id,
            purpose=ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE,
            granted_at=ist(2026, 8, 1),
        )
        session.add(consent)
        await session.flush()
        consents[user.id] = consent.id

    # --- Question bank -------------------------------------------------------------------------
    by_stem: dict[str, Question] = {}

    async def add_question(g: chem.GeneratedQuestion, *, reuse: bool = True) -> Question:
        """Create a bank question, or reuse an identical one: a bank never holds the same question twice.

        The deliberately ambiguous item is always its own question (its statistics are part of the demo).
        """
        if reuse and not g.ambiguous and g.stem in by_stem:
            return by_stem[g.stem]
        q = Question(
            course_id=course.id,
            topic_id=topics[g.topic].id,
            course_outcome_id=cos[g.co].id,
            author_id=faculty.id,
            question_type=QuestionType(g.question_type),
            stem=g.stem,
            explanation=g.explanation,
            difficulty=Difficulty(g.difficulty),
            cognitive_demand=CognitiveDemand(g.demand),
            bloom_level=g.bloom,
            expected_time_seconds=g.expected_seconds,
            skills=g.skills,
            default_marks=2,
            numeric_answer=g.numeric_answer,
            numeric_tolerance=g.numeric_tolerance,
            answer_unit=g.unit,
            source=QuestionSource.FACULTY,
            status=QuestionStatus.APPROVED,
            options=[
                QuestionOption(
                    label=o.label, body=o.body, is_correct=o.is_correct, distractor_rationale=o.rationale
                )
                for o in g.options
            ],
        )
        session.add(q)
        await session.flush()
        if g.ambiguous:
            ambiguous_items.add(q.id)
        by_stem.setdefault(g.stem, q)
        return q

    ambiguous_items: set[uuid.UUID] = set()
    compounds = list(chem.COMPOUNDS)
    rng.shuffle(compounds)
    ut1 = [
        *[chem.molar_mass_question(rng, c) for c in compounds[:4]],
        *[chem.moles_from_mass_question(rng, c) for c in compounds[4:7]],
        *[chem.avogadro_question(rng, c) for c in compounds[7:10]],
    ]
    ut2 = [
        *[chem.balancing_question(rng, i) for i in range(3, 6)],
        *[chem.stoichiometry_question(rng, i) for i in range(3, 7)],
        *[chem.moles_from_mass_question(rng, c) for c in compounds[:3]],
    ]
    mse1 = [
        chem.molar_mass_question(rng, compounds[10]),
        chem.molar_mass_question(rng, compounds[11]),
        chem.moles_from_mass_question(rng, compounds[8]),
        chem.moles_from_mass_question(rng, compounds[9]),
        chem.avogadro_question(rng, compounds[0]),
        *[chem.balancing_question(rng, i) for i in range(3)],
        *[chem.stoichiometry_question(rng, i) for i in range(7)],
        *[chem.limiting_mcq_question(rng, i) for i in range(3)],
        chem.ambiguous_limiting_question(),
        *[chem.limiting_numeric_question(rng, i) for i in range(3)],
        *[chem.reaction_type_question(rng, i) for i in range(3)],
    ]
    quiz3 = [
        *[chem.molarity_question(rng, i) for i in range(4)],
        *[chem.dilution_question(rng, i) for i in range(4)],
    ]
    banks = {}
    for name, gens in {"ut1": ut1, "ut2": ut2, "mse1": mse1, "quiz3": quiz3}.items():
        banks[name] = [await add_question(g) for g in gens]
    # Diagnostic paper for the 10 scenario students (separate RNG: other assessments are unchanged)
    diagnostic_rng = random.Random(7)
    # A faculty member builds it from the existing bank where a question already exists, so the bank
    # never holds the same question twice.
    existing = set(by_stem)
    banks["ut3"] = [await add_question(g, reuse=True) for g in sc.diagnostic_paper(diagnostic_rng)]
    for q in banks["ut3"]:
        if q.stem not in existing:
            q.default_marks = 1
    # Extra unused bank items (practice pool / MSE-2 drafts)
    for i in range(4):
        await add_question(chem.reaction_type_question(rng, i + 3), reuse=True)

    # --- Assessments ---------------------------------------------------------------------------
    async def make_assessment(
        title: str,
        code: str,
        kind: AssessmentType,
        opens: datetime,
        minutes: int,
        questions: list[Question],
        marks: float,
        status: AssessmentStatus,
    ) -> Assessment:
        a = Assessment(
            offering_id=offering.id,
            created_by=faculty.id,
            title=title,
            short_code=code,
            assessment_type=kind,
            status=AssessmentStatus.DRAFT,
            duration_minutes=minutes,
            opens_at=opens,
            closes_at=opens + timedelta(hours=12),
            shuffle_items=False,
            blueprint={
                "difficulty_mix": {"easy": 0.3, "medium": 0.5, "hard": 0.2},
                "min_application_share": 0.3,
            },
        )
        session.add(a)
        await session.flush()
        session.add_all(
            [
                AssessmentItem(assessment_id=a.id, question_id=q.id, position=i, marks=marks)
                for i, q in enumerate(questions, start=1)
            ]
        )
        a.status, a.published_at = status, opens - timedelta(days=3)
        await session.flush()
        return a

    a_ut1 = await make_assessment(
        "Unit Test 1",
        "UT-1",
        AssessmentType.UNIT_TEST,
        ist(2026, 8, 18, 10),
        30,
        banks["ut1"],
        2.5,
        AssessmentStatus.CLOSED,
    )
    a_ut2 = await make_assessment(
        "Unit Test 2",
        "UT-2",
        AssessmentType.UNIT_TEST,
        ist(2026, 9, 22, 10),
        30,
        banks["ut2"],
        2.5,
        AssessmentStatus.CLOSED,
    )
    a_ut3 = await make_assessment(
        sc.DIAGNOSTIC_TITLE,
        sc.DIAGNOSTIC_CODE,
        AssessmentType.UNIT_TEST,
        ist(2026, 11, 10, 10),
        sc.DIAGNOSTIC_MINUTES,
        banks["ut3"],
        1,
        AssessmentStatus.CLOSED,
    )
    a_ut3.shuffle_items = True
    a_mse1 = await make_assessment(
        "Mid-Semester Examination 1",
        "MSE-1",
        AssessmentType.MID_SEMESTER,
        ist(2026, 11, 26, 9),
        75,
        banks["mse1"],
        2,
        AssessmentStatus.CLOSED,
    )
    now = datetime.now(UTC)
    a_quiz3 = await make_assessment(
        "Quiz 3 · Solutions",
        "QZ-3",
        AssessmentType.QUIZ,
        now - timedelta(hours=1),
        20,
        banks["quiz3"],
        1.25,
        AssessmentStatus.PUBLISHED,
    )
    a_quiz3.closes_at = now + timedelta(days=7)
    session.add(
        Assessment(
            offering_id=offering.id,
            created_by=faculty.id,
            title="Mid-Semester Examination 2",
            short_code="MSE-2",
            assessment_type=AssessmentType.MID_SEMESTER,
            duration_minutes=90,
            opens_at=ist(2026, 12, 14, 9),
            closes_at=ist(2026, 12, 14, 21),
        )
    )
    await session.flush()

    # --- Simulated attempts --------------------------------------------------------------------
    multipliers = {pwd_student.id: round(80 / 60, 3)}
    stages = {a_ut1.id: 0, a_ut2.id: 1, a_mse1.id: 2}
    for assessment in [a_ut1, a_ut2, a_ut3, a_mse1]:
        stage = stages.get(assessment.id, 1)
        items = list(
            await session.scalars(
                select(AssessmentItem)
                .where(AssessmentItem.assessment_id == assessment.id)
                .order_by(AssessmentItem.position)
            )
        )
        questions = {
            q.id: q
            for q in await session.scalars(
                select(Question).where(Question.id.in_([i.question_id for i in items]))
            )
        }
        if assessment.id == a_ut3.id:
            await simulate_diagnostic(session, assessment, items, questions, students, consents, multipliers)
        for user, archetype in students if assessment.id != a_ut3.id else []:
            if rng.random() < 0.03 and user.full_name not in {n for n, _ in NAMED.values()}:
                continue  # absent
            await simulate_attempt(
                session,
                rng,
                assessment,
                items,
                questions,
                user,
                archetype,
                stage,
                consents.get(user.id),
                multipliers.get(user.id, 1.0),
                ambiguous_items,
                topics["Limiting reagent"].id,
            )
        await session.flush()
        fac = actor_for(faculty)
        await analytics_service.run_analysis(session, fac, assessment.id, get_settings())
        assessment.status = AssessmentStatus.RESULTS_RELEASED
        assessment.results_released_at = (
            assessment.closes_at + timedelta(days=2) if assessment.closes_at else now
        )
        await session.flush()
        log.info("seeded_assessment", title=assessment.title)

    # Written answers (rubric marking) and a paper exam with question-wise marks.
    await seed_written(
        session,
        actor=actor_for(faculty),
        offering=offering,
        faculty=faculty,
        students=[(user, ARCHETYPES[archetype].p_correct) for user, archetype in students],
        topics=topics,
        cos=cos,
        paper_mcqs=[banks["ut1"][0], banks["ut1"][5], banks["ut2"][4], banks["ut2"][8]],
        opens={"WT-1": ist(2026, 10, 13, 10), "UT-4P": ist(2026, 10, 27, 10), "CT-2": ist(2026, 11, 28, 10)},
        moderator=actor_for(moderator),
        consents=consents,
    )
    log.info("seeded_written_and_paper_tests")


# Scenario students in "Unit Test 3 · Diagnostic" (index into the 60 seeded students; 7 has PwD time)
SCENARIO_SEATS = {
    "fluent": 1,
    "slow": 5,
    "rapid": 9,
    "misconception": 13,
    "prerequisite": 16,
    "slips": 22,
    "second_guess": 27,
    "time_trouble": 35,
    "fatigue": 38,
    "pwd": 7,
}
ARCHETYPE_BEHAVIOUR = {
    "fluent": Behaviour("fluent", ability=1.8, concept_pace=0.85, application_pace=0.9),
    "fluent_one_gap": Behaviour("fluent_one_gap", ability=2.0, topic_penalties=(("Limiting reagent", 2.5),)),
    "correct_but_slow": Behaviour("correct_but_slow", ability=1.4, concept_pace=1.05, application_pace=1.6),
    "fast_but_error_prone": Behaviour(
        "fast_but_error_prone", ability=-0.2, concept_pace=0.6, application_pace=0.65, slip_rate=0.1
    ),
    "slow_and_incorrect": Behaviour(
        "slow_and_incorrect", ability=-0.6, concept_pace=1.4, application_pace=1.5
    ),
}


async def simulate_diagnostic(
    session: AsyncSession,
    assessment: Assessment,
    items: list[AssessmentItem],
    questions: dict[uuid.UUID, Question],
    students: list[tuple[User, str]],
    consents: dict[uuid.UUID, uuid.UUID],
    multipliers: dict[uuid.UUID, float],
) -> None:
    """The 10 scenario students plus everyone else, driven by the behaviour simulator."""
    drng = random.Random(3030)
    seat_to_scenario = {
        seat: next(s for s in sc.SCENARIOS if s.key == key) for key, seat in SCENARIO_SEATS.items()
    }
    topic_title = {
        t.id: t.title
        for t in await session.scalars(
            select(Topic).where(Topic.id.in_({q.topic_id for q in questions.values()}))
        )
    }
    sims = []
    for item in items:
        q = questions[item.question_id]
        sims.append(
            SimItem(
                str(item.id),
                item.position,
                topic_title[q.topic_id],
                q.difficulty.value,
                q.cognitive_demand.value,
                q.expected_time_seconds,
                q.question_type.value,
                tuple(
                    SimOption(str(o.id), o.is_correct, (o.distractor_rationale or "").lower() or None)
                    for o in q.options
                ),
                q.numeric_answer,
            )
        )
    assert assessment.opens_at is not None
    for index, (user, archetype) in enumerate(students):
        scenario = seat_to_scenario.get(index)
        if scenario:
            behaviour = scenario.behaviour
        else:
            base = ARCHETYPE_BEHAVIOUR[archetype]
            behaviour = replace(base, name=f"{archetype}-{index}", ability=base.ability + drng.gauss(0, 0.4))
            # Real classes share misconceptions and prerequisite gaps; give some weaker students each, so
            # the class report has re-teach groups to show.
            if archetype in {"fast_but_error_prone", "slow_and_incorrect"}:
                if index % 3 == 0:
                    behaviour = replace(behaviour, trap=sc.MOLE_RATIO_TRAP, trap_rate=0.6)
                elif index % 3 == 1:
                    behaviour = replace(
                        behaviour,
                        topic_penalties=((sc.ROOT_TOPIC, 3.0), ("Mole ratios & multi-step conversions", 2.0)),
                    )
        multiplier = multipliers.get(user.id, 1.0)
        if multiplier != behaviour.multiplier:
            behaviour = replace(behaviour, multiplier=multiplier)
        order = sims[:]
        drng.shuffle(order)
        allowed = int(assessment.duration_minutes * 60_000 * multiplier)
        plan = plan_attempt(order, behaviour, drng, allowed)
        started = assessment.opens_at + timedelta(minutes=drng.randint(0, 60))
        consent_id = consents.get(user.id)
        attempt = Attempt(
            assessment_id=assessment.id,
            student_id=user.id,
            consent_id=consent_id,
            interaction_capture_enabled=consent_id is not None,
            attempt_number=1,
            started_at=started,
            deadline_at=started + timedelta(milliseconds=allowed),
            time_multiplier=multiplier,
            item_order=[uuid.UUID(s.item_id) for s in order],
            option_order={},
            status=AttemptStatus.IN_PROGRESS,
        )
        session.add(attempt)
        await session.flush()
        for item_id, ans in plan.answers.items():
            session.add(
                Response(
                    attempt_id=attempt.id,
                    item_id=uuid.UUID(item_id),
                    selected_option_ids=[uuid.UUID(o) for o in ans.option_ids],
                    numeric_value=ans.value,
                    confidence=Confidence(ans.confidence) if ans.confidence else None,
                )
            )
        if consent_id is not None:
            session.add_all(
                [
                    InteractionEvent(
                        attempt_id=attempt.id,
                        item_id=uuid.UUID(item) if item else None,
                        sequence_no=seq,
                        event_type=etype,
                        client_offset_ms=offset,
                        payload=payload,
                        client_info="seed",
                    )
                    for seq, (etype, item, offset, payload) in enumerate(plan.events)
                ]
            )
        await session.flush()
        await attempts_service._finalise(
            session,
            attempt,
            submitted_at=started + timedelta(milliseconds=plan.submit_offset_ms),
            status=AttemptStatus.AUTO_SUBMITTED if plan.timed_out else AttemptStatus.SUBMITTED,
        )


def _forced_wrong(
    user: User, assessment: Assessment, items: list[AssessmentItem], questions: dict[uuid.UUID, Question]
) -> set[uuid.UUID] | None:
    """Exact outcomes for the prototype's named students (Arjun & Ananya both score 80 % in MSE-1)."""
    code = assessment.short_code
    application = [
        i.id for i in items if questions[i.question_id].cognitive_demand == CognitiveDemand.APPLICATION
    ]
    hard = [i.id for i in items if questions[i.question_id].difficulty == Difficulty.HARD]
    if user.full_name == "Arjun Sharma":
        wrong_count = {"UT-1": 4, "UT-2": 3, "MSE-1": 5}.get(code or "", 0)  # 62 % → 74 % → 80 %
        pool = hard + [i for i in application if i not in hard]
        return set(pool[:wrong_count]) if code == "MSE-1" else set(i.id for i in items[-wrong_count:])
    if user.full_name == "Ananya Rao" and code == "MSE-1":
        spread = [items[k].id for k in (2, 9, 14, 19, 23)]  # errors spread evenly
        return set(spread)
    return None


async def simulate_attempt(
    session: AsyncSession,
    rng: random.Random,
    assessment: Assessment,
    items: list[AssessmentItem],
    questions: dict[uuid.UUID, Question],
    user: User,
    archetype_name: str,
    stage: int,
    consent_id: uuid.UUID | None,
    multiplier: float,
    ambiguous_items: set[uuid.UUID],
    limiting_topic_id: uuid.UUID,
) -> None:
    arch = ARCHETYPES[archetype_name]
    assert assessment.opens_at is not None
    started = assessment.opens_at + timedelta(minutes=rng.randint(0, 90), seconds=rng.randint(0, 59))
    limit_ms = int(assessment.duration_minutes * 60_000 * multiplier)
    capture = consent_id is not None
    forced = _forced_wrong(user, assessment, items, questions)
    growth_penalty = arch.growth * (2 - stage) / 2  # improves across UT-1 → UT-2 → MSE-1
    attempt = Attempt(
        assessment_id=assessment.id,
        student_id=user.id,
        consent_id=consent_id,
        interaction_capture_enabled=capture,
        attempt_number=1,
        started_at=started,
        deadline_at=started + timedelta(milliseconds=limit_ms),
        time_multiplier=multiplier,
        item_order=[i.id for i in items],
        option_order={},
        status=AttemptStatus.IN_PROGRESS,
    )
    session.add(attempt)
    await session.flush()

    plan = []
    for item in items:
        q = questions[item.question_id]
        p = arch.p_correct - growth_penalty
        p += {"easy": 0.08, "medium": 0.0, "hard": -0.15}[q.difficulty.value]
        if q.topic_id == limiting_topic_id:
            p -= 0.08 if archetype_name != "fluent_one_gap" else 0.55  # Fatima: strong except this topic
        correct = rng.random() < max(0.05, min(0.98, p))
        if forced is not None:
            correct = item.id not in forced
        ratio_mean = (
            arch.application_ratio
            if q.cognitive_demand == CognitiveDemand.APPLICATION
            else arch.concept_ratio
        )
        ratio = math.exp(rng.gauss(math.log(ratio_mean), 0.25))
        dwell = int(ratio * q.expected_time_seconds * 1000 * multiplier)
        plan.append((item, q, correct, dwell))

    events: list[tuple[str, uuid.UUID | None, int, dict[str, str]]] = [("session_start", None, 0, {})]
    responses: dict[uuid.UUID, Response] = {}
    t, deferred = 0, []

    def choose(q: Question, correct: bool, ambiguous_strong: bool) -> tuple[list[uuid.UUID], float | None]:
        if q.question_type == QuestionType.NUMERIC:
            assert q.numeric_answer is not None
            return [], q.numeric_answer if correct else round(
                q.numeric_answer * rng.choice([0.5, 2.0, 1.25, 0.8]), 3
            )
        right = [o for o in q.options if o.is_correct]
        wrong = [o for o in q.options if not o.is_correct]
        if ambiguous_strong:
            near = next(o for o in wrong if "rounds" in (o.distractor_rationale or ""))
            return [rng.choice([right[0], near]).id], None
        return ([right[0].id] if correct else [rng.choice(wrong).id]), None

    def answer(item: AssessmentItem, q: Question, correct: bool, at: int, dwell: int) -> None:
        strong = (
            forced is None  # named students keep their exact scripted outcomes
            and item.question_id in ambiguous_items
            and archetype_name in ("fluent", "fluent_one_gap", "correct_but_slow")
        )
        final_sel, final_num = choose(q, correct, strong)
        if strong:
            correct_ids = {o.id for o in q.options if o.is_correct}
            correct = set(final_sel) == correct_ids
        changed = rng.random() < arch.change_prob
        final_payload: dict[str, Any] = (
            {"option_ids": [str(o) for o in final_sel]} if final_sel else {"value": final_num}
        )
        if changed:
            # Where they started (separate RNG, so final answers and marks are unaffected).
            trng = random.Random(f"{user.full_name}|{assessment.short_code}|{item.position}")
            if q.question_type == QuestionType.NUMERIC:
                assert q.numeric_answer is not None
                first: dict[str, Any] = (
                    {"value": q.numeric_answer * trng.choice([0.5, 2.0])}
                    if correct
                    else (
                        {"value": q.numeric_answer}
                        if trng.random() < 0.3
                        else {"value": q.numeric_answer * 1.5}
                    )
                )
            else:
                right = [o for o in q.options if o.is_correct]
                wrong = [o for o in q.options if not o.is_correct and o.id not in final_sel] or [
                    o for o in q.options if not o.is_correct
                ]
                if correct:
                    first = {"option_ids": [str(trng.choice(wrong).id)]}
                elif trng.random() < 0.3:
                    first = {"option_ids": [str(right[0].id)]}
                else:
                    first = {"option_ids": [str(trng.choice(wrong).id)]}
            events.append(("answer_select", item.id, at + int(dwell * 0.55), first))
            events.append(("answer_change", item.id, at + int(dwell * 0.9), final_payload))
        else:
            events.append(("answer_select", item.id, at + int(dwell * 0.7), final_payload))
        confidence = None
        if assessment.confidence_rating_enabled and rng.random() < 0.7:
            sure = rng.random() < (
                0.75 if correct else (0.5 if archetype_name == "fast_but_error_prone" else 0.25)
            )
            confidence = Confidence.HIGH if sure else rng.choice([Confidence.LOW, Confidence.MEDIUM])
            events.append(("confidence_set", item.id, at + int(dwell * 0.95), {"value": confidence.value}))
        responses[item.id] = Response(
            attempt_id=attempt.id,
            item_id=item.id,
            selected_option_ids=final_sel,
            numeric_value=final_num,
            confidence=confidence,
        )

    # Students who run out of time leave the remaining questions unanswered (auto-submitted at the deadline).
    timed_out = False
    for item, q, correct, dwell in plan:
        if t + dwell > limit_ms:
            timed_out = True
            break
        events.append(("item_view", item.id, t, {}))
        if q.cognitive_demand == CognitiveDemand.APPLICATION and rng.random() < arch.skip_prob:
            t += min(int(dwell * 0.25), 45_000)
            deferred.append((item, q, correct, int(dwell * 0.8)))
            continue
        answer(item, q, correct, t, dwell)
        t += dwell
    for item, q, correct, dwell in deferred:
        if t + dwell > limit_ms:
            timed_out = True
            break
        events.append(("item_view", item.id, t, {}))
        answer(item, q, correct, t, dwell)
        t += dwell
    if timed_out:
        t = limit_ms
    events.append(("submit", None, t, {}))

    session.add_all(responses.values())
    if capture:
        session.add_all(
            [
                InteractionEvent(
                    attempt_id=attempt.id,
                    item_id=item_id,
                    sequence_no=seq,
                    event_type=etype,
                    client_offset_ms=offset,
                    payload=payload,
                    client_info="seed",
                )
                for seq, (etype, item_id, offset, payload) in enumerate(events)
            ]
        )
    await session.flush()
    await attempts_service._finalise(
        session,
        attempt,
        submitted_at=started + timedelta(milliseconds=t),
        status=AttemptStatus.AUTO_SUBMITTED if timed_out else AttemptStatus.SUBMITTED,
    )


async def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--reset", action="store_true", help="truncate all tables first (local only)")
    parser.add_argument("--seed", type=int, default=2026, help="random seed for reproducible data")
    args = parser.parse_args()

    settings = get_settings()
    configure_logging(settings)
    if settings.environment in (Environment.STAGING, Environment.PRODUCTION):
        raise SystemExit("Refusing to seed demo data outside local/test environments.")

    engine = build_engine(settings)
    factory = build_session_factory(engine)
    async with factory() as session:
        if args.reset:
            await reset(session)
        elif await session.scalar(select(Institution.id).where(Institution.code == "AIT")):
            raise SystemExit("Demo data already exists. Re-run with --reset to recreate it.")
        await seed(session, random.Random(args.seed))
        await session.commit()
    await engine.dispose()
    print(
        "Seed complete. Demo sign-in details are in the module docstring of pathwise/cli/seed.py and in backend/README.md."
    )


if __name__ == "__main__":
    asyncio.run(main())
