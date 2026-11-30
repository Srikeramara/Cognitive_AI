"""Authorisation helpers shared across modules: who may see or change a course / offering."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import Actor
from pathwise.core.errors import NotFoundError, PermissionDeniedError
from pathwise.modules.academics.models import Course, CourseOffering, Enrolment, EnrolmentStatus


async def get_course_for_actor(db: AsyncSession, actor: Actor, course_id: uuid.UUID) -> Course:
    course = await db.get(Course, course_id)
    if course is None or course.institution_id != actor.institution_id:
        raise NotFoundError("Course not found.")
    return course


async def ensure_can_edit_course(db: AsyncSession, actor: Actor, course_id: uuid.UUID) -> Course:
    """Admins edit any course in the institute; faculty edit courses they teach in some offering."""
    course = await get_course_for_actor(db, actor, course_id)
    if actor.is_admin:
        return course
    if actor.is_faculty:
        teaches = await db.scalar(
            select(CourseOffering.id).where(
                CourseOffering.course_id == course_id, CourseOffering.faculty_id == actor.id
            )
        )
        if teaches:
            return course
    raise PermissionDeniedError("Only the course faculty or an administrator can change this course.")


async def get_offering_for_actor(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> CourseOffering:
    """Load an offering the actor may see: admin (same institute), its faculty, or an enrolled student."""
    offering = await db.get(CourseOffering, offering_id)
    if offering is None:
        raise NotFoundError("Class not found.")
    course = await db.get(Course, offering.course_id)
    if course is None or course.institution_id != actor.institution_id:
        raise NotFoundError("Class not found.")
    if actor.is_admin or (actor.is_faculty and offering.faculty_id == actor.id):
        return offering
    if actor.is_student:
        enrolled = await db.scalar(
            select(Enrolment.id).where(
                Enrolment.offering_id == offering_id,
                Enrolment.student_id == actor.id,
                Enrolment.status == EnrolmentStatus.ACTIVE,
            )
        )
        if enrolled:
            return offering
    raise NotFoundError("Class not found.")


async def ensure_teaches_offering(db: AsyncSession, actor: Actor, offering_id: uuid.UUID) -> CourseOffering:
    offering = await get_offering_for_actor(db, actor, offering_id)
    if actor.is_admin or offering.faculty_id == actor.id:
        return offering
    raise PermissionDeniedError("Only the faculty teaching this class can do this.")
