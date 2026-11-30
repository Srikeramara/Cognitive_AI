import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import PASSWORD, login, make_institution

pytestmark = pytest.mark.integration


async def test_login_me_and_failures(client: AsyncClient, db: AsyncSession) -> None:
    await make_institution(db, "AIT")
    headers = await login(client, "ait", "ADMIN@ait.example")  # institute code and email are case-insensitive
    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200 and me.json()["role"] == "admin"
    assert me.headers["X-Request-ID"]

    bad = await client.post(
        "/api/v1/auth/login",
        json={"institution_code": "AIT", "email": "admin@ait.example", "password": "nope"},
    )
    assert bad.status_code == 401
    assert bad.headers["content-type"].startswith("application/problem+json")
    assert bad.json()["detail"] == "Incorrect email or password."

    unknown = await client.post(
        "/api/v1/auth/login",
        json={"institution_code": "XYZ", "email": "admin@ait.example", "password": PASSWORD},
    )
    assert unknown.status_code == 401
    assert (await client.get("/api/v1/auth/me")).status_code == 401
    assert (await client.get("/api/v1/auth/me", headers={"Authorization": "Bearer junk"})).status_code == 401


async def test_validation_errors_use_problem_json(client: AsyncClient, db: AsyncSession) -> None:
    await make_institution(db)
    headers = await login(client, "AIT", "admin@ait.example")
    r = await client.post(
        "/api/v1/users",
        headers=headers,
        json={"email": "x@y.in", "full_name": "S", "role": "student", "password": "short"},
    )
    assert r.status_code == 422
    body = r.json()
    assert body["title"] == "Request validation failed" and body["errors"]


async def test_students_cannot_use_staff_endpoints_and_tenants_are_isolated(
    client: AsyncClient, db: AsyncSession
) -> None:
    await make_institution(db, "AIT")
    await make_institution(db, "BIT")
    a_admin = await login(client, "AIT", "admin@ait.example")
    b_admin = await login(client, "BIT", "admin@bit.example")

    course = await client.post(
        "/api/v1/courses", headers=a_admin, json={"code": "CY1101", "title": "Chemistry"}
    )
    assert course.status_code == 201
    course_id = course.json()["id"]

    # Another institute cannot see it, even by id.
    assert (await client.get(f"/api/v1/courses/{course_id}", headers=b_admin)).status_code == 404
    assert (await client.get("/api/v1/courses", headers=b_admin)).json() == []

    student = await client.post(
        "/api/v1/users",
        headers=a_admin,
        json={
            "email": "arjun@ait.example",
            "full_name": "Arjun Sharma",
            "role": "student",
            "password": PASSWORD,
            "student_profile": {"roll_number": "24CSE1047", "admission_year": 2024},
        },
    )
    assert student.status_code == 201
    s = await login(client, "AIT", "arjun@ait.example")
    assert (await client.get("/api/v1/users", headers=s)).status_code == 403
    assert (
        await client.post("/api/v1/courses", headers=s, json={"code": "X1", "title": "X"})
    ).status_code == 403

    dup = await client.post(
        "/api/v1/users",
        headers=a_admin,
        json={
            "email": "other@ait.example",
            "full_name": "Other",
            "role": "student",
            "password": PASSWORD,
            "student_profile": {"roll_number": "24CSE1047", "admission_year": 2024},
        },
    )
    assert dup.status_code == 409
