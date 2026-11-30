"""Course structure (OBE), terms, offerings, enrolment, course material and PwD provisions."""

from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import BusinessRuleError, ConflictError, NotFoundError
from pathwise.core.storage import LocalStorage
from pathwise.modules.academics import access
from pathwise.modules.academics.models import (
    AcademicTerm,
    CoPoMapping,
    Course,
    CourseMaterial,
    CourseOffering,
    CourseOutcome,
    Enrolment,
    EnrolmentStatus,
    Programme,
    ProgrammeOutcome,
    StudentAccommodation,
    SyllabusUnit,
    Topic,
    TopicOutcomeLink,
    TopicPrerequisite,
)
from pathwise.modules.academics.schemas import (
    AccommodationCreate,
    CoPoMappingIn,
    CoPoMappingOut,
    CourseCreate,
    CourseDetail,
    CourseOut,
    CourseOutcomeCreate,
    CourseOutcomeOut,
    CourseOutcomeUpdate,
    CourseReadiness,
    EnrolledStudentOut,
    EnrolmentResult,
    OfferingCreate,
    OfferingOut,
    ProgrammeCreate,
    ProgrammeOutcomeCreate,
    TermCreate,
    TopicCreate,
    TopicOut,
    TopicUpdate,
    UnitCreate,
    UnitOut,
)
from pathwise.modules.audit.service import record
from pathwise.modules.identity.models import StudentProfile, User, UserRole
from pathwise.modules.question_bank.models import Question

BLOOM_LABELS = {1: "Remember", 2: "Understand", 3: "Apply", 4: "Analyse", 5: "Evaluate", 6: "Create"}
_ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"]
ALLOWED_MATERIAL_TYPES = {
    "application/pdf": ".pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "text/plain": ".txt",
    "text/markdown": ".md",
}


def roman(n: int) -> str:
    return _ROMAN[n] if 0 < n < len(_ROMAN) else str(n)


def course_out(course: Course) -> CourseOut:
    return CourseOut(
        id=course.id,
        code=course.code,
        title=course.title,
        department_id=course.department_id,
        lecture_hours=course.lecture_hours,
        tutorial_hours=course.tutorial_hours,
        practical_hours=course.practical_hours,
        credits=course.credits,
        semester_number=course.semester_number,
        ltpc=f"{course.lecture_hours}-{course.tutorial_hours}-{course.practical_hours}-{course.credits:g}",
    )


def outcome_out(co: CourseOutcome) -> CourseOutcomeOut:
    return CourseOutcomeOut(
        id=co.id,
        code=co.code,
        statement=co.statement,
        bloom_level=co.bloom_level,
        approved=co.approved,
        bloom_label=f"BTL-{co.bloom_level} {BLOOM_LABELS[co.bloom_level]}",
    )


# --- Programmes & terms (admin) ---------------------------------------------------------------


async def create_programme(db: AsyncSession, actor: Actor, data: ProgrammeCreate) -> Programme:
    if await db.scalar(
        select(Programme.id).where(
            Programme.institution_id == actor.institution_id, Programme.code == data.code
        )
    ):
        raise ConflictError(f"Programme {data.code} already exists.")
    programme = Programme(institution_id=actor.institution_id, **data.model_dump())
    db.add(programme)
    await db.flush()
    await record(db, actor, "programme.created", "programme", programme.id)
    return programme


async def list_programmes(db: AsyncSession, actor: Actor) -> list[Programme]:
    rows = await db.scalars(
        select(Programme).where(Programme.institution_id == actor.institution_id).order_by(Programme.code)
    )
    return list(rows)


async def _get_programme(db: AsyncSession, actor: Actor, programme_id: uuid.UUID) -> Programme:
    programme = await db.get(Programme, programme_id)
    if programme is None or programme.institution_id != actor.institution_id:
        raise NotFoundError("Programme not found.")
    return programme


async def add_programme_outcome(
    db: AsyncSession, actor: Actor, programme_id: uuid.UUID, data: ProgrammeOutcomeCreate
) -> ProgrammeOutcome:
    await _get_programme(db, actor, programme_id)
    if await db.scalar(
        select(ProgrammeOutcome.id).where(
            ProgrammeOutcome.programme_id == programme_id, ProgrammeOutcome.code == data.code
        )
    ):
        raise ConflictError(f"{data.code} already exists for this programme.")
    po = ProgrammeOutcome(programme_id=programme_id, **data.model_dump())
    db.add(po)
    await db.flush()
    await record(
        db, actor, "programme_outcome.created", "programme", programme_id, details={"code": data.code}
    )
    return po


async def list_programme_outcomes(
    db: AsyncSession, actor: Actor, programme_id: uuid.UUID
) -> list[ProgrammeOutcome]:
    await _get_programme(db, actor, programme_id)
    rows = await db.scalars(
        select(ProgrammeOutcome)
        .where(ProgrammeOutcome.programme_id == programme_id)
        .order_by(ProgrammeOutcome.code)
    )
    return list(rows)


async def create_term(db: AsyncSession, actor: Actor, data: TermCreate) -> AcademicTerm:
    if await db.scalar(
        select(AcademicTerm.id).where(
            AcademicTerm.institution_id == actor.institution_id, AcademicTerm.name == data.name
        )
    ):
        raise ConflictError(f"Term '{data.name}' already exists.")
    term = AcademicTerm(institution_id=actor.institution_id, **data.model_dump())
    db.add(term)
    await db.flush()
    await record(db, actor, "term.created", "academic_term", term.id, details={"name": data.name})
    return term


async def list_terms(db: AsyncSession, actor: Actor) -> list[AcademicTerm]:
    rows = await db.scalars(
        select(AcademicTerm)
        .where(AcademicTerm.institution_id == actor.institution_id)
        .order_by(AcademicTerm.starts_on.desc())
    )
    return list(rows)


# --- Courses & syllabus -----------------------------------------------------------------------


async def create_course(db: AsyncSession, actor: Actor, data: CourseCreate) -> Course:
    if await db.scalar(
        select(Course.id).where(Course.institution_id == actor.institution_id, Course.code == data.code)
    ):
        raise ConflictError(f"Course {data.code} already exists.")
    course = Course(institution_id=actor.institution_id, **data.model_dump())
    db.add(course)
    await db.flush()
    await record(db, actor, "course.created", "course", course.id, details={"code": data.code})
    return course


async def list_courses(db: AsyncSession, actor: Actor) -> list[Course]:
    stmt = select(Course).where(Course.institution_id == actor.institution_id)
    if actor.is_faculty:
        stmt = stmt.where(
            Course.id.in_(select(CourseOffering.course_id).where(CourseOffering.faculty_id == actor.id))
        )
    elif actor.is_student:
        stmt = stmt.where(
            Course.id.in_(
                select(CourseOffering.course_id)
                .join(Enrolment, Enrolment.offering_id == CourseOffering.id)
                .where(Enrolment.student_id == actor.id, Enrolment.status == EnrolmentStatus.ACTIVE)
            )
        )
    return list(await db.scalars(stmt.order_by(Course.code)))


async def get_course_detail(db: AsyncSession, actor: Actor, course_id: uuid.UUID) -> CourseDetail:
    course = await access.get_course_for_actor(db, actor, course_id)
    units = list(
        await db.scalars(
            select(SyllabusUnit).where(SyllabusUnit.course_id == course_id).order_by(SyllabusUnit.sequence)
        )
    )
    unit_ids = [u.id for u in units]
    topics = (
        list(await db.scalars(select(Topic).where(Topic.unit_id.in_(unit_ids)).order_by(Topic.sequence)))
        if unit_ids
        else []
    )
    topic_ids = [t.id for t in topics]

    co_links: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    prereqs: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    if topic_ids:
        for link in await db.scalars(
            select(TopicOutcomeLink).where(TopicOutcomeLink.topic_id.in_(topic_ids))
        ):
            co_links[link.topic_id].append(link.course_outcome_id)
        for edge in await db.scalars(
            select(TopicPrerequisite).where(TopicPrerequisite.topic_id.in_(topic_ids))
        ):
            prereqs[edge.topic_id].append(edge.prerequisite_topic_id)

    topics_by_unit: dict[uuid.UUID, list[TopicOut]] = defaultdict(list)
    for t in topics:
        topics_by_unit[t.unit_id].append(
            TopicOut(
                id=t.id,
                unit_id=t.unit_id,
                sequence=t.sequence,
                title=t.title,
                approved=t.approved,
                course_outcome_ids=co_links[t.id],
                prerequisite_topic_ids=prereqs[t.id],
            )
        )

    outcomes = list(
        await db.scalars(
            select(CourseOutcome).where(CourseOutcome.course_id == course_id).order_by(CourseOutcome.code)
        )
    )
    mappings = (
        list(
            await db.scalars(
                select(CoPoMapping).where(CoPoMapping.course_outcome_id.in_([o.id for o in outcomes]))
            )
        )
        if outcomes
        else []
    )
    base = course_out(course)
    return CourseDetail(
        **base.model_dump(),
        units=[
            UnitOut(
                id=u.id,
                sequence=u.sequence,
                title=u.title,
                planned_hours=u.planned_hours,
                roman=roman(u.sequence),
                topics=topics_by_unit[u.id],
            )
            for u in units
        ],
        outcomes=[outcome_out(o) for o in outcomes],
        co_po_mappings=[CoPoMappingOut.model_validate(m) for m in mappings],
    )


async def add_unit(db: AsyncSession, actor: Actor, course_id: uuid.UUID, data: UnitCreate) -> SyllabusUnit:
    await access.ensure_can_edit_course(db, actor, course_id)
    if await db.scalar(
        select(SyllabusUnit.id).where(
            SyllabusUnit.course_id == course_id, SyllabusUnit.sequence == data.sequence
        )
    ):
        raise ConflictError(f"Unit {roman(data.sequence)} already exists for this course.")
    unit = SyllabusUnit(course_id=course_id, **data.model_dump())
    db.add(unit)
    await db.flush()
    return unit


async def _unit_with_course_check(db: AsyncSession, actor: Actor, unit_id: uuid.UUID) -> SyllabusUnit:
    unit = await db.get(SyllabusUnit, unit_id)
    if unit is None:
        raise NotFoundError("Unit not found.")
    await access.ensure_can_edit_course(db, actor, unit.course_id)
    return unit


async def add_topic(db: AsyncSession, actor: Actor, unit_id: uuid.UUID, data: TopicCreate) -> TopicOut:
    unit = await _unit_with_course_check(db, actor, unit_id)
    await _validate_outcomes_belong(db, unit.course_id, data.course_outcome_ids)
    topic = Topic(unit_id=unit_id, sequence=data.sequence, title=data.title, approved=data.approved)
    db.add(topic)
    await db.flush()
    for co_id in data.course_outcome_ids:
        db.add(TopicOutcomeLink(topic_id=topic.id, course_outcome_id=co_id))
    await db.flush()
    return TopicOut(
        id=topic.id,
        unit_id=unit_id,
        sequence=topic.sequence,
        title=topic.title,
        approved=topic.approved,
        course_outcome_ids=data.course_outcome_ids,
    )


async def _validate_outcomes_belong(db: AsyncSession, course_id: uuid.UUID, co_ids: list[uuid.UUID]) -> None:
    if not co_ids:
        return
    found = set(
        await db.scalars(
            select(CourseOutcome.id).where(CourseOutcome.id.in_(co_ids), CourseOutcome.course_id == course_id)
        )
    )
    missing = set(co_ids) - found
    if missing:
        raise BusinessRuleError("Some course outcomes do not belong to this course.")


async def topic_course_id(db: AsyncSession, topic_id: uuid.UUID) -> uuid.UUID:
    course_id = await db.scalar(
        select(SyllabusUnit.course_id)
        .join(Topic, Topic.unit_id == SyllabusUnit.id)
        .where(Topic.id == topic_id)
    )
    if course_id is None:
        raise NotFoundError("Topic not found.")
    return course_id


async def add_prerequisite(
    db: AsyncSession, actor: Actor, topic_id: uuid.UUID, prerequisite_id: uuid.UUID
) -> None:
    course_id = await topic_course_id(db, topic_id)
    await access.ensure_can_edit_course(db, actor, course_id)
    if await topic_course_id(db, prerequisite_id) != course_id:
        raise BusinessRuleError("A prerequisite must be a topic from the same course.")
    if topic_id == prerequisite_id:
        raise BusinessRuleError("A topic cannot be its own prerequisite.")
    if await _creates_cycle(db, topic_id, prerequisite_id):
        raise BusinessRuleError("This prerequisite would create a cycle.")
    exists = await db.get(TopicPrerequisite, (topic_id, prerequisite_id))
    if exists is None:
        db.add(TopicPrerequisite(topic_id=topic_id, prerequisite_topic_id=prerequisite_id))
        await db.flush()


async def _creates_cycle(db: AsyncSession, topic_id: uuid.UUID, prerequisite_id: uuid.UUID) -> bool:
    """Adding prerequisite→topic creates a cycle if topic is already (transitively) a prerequisite of it."""
    frontier, seen = [prerequisite_id], set()
    while frontier:
        current = frontier.pop()
        if current == topic_id:
            return True
        if current in seen:
            continue
        seen.add(current)
        frontier.extend(
            await db.scalars(
                select(TopicPrerequisite.prerequisite_topic_id).where(TopicPrerequisite.topic_id == current)
            )
        )
    return False


async def add_course_outcome(
    db: AsyncSession, actor: Actor, course_id: uuid.UUID, data: CourseOutcomeCreate
) -> CourseOutcome:
    await access.ensure_can_edit_course(db, actor, course_id)
    if await db.scalar(
        select(CourseOutcome.id).where(CourseOutcome.course_id == course_id, CourseOutcome.code == data.code)
    ):
        raise ConflictError(f"{data.code} already exists for this course.")
    co = CourseOutcome(course_id=course_id, **data.model_dump())
    db.add(co)
    await db.flush()
    return co


async def replace_co_po_mappings(
    db: AsyncSession, actor: Actor, course_id: uuid.UUID, mappings: list[CoPoMappingIn]
) -> list[CoPoMapping]:
    await access.ensure_can_edit_course(db, actor, course_id)
    co_ids = list(await db.scalars(select(CourseOutcome.id).where(CourseOutcome.course_id == course_id)))
    if any(m.course_outcome_id not in co_ids for m in mappings):
        raise BusinessRuleError("Every mapping must reference a course outcome of this course.")
    po_ids = {m.programme_outcome_id for m in mappings}
    if po_ids:
        valid_pos = set(
            await db.scalars(
                select(ProgrammeOutcome.id)
                .join(Programme, Programme.id == ProgrammeOutcome.programme_id)
                .where(ProgrammeOutcome.id.in_(po_ids), Programme.institution_id == actor.institution_id)
            )
        )
        if po_ids - valid_pos:
            raise BusinessRuleError("Unknown programme outcome in mapping.")
    if co_ids:
        await db.execute(delete(CoPoMapping).where(CoPoMapping.course_outcome_id.in_(co_ids)))
    rows = [CoPoMapping(**m.model_dump()) for m in mappings]
    db.add_all(rows)
    await db.flush()
    await record(db, actor, "course.co_po_mapping_updated", "course", course_id, details={"count": len(rows)})
    return rows


async def course_readiness(db: AsyncSession, actor: Actor, course_id: uuid.UUID) -> CourseReadiness:
    await access.get_course_for_actor(db, actor, course_id)
    unit_ids = list(await db.scalars(select(SyllabusUnit.id).where(SyllabusUnit.course_id == course_id)))
    topics = list(await db.scalars(select(Topic).where(Topic.unit_id.in_(unit_ids)))) if unit_ids else []
    outcomes = list(await db.scalars(select(CourseOutcome).where(CourseOutcome.course_id == course_id)))
    questions = list(await db.scalars(select(Question).where(Question.course_id == course_id)))

    def pct(part: int, whole: int) -> float:
        return round(100 * part / whole, 1) if whole else 0.0

    return CourseReadiness(
        units=len(unit_ids),
        topics=len(topics),
        topics_approved_pct=pct(sum(t.approved for t in topics), len(topics)),
        outcomes=len(outcomes),
        outcomes_approved_pct=pct(sum(o.approved for o in outcomes), len(outcomes)),
        questions=len(questions),
        questions_fully_tagged_pct=pct(
            sum(q.course_outcome_id is not None for q in questions), len(questions)
        ),
    )


# --- Offerings & enrolment --------------------------------------------------------------------


async def _offering_out(db: AsyncSession, offering: CourseOffering) -> OfferingOut:
    course = await db.get(Course, offering.course_id)
    term = await db.get(AcademicTerm, offering.term_id)
    faculty = await db.get(User, offering.faculty_id)
    count = await db.scalar(
        select(func.count()).where(
            Enrolment.offering_id == offering.id, Enrolment.status == EnrolmentStatus.ACTIVE
        )
    )
    assert course and term and faculty
    return OfferingOut(
        id=offering.id,
        course_id=course.id,
        course_code=course.code,
        course_title=course.title,
        term_id=term.id,
        term_name=term.name,
        section=offering.section,
        faculty_id=faculty.id,
        faculty_name=faculty.full_name,
        programme_id=offering.programme_id,
        student_count=count or 0,
    )


async def create_offering(db: AsyncSession, actor: Actor, data: OfferingCreate) -> OfferingOut:
    await access.get_course_for_actor(db, actor, data.course_id)
    term = await db.get(AcademicTerm, data.term_id)
    if term is None or term.institution_id != actor.institution_id:
        raise NotFoundError("Term not found.")
    faculty = await db.get(User, data.faculty_id)
    if faculty is None or faculty.institution_id != actor.institution_id or faculty.role != UserRole.FACULTY:
        raise BusinessRuleError("faculty_id must be a faculty member of your institute.")
    if await db.scalar(
        select(CourseOffering.id).where(
            CourseOffering.course_id == data.course_id,
            CourseOffering.term_id == data.term_id,
            CourseOffering.section == data.section,
        )
    ):
        raise ConflictError("This course already has that section in this term.")
    offering = CourseOffering(**data.model_dump())
    db.add(offering)
    await db.flush()
    await record(db, actor, "offering.created", "course_offering", offering.id)
    return await _offering_out(db, offering)


async def list_offerings(
    db: AsyncSession, actor: Actor, term_id: uuid.UUID | None = None
) -> list[OfferingOut]:
    stmt = (
        select(CourseOffering)
        .join(Course, Course.id == CourseOffering.course_id)
        .where(Course.institution_id == actor.institution_id)
    )
    if term_id:
        stmt = stmt.where(CourseOffering.term_id == term_id)
    if actor.is_faculty:
        stmt = stmt.where(CourseOffering.faculty_id == actor.id)
    elif actor.is_student:
        stmt = stmt.join(Enrolment, Enrolment.offering_id == CourseOffering.id).where(
            Enrolment.student_id == actor.id, Enrolment.status == EnrolmentStatus.ACTIVE
        )
    offerings = list(await db.scalars(stmt.order_by(Course.code, CourseOffering.section)))
    return [await _offering_out(db, o) for o in offerings]


async def get_offering(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> OfferingOut:
    return await _offering_out(db, await access.get_offering_for_actor(db, actor, offering_id))


async def enrol_by_roll_numbers(
    db: AsyncSession, actor: Actor, offering_id: uuid.UUID, roll_numbers: list[str]
) -> EnrolmentResult:
    await access.ensure_teaches_offering(db, actor, offering_id)
    normalised = sorted({r.strip().upper() for r in roll_numbers if r.strip()})
    profiles = list(
        await db.scalars(
            select(StudentProfile).where(
                StudentProfile.institution_id == actor.institution_id,
                func.upper(StudentProfile.roll_number).in_(normalised),
            )
        )
    )
    found = {p.roll_number.upper(): p.user_id for p in profiles}
    existing = (
        set(
            await db.scalars(
                select(Enrolment.student_id).where(
                    Enrolment.offering_id == offering_id, Enrolment.student_id.in_(found.values())
                )
            )
        )
        if found
        else set()
    )
    new_ids = [sid for sid in found.values() if sid not in existing]
    db.add_all([Enrolment(offering_id=offering_id, student_id=sid) for sid in new_ids])
    await db.flush()
    await record(
        db, actor, "enrolment.bulk_added", "course_offering", offering_id, details={"count": len(new_ids)}
    )
    return EnrolmentResult(
        enrolled=len(new_ids),
        already_enrolled=len(existing),
        not_found=[r for r in normalised if r not in found],
    )


async def list_students(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> list[EnrolledStudentOut]:
    await access.ensure_teaches_offering(db, actor, offering_id)
    rows = await db.execute(
        select(User, StudentProfile, Enrolment)
        .join(Enrolment, Enrolment.student_id == User.id)
        .join(StudentProfile, StudentProfile.user_id == User.id)
        .where(Enrolment.offering_id == offering_id)
        .order_by(StudentProfile.roll_number)
    )
    return [
        EnrolledStudentOut(
            student_id=u.id, full_name=u.full_name, roll_number=p.roll_number, email=u.email, status=e.status
        )
        for u, p, e in rows.all()
    ]


# --- Course material (local storage) ----------------------------------------------------------


async def upload_material(
    db: AsyncSession,
    actor: Actor,
    storage: LocalStorage,
    course_id: uuid.UUID,
    *,
    filename: str,
    media_type: str,
    data: bytes,
    max_bytes: int,
) -> CourseMaterial:
    await access.ensure_can_edit_course(db, actor, course_id)
    if media_type not in ALLOWED_MATERIAL_TYPES:
        raise BusinessRuleError("Upload a PDF, DOCX, PPTX, TXT or Markdown file.")
    if not data:
        raise BusinessRuleError("The file is empty.")
    if len(data) > max_bytes:
        raise BusinessRuleError(f"Files must be under {max_bytes // (1024 * 1024)} MB.")
    stored = storage.put(f"courses/{course_id}", data, ALLOWED_MATERIAL_TYPES[media_type])
    material = CourseMaterial(
        course_id=course_id,
        uploaded_by=actor.id,
        original_filename=filename[:255],
        storage_key=stored.key,
        media_type=media_type,
        size_bytes=stored.size_bytes,
        sha256=stored.sha256,
    )
    db.add(material)
    await db.flush()
    await record(db, actor, "course_material.uploaded", "course_material", material.id)
    return material


async def list_materials(db: AsyncSession, actor: Actor, course_id: uuid.UUID) -> list[CourseMaterial]:
    await access.get_course_for_actor(db, actor, course_id)
    rows = await db.scalars(
        select(CourseMaterial)
        .where(CourseMaterial.course_id == course_id)
        .order_by(CourseMaterial.created_at.desc())
    )
    return list(rows)


# --- PwD provisions ---------------------------------------------------------------------------


async def add_accommodation(
    db: AsyncSession, actor: Actor, student_id: uuid.UUID, data: AccommodationCreate
) -> StudentAccommodation:
    student = await db.get(User, student_id)
    if student is None or student.institution_id != actor.institution_id or student.role != UserRole.STUDENT:
        raise NotFoundError("Student not found.")
    row = StudentAccommodation(student_id=student_id, **data.model_dump())
    db.add(row)
    await db.flush()
    await record(db, actor, "accommodation.added", "user", student_id, details={"kind": data.kind.value})
    return row


async def list_accommodations(
    db: AsyncSession, actor: Actor, student_id: uuid.UUID
) -> list[StudentAccommodation]:
    student = await db.get(User, student_id)
    if student is None or student.institution_id != actor.institution_id:
        raise NotFoundError("Student not found.")
    rows = await db.scalars(select(StudentAccommodation).where(StudentAccommodation.student_id == student_id))
    return list(rows)


async def active_time_multiplier(db: AsyncSession, student_id: uuid.UUID, on: date) -> float:
    """Largest active time multiplier for the student (1.0 when none)."""
    value = await db.scalar(
        select(func.max(StudentAccommodation.time_multiplier)).where(
            StudentAccommodation.student_id == student_id,
            StudentAccommodation.valid_from <= on,
            (StudentAccommodation.valid_to.is_(None)) | (StudentAccommodation.valid_to >= on),
        )
    )
    return float(value) if value else 1.0


async def update_topic(db: AsyncSession, actor: Actor, topic_id: uuid.UUID, data: TopicUpdate) -> Topic:
    course_id = await topic_course_id(db, topic_id)
    await access.ensure_can_edit_course(db, actor, course_id)
    topic = await db.get(Topic, topic_id)
    assert topic is not None
    changes = data.model_dump(exclude_none=True)
    for key, value in changes.items():
        setattr(topic, key, value)
    await db.flush()
    await record(db, actor, "topic.updated", "topic", topic.id, details=changes)
    return topic


async def update_course_outcome(
    db: AsyncSession, actor: Actor, outcome_id: uuid.UUID, data: CourseOutcomeUpdate
) -> CourseOutcome:
    co = await db.get(CourseOutcome, outcome_id)
    if co is None:
        raise NotFoundError("Course outcome not found.")
    await access.ensure_can_edit_course(db, actor, co.course_id)
    changes = data.model_dump(exclude_none=True)
    for key, value in changes.items():
        setattr(co, key, value)
    await db.flush()
    await record(db, actor, "course_outcome.updated", "course_outcome", co.id, details=changes)
    return co
