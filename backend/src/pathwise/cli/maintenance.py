"""Housekeeping that keeps local storage small without losing anything the platform uses.

    python -m pathwise.cli.maintenance report              # what takes space, and what can be reclaimed
    python -m pathwise.cli.maintenance run [--dry-run]     # archive old raw events, prune ended sessions

Run it daily from cron or a systemd timer (`make maintenance`). It is safe to run any time:

* **Raw interaction events** are archived ``event_retention_days`` after an assessment's results are
  released (default a year). Every answer already keeps its own timing, visits, answer changes and
  trajectory, and each attempt keeps its time used, so reports and re-analysis are unchanged. Only the
  step-by-step replay of those old attempts goes away (the faculty page says so).
* **Ended sign-in sessions** are pruned ``session_history_days`` after they ended.
* **Logs** rotate and compress themselves (see core.logging); the report shows their size.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, delete, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from pathwise.core.config import Settings, get_settings
from pathwise.modules.assessments.models import Assessment
from pathwise.modules.attempts.models import Attempt, InteractionEvent
from pathwise.modules.identity.models import AuthSession


def _human(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} TB"


async def report(db: AsyncSession, settings: Settings) -> None:
    rows = (
        await db.execute(
            text(
                "SELECT relname, n_live_tup, pg_total_relation_size(relid) FROM pg_stat_user_tables "
                "ORDER BY pg_total_relation_size(relid) DESC LIMIT 8"
            )
        )
    ).all()
    print("Largest tables")
    for name, live, size in rows:
        print(f"  {name:28s} {live:>9} rows  {_human(size):>9}")
    archivable, sessions = await _candidates(db, settings)
    print(f"\nRaw events past retention ({settings.event_retention_days} days after release): {archivable}")
    print(f"Ended sign-in sessions past {settings.session_history_days} days: {sessions}")
    logs = sorted(settings.log_dir.glob("pathwise.log*"))
    total = sum(p.stat().st_size for p in logs)
    print(
        f"\nLogs: {len(logs)} file(s), {_human(total)} in {settings.log_dir} (kept {settings.log_retention_days} days, gzip)"
    )


def _event_cutoff(settings: Settings) -> datetime | None:
    if settings.event_retention_days == 0:
        return None
    return datetime.now(UTC) - timedelta(days=settings.event_retention_days)


def _expired_attempts(cutoff: datetime):  # type: ignore[no-untyped-def]
    return (
        select(Attempt.id)
        .join(Assessment, Assessment.id == Attempt.assessment_id)
        .where(Assessment.results_released_at.is_not(None), Assessment.results_released_at < cutoff)
    )


def _ended_sessions(settings: Settings):  # type: ignore[no-untyped-def]
    cutoff = datetime.now(UTC) - timedelta(days=settings.session_history_days)
    natural_end = func.least(AuthSession.expires_at, AuthSession.idle_expires_at)
    return or_(
        AuthSession.revoked_at < cutoff,
        and_(
            AuthSession.revoked_at.is_(None),
            natural_end < cutoff,
            or_(AuthSession.hold_until.is_(None), AuthSession.hold_until < cutoff),
        ),
    )


async def _candidates(db: AsyncSession, settings: Settings) -> tuple[int, int]:
    cutoff = _event_cutoff(settings)
    events = (
        await db.scalar(
            select(func.count())
            .select_from(InteractionEvent)
            .where(InteractionEvent.attempt_id.in_(_expired_attempts(cutoff)))
        )
        if cutoff
        else 0
    )
    sessions = await db.scalar(select(func.count()).select_from(AuthSession).where(_ended_sessions(settings)))
    return int(events or 0), int(sessions or 0)


async def run(db: AsyncSession, settings: Settings, *, dry_run: bool) -> dict[str, int]:
    events, sessions = await _candidates(db, settings)
    if dry_run:
        print(f"Would archive {events} raw events and prune {sessions} ended sessions (dry run).")
        return {"events": events, "sessions": sessions}
    cutoff = _event_cutoff(settings)
    if cutoff:
        await db.execute(
            delete(InteractionEvent).where(InteractionEvent.attempt_id.in_(_expired_attempts(cutoff)))
        )
    await db.execute(delete(AuthSession).where(_ended_sessions(settings)))
    await db.commit()
    print(f"Archived {events} raw events, pruned {sessions} ended sessions.")
    return {"events": events, "sessions": sessions}


async def _main(command: str, dry_run: bool) -> None:
    settings = get_settings()
    engine = create_async_engine(settings.database_url)
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        if command == "report":
            await report(db, settings)
        else:
            await run(db, settings, dry_run=dry_run)
    await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("command", choices=["report", "run"])
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    asyncio.run(_main(args.command, args.dry_run))


if __name__ == "__main__":
    main()
