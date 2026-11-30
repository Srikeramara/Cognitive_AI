from typing import get_args

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.api.deps import DbSession
from tests.conftest import PASSWORD, login, make_institution

pytestmark = pytest.mark.integration
API = "/api/v1"


def _student(i: int, roll: str | None = None) -> dict[str, object]:
    return {
        "email": f"bulk{i}@ait.example",
        "full_name": f"Bulk Student {i}",
        "role": "student",
        "password": PASSWORD,
        "student_profile": {"roll_number": roll or f"24CSE20{i:02d}", "admission_year": 2024},
    }


async def test_bulk_import_reports_each_row(client: AsyncClient, db: AsyncSession) -> None:
    await make_institution(db)
    admin = await login(client, "AIT", "admin@ait.example")
    result = (
        await client.post(
            f"{API}/users/bulk",
            headers=admin,
            json={
                "users": [_student(1), _student(2), _student(3, roll="24CSE2001")]
            },  # row 3 duplicates roll
        )
    ).json()
    assert result["created"] == 2 and result["failed"] == 1
    assert result["rows"][2]["ok"] is False and "24CSE2001" in result["rows"][2]["error"]
    users = (await client.get(f"{API}/users", headers=admin, params={"role": "student"})).json()
    assert users["total"] == 2  # the failed row left nothing behind


async def test_user_update_password_and_deactivation(client: AsyncClient, db: AsyncSession) -> None:
    _, admin_user = await make_institution(db)
    admin = await login(client, "AIT", "admin@ait.example")
    created = (await client.post(f"{API}/users", headers=admin, json=_student(1))).json()

    reset = await client.patch(
        f"{API}/users/{created['id']}", headers=admin, json={"password": "Brand-New-Pass-1"}
    )
    assert reset.status_code == 200
    s = await login(client, "AIT", "bulk1@ait.example", "Brand-New-Pass-1")

    wrong = await client.post(
        f"{API}/auth/me/password",
        headers=s,
        json={"current_password": "nope", "new_password": "Another-Pass-22"},
    )
    assert wrong.status_code == 422
    ok = await client.post(
        f"{API}/auth/me/password",
        headers=s,
        json={"current_password": "Brand-New-Pass-1", "new_password": "Another-Pass-22"},
    )
    assert ok.status_code == 200

    off = await client.patch(f"{API}/users/{created['id']}", headers=admin, json={"is_active": False})
    assert off.json()["is_active"] is False
    assert (await client.get(f"{API}/auth/me", headers=s)).status_code == 401  # existing token stops working
    self_off = await client.patch(f"{API}/users/{admin_user.id}", headers=admin, json={"is_active": False})
    assert self_off.status_code == 422


async def test_overview_institution_and_notices(client: AsyncClient, db: AsyncSession) -> None:
    await make_institution(db)
    admin = await login(client, "AIT", "admin@ait.example")
    await client.post(f"{API}/users", headers=admin, json=_student(1))

    overview = (await client.get(f"{API}/admin/overview", headers=admin)).json()
    assert overview["students"] == 1 and overview["courses"] == 0 and overview["consent_rate_pct"] == 0.0

    inst = await client.put(
        f"{API}/auth/me/institution",
        headers=admin,
        json={
            "name": "Aranya Institute of Technology",
            "city": "Bengaluru",
            "state": "Karnataka",
            "grievance_officer_email": "grievance@ait.example",
        },
    )
    assert inst.json()["city"] == "Bengaluru"

    body = {
        "purpose": "assessment_interaction_capture",
        "version": "2026.2",
        "body": "We record time per question and navigation to give you feedback.",
    }
    assert (await client.post(f"{API}/privacy/notices", headers=admin, json=body)).status_code == 201
    assert (await client.post(f"{API}/privacy/notices", headers=admin, json=body)).status_code == 409
    notices = (await client.get(f"{API}/privacy/notices", headers=admin)).json()
    assert [n["version"] for n in notices] == ["2026.2"]

    s = await login(client, "AIT", "bulk1@ait.example")
    assert (await client.get(f"{API}/admin/overview", headers=s)).status_code == 403


async def test_duplicate_programme_outcome_is_a_conflict_and_is_audited(
    client: AsyncClient, db: AsyncSession
) -> None:
    await make_institution(db)
    admin = await login(client, "AIT", "admin@ait.example")
    programme = (
        await client.post(
            f"{API}/programmes",
            headers=admin,
            json={"code": "BTECH-CSE", "name": "B.Tech CSE", "degree": "B.Tech", "duration_years": 4},
        )
    ).json()
    po = {"code": "PO1", "title": "Engineering knowledge", "statement": "Apply engineering fundamentals."}
    url = f"{API}/programmes/{programme['id']}/outcomes"
    assert (await client.post(url, headers=admin, json=po)).status_code == 201
    dup = await client.post(url, headers=admin, json=po)
    assert dup.status_code == 409 and "PO1" in dup.json()["detail"]
    logs = (await client.get(f"{API}/audit-logs", headers=admin)).json()["items"]
    actions = {entry["action"] for entry in logs}
    assert {"programme_outcome.created", "auth.login"} <= actions
    login_entry = next(e for e in logs if e["action"] == "auth.login")
    assert login_entry["actor_id"] is not None


def test_db_session_commits_before_the_response_is_sent() -> None:
    """Regression guard: 'request' scope would commit after the client already saw success."""
    depends = get_args(DbSession)[1]
    assert depends.scope == "function"
