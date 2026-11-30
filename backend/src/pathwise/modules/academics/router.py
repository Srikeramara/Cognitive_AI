from __future__ import annotations

import uuid

from fastapi import APIRouter, Request, UploadFile, status

from pathwise.api.deps import AdminActor, AppSettings, CurrentActor, DbSession, StaffActor
from pathwise.core.schemas import Message
from pathwise.modules.academics import service
from pathwise.modules.academics.schemas import (
    AccommodationCreate,
    AccommodationOut,
    CoPoMappingIn,
    CoPoMappingOut,
    CourseCreate,
    CourseDetail,
    CourseOut,
    CourseOutcomeCreate,
    CourseOutcomeOut,
    CourseOutcomeUpdate,
    CourseReadiness,
    EnrolByRollNumbers,
    EnrolledStudentOut,
    EnrolmentResult,
    MaterialOut,
    OfferingCreate,
    OfferingOut,
    PrerequisiteIn,
    ProgrammeCreate,
    ProgrammeOut,
    ProgrammeOutcomeCreate,
    ProgrammeOutcomeOut,
    TermCreate,
    TermOut,
    TopicCreate,
    TopicOut,
    TopicUpdate,
    UnitCreate,
    UnitOut,
)

router = APIRouter(tags=["academics"])


# Programmes & terms
@router.post("/programmes", response_model=ProgrammeOut, status_code=status.HTTP_201_CREATED)
async def create_programme(body: ProgrammeCreate, actor: AdminActor, db: DbSession) -> ProgrammeOut:
    return ProgrammeOut.model_validate(await service.create_programme(db, actor, body))


@router.get("/programmes", response_model=list[ProgrammeOut])
async def list_programmes(actor: CurrentActor, db: DbSession) -> list[ProgrammeOut]:
    return [ProgrammeOut.model_validate(p) for p in await service.list_programmes(db, actor)]


@router.post(
    "/programmes/{programme_id}/outcomes",
    response_model=ProgrammeOutcomeOut,
    status_code=status.HTTP_201_CREATED,
)
async def add_programme_outcome(
    programme_id: uuid.UUID, body: ProgrammeOutcomeCreate, actor: AdminActor, db: DbSession
) -> ProgrammeOutcomeOut:
    return ProgrammeOutcomeOut.model_validate(
        await service.add_programme_outcome(db, actor, programme_id, body)
    )


@router.get("/programmes/{programme_id}/outcomes", response_model=list[ProgrammeOutcomeOut])
async def list_programme_outcomes(
    programme_id: uuid.UUID, actor: CurrentActor, db: DbSession
) -> list[ProgrammeOutcomeOut]:
    return [
        ProgrammeOutcomeOut.model_validate(p)
        for p in await service.list_programme_outcomes(db, actor, programme_id)
    ]


@router.post("/terms", response_model=TermOut, status_code=status.HTTP_201_CREATED)
async def create_term(body: TermCreate, actor: AdminActor, db: DbSession) -> TermOut:
    return TermOut.model_validate(await service.create_term(db, actor, body))


@router.get("/terms", response_model=list[TermOut])
async def list_terms(actor: CurrentActor, db: DbSession) -> list[TermOut]:
    return [TermOut.model_validate(t) for t in await service.list_terms(db, actor)]


# Courses & syllabus
@router.post("/courses", response_model=CourseOut, status_code=status.HTTP_201_CREATED)
async def create_course(body: CourseCreate, actor: AdminActor, db: DbSession) -> CourseOut:
    return service.course_out(await service.create_course(db, actor, body))


@router.get("/courses", response_model=list[CourseOut], summary="Courses visible to the signed-in user")
async def list_courses(actor: CurrentActor, db: DbSession) -> list[CourseOut]:
    return [service.course_out(c) for c in await service.list_courses(db, actor)]


@router.get(
    "/courses/{course_id}", response_model=CourseDetail, summary="Course with units, topics, COs and CO-PO"
)
async def get_course(course_id: uuid.UUID, actor: CurrentActor, db: DbSession) -> CourseDetail:
    return await service.get_course_detail(db, actor, course_id)


@router.get("/courses/{course_id}/readiness", response_model=CourseReadiness, summary="Course setup health")
async def course_readiness(course_id: uuid.UUID, actor: StaffActor, db: DbSession) -> CourseReadiness:
    return await service.course_readiness(db, actor, course_id)


@router.post("/courses/{course_id}/units", response_model=UnitOut, status_code=status.HTTP_201_CREATED)
async def add_unit(course_id: uuid.UUID, body: UnitCreate, actor: StaffActor, db: DbSession) -> UnitOut:
    unit = await service.add_unit(db, actor, course_id, body)
    return UnitOut(
        id=unit.id,
        sequence=unit.sequence,
        title=unit.title,
        planned_hours=unit.planned_hours,
        roman=service.roman(unit.sequence),
    )


@router.post("/units/{unit_id}/topics", response_model=TopicOut, status_code=status.HTTP_201_CREATED)
async def add_topic(unit_id: uuid.UUID, body: TopicCreate, actor: StaffActor, db: DbSession) -> TopicOut:
    return await service.add_topic(db, actor, unit_id, body)


@router.post("/topics/{topic_id}/prerequisites", response_model=Message, status_code=status.HTTP_201_CREATED)
async def add_prerequisite(
    topic_id: uuid.UUID, body: PrerequisiteIn, actor: StaffActor, db: DbSession
) -> Message:
    await service.add_prerequisite(db, actor, topic_id, body.prerequisite_topic_id)
    return Message(message="Prerequisite linked.")


@router.post(
    "/courses/{course_id}/outcomes", response_model=CourseOutcomeOut, status_code=status.HTTP_201_CREATED
)
async def add_course_outcome(
    course_id: uuid.UUID, body: CourseOutcomeCreate, actor: StaffActor, db: DbSession
) -> CourseOutcomeOut:
    return service.outcome_out(await service.add_course_outcome(db, actor, course_id, body))


@router.put(
    "/courses/{course_id}/co-po-mappings", response_model=list[CoPoMappingOut], summary="Replace CO-PO matrix"
)
async def replace_co_po(
    course_id: uuid.UUID, body: list[CoPoMappingIn], actor: StaffActor, db: DbSession
) -> list[CoPoMappingOut]:
    return [
        CoPoMappingOut.model_validate(m)
        for m in await service.replace_co_po_mappings(db, actor, course_id, body)
    ]


# Course material
@router.post(
    "/courses/{course_id}/materials", response_model=MaterialOut, status_code=status.HTTP_201_CREATED
)
async def upload_material(
    course_id: uuid.UUID,
    file: UploadFile,
    request: Request,
    actor: StaffActor,
    db: DbSession,
    settings: AppSettings,
) -> MaterialOut:
    max_bytes = settings.max_upload_mb * 1024 * 1024
    data = await file.read(max_bytes + 1)
    material = await service.upload_material(
        db,
        actor,
        request.app.state.storage,
        course_id,
        filename=file.filename or "upload",
        media_type=file.content_type or "application/octet-stream",
        data=data,
        max_bytes=max_bytes,
    )
    return MaterialOut.model_validate(material)


@router.get("/courses/{course_id}/materials", response_model=list[MaterialOut])
async def list_materials(course_id: uuid.UUID, actor: StaffActor, db: DbSession) -> list[MaterialOut]:
    return [MaterialOut.model_validate(m) for m in await service.list_materials(db, actor, course_id)]


# Offerings & enrolment
@router.post("/offerings", response_model=OfferingOut, status_code=status.HTTP_201_CREATED)
async def create_offering(body: OfferingCreate, actor: AdminActor, db: DbSession) -> OfferingOut:
    return await service.create_offering(db, actor, body)


@router.get("/offerings", response_model=list[OfferingOut], summary="Classes for the signed-in user")
async def list_offerings(
    actor: CurrentActor, db: DbSession, term_id: uuid.UUID | None = None
) -> list[OfferingOut]:
    return await service.list_offerings(db, actor, term_id)


@router.get("/offerings/{offering_id}", response_model=OfferingOut)
async def get_offering(offering_id: uuid.UUID, actor: CurrentActor, db: DbSession) -> OfferingOut:
    return await service.get_offering(db, actor, offering_id)


@router.post(
    "/offerings/{offering_id}/enrolments", response_model=EnrolmentResult, summary="Enrol by roll numbers"
)
async def enrol(
    offering_id: uuid.UUID, body: EnrolByRollNumbers, actor: StaffActor, db: DbSession
) -> EnrolmentResult:
    return await service.enrol_by_roll_numbers(db, actor, offering_id, body.roll_numbers)


@router.get("/offerings/{offering_id}/students", response_model=list[EnrolledStudentOut])
async def list_students(offering_id: uuid.UUID, actor: StaffActor, db: DbSession) -> list[EnrolledStudentOut]:
    return await service.list_students(db, actor, offering_id)


# PwD provisions
@router.post(
    "/students/{student_id}/accommodations",
    response_model=AccommodationOut,
    status_code=status.HTTP_201_CREATED,
)
async def add_accommodation(
    student_id: uuid.UUID, body: AccommodationCreate, actor: AdminActor, db: DbSession
) -> AccommodationOut:
    return AccommodationOut.model_validate(await service.add_accommodation(db, actor, student_id, body))


@router.get("/students/{student_id}/accommodations", response_model=list[AccommodationOut])
async def list_accommodations(
    student_id: uuid.UUID, actor: StaffActor, db: DbSession
) -> list[AccommodationOut]:
    return [
        AccommodationOut.model_validate(a) for a in await service.list_accommodations(db, actor, student_id)
    ]


@router.patch("/topics/{topic_id}", response_model=TopicOut, summary="Rename or approve a topic")
async def update_topic(topic_id: uuid.UUID, body: TopicUpdate, actor: StaffActor, db: DbSession) -> TopicOut:
    topic = await service.update_topic(db, actor, topic_id, body)
    return TopicOut(
        id=topic.id,
        unit_id=topic.unit_id,
        sequence=topic.sequence,
        title=topic.title,
        approved=topic.approved,
    )


@router.patch(
    "/outcomes/{outcome_id}", response_model=CourseOutcomeOut, summary="Edit or approve a course outcome"
)
async def update_course_outcome(
    outcome_id: uuid.UUID, body: CourseOutcomeUpdate, actor: StaffActor, db: DbSession
) -> CourseOutcomeOut:
    return service.outcome_out(await service.update_course_outcome(db, actor, outcome_id, body))
