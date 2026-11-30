"""The institute's attainment rules, loaded once per request and applied everywhere a CO level is shown."""

from __future__ import annotations

import dataclasses
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from pathwise.modules.analytics import engine
from pathwise.modules.attainment.calc import Rules
from pathwise.modules.identity.models import Institution


async def rules_for(db: AsyncSession, institution_id: uuid.UUID) -> Rules:
    institution = await db.get(Institution, institution_id)
    return Rules.from_dict(institution.attainment_rules if institution else None)


def apply(rules: Rules, base: engine.Thresholds) -> engine.Thresholds:
    """Engine thresholds with the institute's CO target and level cut-offs, so a single test's CO sheet
    and the course-level figures follow one rule."""
    c1, c2, c3 = rules.level_cutoffs_pct
    return dataclasses.replace(
        base,
        co_target_score=rules.target_score_pct / 100,
        co_level_cutoffs=(c1 / 100, c2 / 100, c3 / 100),
    )
