"""The repository is public, so its built-in development secret is public too: shared environments refuse it."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from pathwise.core.config import DEV_JWT_SECRET, Environment, Settings


def test_staging_and_production_refuse_the_published_development_secret() -> None:
    for env in (Environment.STAGING, Environment.PRODUCTION):
        with pytest.raises(ValidationError, match="public development value"):
            Settings(environment=env, jwt_secret=DEV_JWT_SECRET)  # type: ignore[arg-type]
    own = Settings(environment=Environment.PRODUCTION, jwt_secret="a-real-secret-that-is-long-enough-1234567")  # type: ignore[arg-type]
    assert own.is_production
    assert Settings(environment=Environment.LOCAL, jwt_secret=DEV_JWT_SECRET).environment == Environment.LOCAL  # type: ignore[arg-type]
