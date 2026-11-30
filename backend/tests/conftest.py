"""Test fixtures.

Integration tests run against the separate ``pathwise_test`` database on the local PostgreSQL
(see scripts/dev-db.sh). The schema is built with the real Alembic migrations once per session,
and every table is truncated between tests.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from pathwise.core.config import BACKEND_ROOT, Environment, Settings
from pathwise.core.security import hash_password
from pathwise.db.registry import Base
from pathwise.main import create_app
from pathwise.modules.identity.models import Institution, User, UserRole

# Tests never call a real AI model: this wins over backend/.env for every Settings() built in tests.
os.environ["PATHWISE_AI_PROVIDER"] = "disabled"

# Every failing test is kept, with full output and context, in <repo>/test-failures (see that README).
# The recorder is loaded from pyproject (addopts "-p tests.failure_ledger"), before this file is imported.

TEST_DATABASE_URL = os.environ.get(
    "PATHWISE_TEST_DATABASE_URL",
    "postgresql+asyncpg://pathwise:pathwise_local_dev@127.0.0.1:5544/pathwise_test",
)
PASSWORD = "Correct-Horse-42"


@pytest.fixture(scope="session")
def settings(tmp_path_factory: pytest.TempPathFactory) -> Settings:
    root: Path = tmp_path_factory.mktemp("pathwise")
    return Settings(
        environment=Environment.TEST,
        database_url=TEST_DATABASE_URL,
        log_dir=root / "log",
        storage_dir=root / "storage",
        jwt_secret="test-secret-test-secret-test-secret-123",  # type: ignore[arg-type]
        ai_provider="disabled",  # tests never call a real model, whatever backend/.env says
    )


@pytest.fixture(scope="session")
def _migrated(settings: Settings) -> None:
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.attributes["database_url"] = settings.database_url
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")


@pytest.fixture(scope="session")
async def app(settings: Settings, _migrated: None) -> AsyncIterator[object]:
    application = create_app(settings)
    async with application.router.lifespan_context(application):
        yield application


@pytest.fixture
async def db(app: object) -> AsyncIterator[AsyncSession]:
    factory: async_sessionmaker[AsyncSession] = app.state.session_factory  # type: ignore[attr-defined]
    async with factory() as session:
        yield session


@pytest.fixture(autouse=True)
async def _clean_tables(request: pytest.FixtureRequest) -> AsyncIterator[None]:
    yield
    if "integration" not in request.keywords:
        return
    engine = create_async_engine(TEST_DATABASE_URL)
    tables = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    async with engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    await engine.dispose()


@pytest.fixture
async def client(app: object) -> AsyncIterator[AsyncClient]:
    transport = ASGITransport(app=app)  # type: ignore[arg-type]
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def make_institution(db: AsyncSession, code: str = "AIT") -> tuple[Institution, User]:
    inst = Institution(name=f"Test Institute {code}", code=code, timezone="Asia/Kolkata")
    db.add(inst)
    await db.flush()
    admin = User(
        institution_id=inst.id,
        email=f"admin@{code.lower()}.example",
        full_name="Test Admin",
        role=UserRole.ADMIN,
        password_hash=hash_password(PASSWORD),
    )
    db.add(admin)
    await db.commit()
    return inst, admin


async def login(client: AsyncClient, code: str, email: str, password: str = PASSWORD) -> dict[str, str]:
    r = await client.post(
        "/api/v1/auth/login", json={"institution_code": code, "email": email, "password": password}
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def uid() -> str:
    return uuid.uuid4().hex[:8]
