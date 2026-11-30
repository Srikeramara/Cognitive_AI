"""Sign-in sessions and exam-length policy.

Personal vs shared devices, the idle limit, tests holding sessions open, theft detection, signed-in
devices, and the institute's limits on test length.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.modules.audit.models import AuditLog
from pathwise.modules.identity.models import AuthSession, Institution
from pathwise.modules.identity.sessions import describe_device
from tests.conftest import PASSWORD, make_institution
from tests.integration.test_assessment_lifecycle import _setup

pytestmark = pytest.mark.integration

API = "/api/v1"
COOKIE = "pathwise_refresh"
NEW_PASSWORD = "A-new-passw0rd!"
ANDROID = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Mobile Safari/537.36"
)
LAB_PC = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Safari/537.36 Edg/131.0"
)


async def _login(
    client: AsyncClient,
    email: str = "admin@ait.example",
    *,
    password: str = PASSWORD,
    remember: bool = False,
    user_agent: str | None = None,
) -> Response:
    r = await client.post(
        f"{API}/auth/login",
        json={"institution_code": "AIT", "email": email, "password": password, "remember": remember},
        headers={"User-Agent": user_agent} if user_agent else {},
    )
    assert r.status_code == 200, r.text
    return r


async def _refresh(client: AsyncClient, token: str | None) -> Response:
    """Refresh presenting exactly this cookie (as a second tab, or a thief, would)."""
    client.cookies.clear()
    headers = {"Cookie": f"{COOKIE}={token}"} if token else {}
    return await client.post(f"{API}/auth/refresh", headers=headers)


def _set_cookie(r: Response) -> str:
    return next(h for h in r.headers.get_list("set-cookie") if h.startswith(f"{COOKIE}="))


def _cookie(r: Response) -> str | None:
    for header in r.headers.get_list("set-cookie"):
        if header.startswith(f"{COOKIE}="):
            return header.split(";", 1)[0].split("=", 1)[1] or None
    return None


def _bearer(r: Response) -> dict[str, str]:
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _until(r: Response, key: str = "session_expires_at") -> timedelta:
    return datetime.fromisoformat(r.json()[key]) - datetime.now(UTC)


async def _set_all_sessions(db: AsyncSession, **values: Any) -> None:
    await db.execute(update(AuthSession).values(**values))
    await db.commit()


# --- Personal vs shared devices ---------------------------------------------------------------


async def test_shared_computer_signs_out_on_close_or_after_idling(
    client: AsyncClient, db: AsyncSession
) -> None:
    await make_institution(db)
    r = await _login(client)
    header = _set_cookie(r)
    assert "HttpOnly" in header and "SameSite=strict" in header and "Path=/api/v1/auth" in header
    assert "Max-Age" not in header and "expires" not in header.lower()  # the browser drops it on close
    assert r.json()["remembered"] is False
    assert timedelta(minutes=58) < _until(r) <= timedelta(minutes=60)  # 60 minutes idle (institute default)
    assert _until(r, "expires_at") <= timedelta(minutes=15)  # short-lived access token

    # Using the app moves the idle limit forward; the refresh token rotates every time.
    first = _cookie(r)
    await _set_all_sessions(db, idle_expires_at=datetime.now(UTC) + timedelta(minutes=5))
    again = await _refresh(client, first)
    assert again.status_code == 200, again.text
    assert _cookie(again) not in (None, first)
    assert _until(again) > timedelta(minutes=58)

    # An hour without activity: signed out.
    await _set_all_sessions(db, idle_expires_at=datetime.now(UTC) - timedelta(seconds=1))
    assert (await _refresh(client, _cookie(again))).status_code == 401


async def test_keep_me_signed_in_lasts_weeks_and_the_institute_can_turn_it_off(
    client: AsyncClient, db: AsyncSession
) -> None:
    inst, _ = await make_institution(db)
    r = await _login(client, remember=True)
    assert r.json()["remembered"] is True
    max_age = int(_set_cookie(r).split("Max-Age=")[1].split(";")[0])
    assert 89 * 86400 < max_age <= 90 * 86400  # persistent cookie, hard limit 90 days
    assert timedelta(days=29) < _until(r) <= timedelta(days=30)  # 30 days since last use

    await db.execute(update(Institution).where(Institution.id == inst.id).values(remember_me_days=0))
    await db.commit()
    off = await _login(client, remember=True)
    assert off.json()["remembered"] is False and "Max-Age" not in _set_cookie(off)
    # A device remembered earlier falls back to shared-computer rules at its next refresh.
    downgraded = await _refresh(client, _cookie(r))
    assert downgraded.json()["remembered"] is False and _until(downgraded) <= timedelta(minutes=60)


# --- Tests hold their session open ---------------------------------------------------------------


async def test_a_three_hour_test_holds_the_session_open_beyond_every_timeout(
    client: AsyncClient, db: AsyncSession
) -> None:
    ctx: dict[str, Any] = await _setup(client, db)
    fac, questions = ctx["fac"], ctx["questions"]
    now = datetime.now(UTC)
    a = (
        await client.post(
            f"{API}/assessments",
            headers=fac,
            json={
                "offering_id": ctx["offering"]["id"],
                "title": "End-Semester Examination",
                "assessment_type": "end_semester",
                "duration_minutes": 180,
                "opens_at": (now - timedelta(minutes=5)).isoformat(),
                "closes_at": (now + timedelta(hours=6)).isoformat(),
            },
        )
    ).json()
    await client.put(
        f"{API}/assessments/{a['id']}/items",
        headers=fac,
        json={"items": [{"question_id": q["id"]} for q in questions]},
    )
    for q in questions:
        await client.post(f"{API}/questions/{q['id']}/status", headers=fac, json={"status": "approved"})
    assert (await client.post(f"{API}/assessments/{a['id']}/publish", headers=fac)).status_code == 200

    student = await _login(client, "s0@ait.example")  # a lab computer: 60-minute idle limit
    paper = await client.post(
        f"{API}/assessments/{a['id']}/attempts",
        headers=_bearer(student),
        json={"interaction_capture_consent": False},
    )
    assert paper.status_code == 201, paper.text
    deadline = datetime.fromisoformat(paper.json()["deadline_at"])
    assert timedelta(hours=2, minutes=59) < deadline - now <= timedelta(hours=3, minutes=1)

    held = await db.scalar(select(AuthSession).where(AuthSession.hold_until.is_not(None)))
    assert held is not None and held.hold_until is not None
    assert held.hold_until >= deadline + timedelta(minutes=15)

    # 90 minutes working on rough paper without touching the screen, and past even the hard limit:
    # the session is still alive because the test is.
    await db.execute(
        update(AuthSession)
        .where(AuthSession.id == held.id)
        .values(idle_expires_at=now - timedelta(minutes=30), expires_at=now - timedelta(minutes=1))
    )
    await db.commit()
    alive = await _refresh(client, _cookie(student))
    assert alive.status_code == 200, alive.text
    assert datetime.fromisoformat(alive.json()["session_expires_at"]) >= deadline
    devices = (await client.get(f"{API}/auth/sessions", headers=_bearer(alive))).json()
    assert devices[0]["in_test"] is True

    # Once the test is over (plus the margin), normal rules apply again.
    await db.execute(
        update(AuthSession).where(AuthSession.id == held.id).values(hold_until=now - timedelta(seconds=1))
    )
    await db.commit()
    assert (await _refresh(client, _cookie(alive))).status_code == 401


# --- Theft detection and sign-out -------------------------------------------------------------


async def test_two_tabs_may_race_but_a_copied_token_ends_the_session(
    client: AsyncClient, db: AsyncSession
) -> None:
    await make_institution(db)
    old = _cookie(await _login(client))
    new = _cookie(await _refresh(client, old))
    assert new

    race = await _refresh(client, old)  # a second tab sent the old token at the same moment
    assert race.status_code == 200 and _cookie(race) is None

    await _set_all_sessions(db, rotated_at=datetime.now(UTC) - timedelta(minutes=1))
    stolen = await _refresh(client, old)  # the same old token a minute later is a copy
    assert stolen.status_code == 401
    assert stolen.json()["detail"] == "Your session has ended. Please sign in again."
    assert (await _refresh(client, new)).status_code == 401  # the legitimate holder is signed out too
    reused = await db.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "auth.refresh_reuse_detected")
    )
    assert reused == 1


async def test_sign_out_password_change_and_deactivation_end_sessions(
    client: AsyncClient, db: AsyncSession
) -> None:
    await make_institution(db)
    laptop = await _login(client)
    phone = await _login(client)
    changed = await client.post(
        f"{API}/auth/me/password",
        headers=_bearer(laptop),
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
    )
    assert changed.status_code == 200, changed.text
    assert (await _refresh(client, _cookie(phone))).status_code == 401  # other browser signed out
    kept = await _refresh(client, _cookie(laptop))
    assert kept.status_code == 200  # the browser that changed it stays signed in

    out = await client.post(f"{API}/auth/logout", headers={"Cookie": f"{COOKIE}={_cookie(kept)}"})
    assert out.status_code == 200
    assert (await _refresh(client, _cookie(kept))).status_code == 401
    assert (await client.post(f"{API}/auth/logout")).status_code == 200  # signing out twice is harmless

    admin = await _login(client, password=NEW_PASSWORD)
    created = await client.post(
        f"{API}/users",
        headers=_bearer(admin),
        json={
            "email": "s1@ait.example",
            "full_name": "Student One",
            "role": "student",
            "password": PASSWORD,
            "student_profile": {"roll_number": "24CSE0001", "admission_year": 2024},
        },
    )
    assert created.status_code == 201, created.text
    student = await _login(client, "s1@ait.example")
    deactivate = await client.patch(
        f"{API}/users/{created.json()['id']}", headers=_bearer(admin), json={"is_active": False}
    )
    assert deactivate.status_code == 200
    assert (await _refresh(client, _cookie(student))).status_code == 401


# --- Signed-in devices ------------------------------------------------------------------------


async def test_devices_list_and_remote_sign_out(client: AsyncClient, db: AsyncSession) -> None:
    await make_institution(db)
    phone = await _login(client, remember=True, user_agent=ANDROID)
    lab = await _login(client, user_agent=LAB_PC)
    laptop = await _login(client, remember=True)

    devices = (await client.get(f"{API}/auth/sessions", headers=_bearer(phone))).json()
    assert len(devices) == 3
    mine = next(d for d in devices if d["current"])
    assert mine["device"] == "Chrome on Android" and mine["remembered"] is True
    lab_row = next(d for d in devices if d["device"] == "Edge on Windows")
    assert lab_row["remembered"] is False

    # Forgot to sign out of the lab computer: sign it out from the phone.
    gone = await client.delete(f"{API}/auth/sessions/{lab_row['id']}", headers=_bearer(phone))
    assert gone.status_code == 204
    assert (await _refresh(client, _cookie(lab))).status_code == 401
    assert len((await client.get(f"{API}/auth/sessions", headers=_bearer(phone))).json()) == 2

    msg = (await client.post(f"{API}/auth/sessions/sign-out-others", headers=_bearer(phone))).json()
    assert msg["message"] == "Signed out of 1 other device."
    assert (await _refresh(client, _cookie(laptop))).status_code == 401
    assert (await _refresh(client, _cookie(phone))).status_code == 200


async def test_devices_belong_to_their_owner(client: AsyncClient, db: AsyncSession) -> None:
    await make_institution(db)
    await make_institution(db, "BIT")
    mine = await _login(client)
    other = await client.post(
        f"{API}/auth/login",
        json={"institution_code": "BIT", "email": "admin@bit.example", "password": PASSWORD},
    )
    their_id = (await client.get(f"{API}/auth/sessions", headers=_bearer(other))).json()[0]["id"]
    assert (await client.delete(f"{API}/auth/sessions/{their_id}", headers=_bearer(mine))).status_code == 404


def test_device_names_are_recognisable() -> None:
    iphone = (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
        "Version/18.0 Mobile/15E148 Safari/604.1"
    )
    assert describe_device(ANDROID) == "Chrome on Android"
    assert describe_device(LAB_PC) == "Edge on Windows"
    assert describe_device(iphone) == "Safari on iPhone"
    assert describe_device(None) == "Browser"


# --- Exam length policy -----------------------------------------------------------------------


async def test_admin_sets_exam_limits_and_faculty_work_within_them(
    client: AsyncClient, db: AsyncSession
) -> None:
    ctx: dict[str, Any] = await _setup(client, db)
    admin, fac = ctx["admin"], ctx["fac"]
    inst = (await client.get(f"{API}/auth/me/institution", headers=fac)).json()
    assert inst["max_exam_minutes"] == 240 and inst["default_exam_minutes"]["end_semester"] == 180

    def body(minutes: int) -> dict[str, Any]:
        return {
            "offering_id": ctx["offering"]["id"],
            "title": "JEE Main mock paper",
            "assessment_type": "end_semester",
            "duration_minutes": minutes,
        }

    three_hours = await client.post(f"{API}/assessments", headers=fac, json=body(180))
    assert three_hours.status_code == 201, three_hours.text
    too_long = await client.post(f"{API}/assessments", headers=fac, json=body(300))
    assert too_long.status_code == 422
    assert too_long.json()["detail"].startswith("Tests at this institute can be up to 4 h long (you set 5 h)")
    assert too_long.json()["max_exam_minutes"] == 240

    policy = {
        "max_exam_minutes": 360,
        "default_exam_minutes": {"end_semester": 180, "mid_semester": 120},
        "remember_me_days": 14,
        "idle_timeout_minutes": 30,
    }
    assert (
        await client.put(f"{API}/auth/me/institution/policy", headers=fac, json=policy)
    ).status_code == 403
    updated = await client.put(f"{API}/auth/me/institution/policy", headers=admin, json=policy)
    assert updated.status_code == 200, updated.text
    assert updated.json()["max_exam_minutes"] == 360
    assert updated.json()["default_exam_minutes"]["quiz"] == 30  # unspecified types keep their default
    assert (await client.post(f"{API}/assessments", headers=fac, json=body(300))).status_code == 201

    bad = {**policy, "default_exam_minutes": {"end_semester": 400}}
    assert (await client.put(f"{API}/auth/me/institution/policy", headers=admin, json=bad)).status_code == 422
    logged = await db.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "institution.policy_updated")
    )
    assert logged == 1
