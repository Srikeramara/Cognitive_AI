"""Application settings, loaded from environment variables (prefix ``PATHWISE_``) and ``.env``."""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Literal, Self

from pydantic import AliasChoices, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[3]


# Published in the repository, so it is no secret: fine on a laptop, refused anywhere shared.
DEV_JWT_SECRET = "change-me-local-dev-only-secret-at-least-32-chars"  # noqa: S105 - public placeholder


class Environment(StrEnum):
    LOCAL = "local"
    TEST = "test"
    STAGING = "staging"
    PRODUCTION = "production"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="PATHWISE_",
        env_file=BACKEND_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Pathwise API"
    environment: Environment = Environment.LOCAL
    debug: bool = False
    api_prefix: str = "/api/v1"

    # Database (local PostgreSQL, see scripts/dev-db.sh)
    database_url: str = "postgresql+asyncpg://pathwise:pathwise_local_dev@127.0.0.1:5544/pathwise"
    database_echo: bool = False
    database_pool_size: int = 10

    # Auth
    jwt_secret: SecretStr = SecretStr(DEV_JWT_SECRET)
    jwt_algorithm: str = "HS256"
    # Short-lived access token (JS-readable, sent as a Bearer header) + a rotating refresh token in an
    # httpOnly cookie. The browser refreshes silently, so a 75-minute exam never meets a sign-in page.
    access_token_ttl_minutes: int = Field(default=15, ge=1, le=120)
    # Hard limits from sign-in. Without "Keep me signed in" (shared or lab computer): a college day.
    # With it (personal device): weeks. Within these, the institute's idle timeout applies, and a
    # running test always holds its session open until the test ends.
    session_ttl_hours: int = Field(default=12, ge=1, le=72)
    remembered_session_max_days: int = Field(default=90, ge=1, le=365)
    # Two tabs refreshing at the same moment both present the same token: tolerate that for a few
    # seconds instead of treating it as theft.
    refresh_reuse_grace_seconds: int = Field(default=30, ge=0, le=300)
    refresh_cookie_name: str = "pathwise_refresh"
    # None → Secure only in production (local development runs on plain http).
    refresh_cookie_secure: bool | None = None

    # Local filesystem locations (logs and uploaded course material)
    log_dir: Path = BACKEND_ROOT / "var" / "log"
    storage_dir: Path = BACKEND_ROOT / "var" / "storage"
    log_level: str = "INFO"
    log_json_console: bool = False
    # Rotated daily and gzip-compressed (JSON logs shrink about 10x); older files are deleted.
    log_retention_days: int = Field(default=30, ge=1, le=3650)
    # Raw interaction events (the step-by-step replay) are archived this long after results are
    # released; the per-question timing the analysis uses is kept with each answer, so reports and
    # re-analysis are unaffected. 0 = keep forever. (Data minimisation, DPDP Act 2023.)
    event_retention_days: int = Field(default=365, ge=0, le=3650)
    # Ended sign-in sessions are kept this long (for the audit trail of devices), then pruned.
    session_history_days: int = Field(default=30, ge=1, le=365)
    max_upload_mb: int = 25

    # Institution defaults (India)
    default_timezone: str = "Asia/Kolkata"

    # Cognitive analytics thresholds (rule engine, no AI)
    analytics_accuracy_threshold: float = Field(default=0.70, ge=0, le=1)
    analytics_slow_time_ratio: float = Field(default=1.20, gt=0)
    analytics_min_items: int = Field(default=5, ge=1)

    # AI narration (off by default; nothing is sent anywhere unless a provider is explicitly configured)
    ai_provider: Literal["disabled", "gemini"] = "disabled"
    ai_model: str = ""
    ai_input_cost_per_mtok: float = Field(default=0.0, ge=0, description="Price per million input tokens")
    ai_output_cost_per_mtok: float = Field(default=0.0, ge=0, description="Price per million output tokens")
    ai_monthly_token_budget: int = Field(default=0, ge=0, description="Per institution; 0 = no AI calls")
    ai_max_output_tokens: int = Field(default=350, ge=50, le=2000)
    ai_temperature: float = Field(default=0.3, ge=0, le=2)
    # Gemini 3 models reason before answering; a low level keeps short narratives fast and cheap, and stops
    # thinking tokens from eating the output limit. "" = the model's default.
    ai_thinking_level: Literal["", "MINIMAL", "LOW", "MEDIUM", "HIGH"] = "LOW"
    ai_timeout_seconds: int = Field(default=20, ge=3, le=120)

    # Gemini on Vertex AI. Read under Google's own variable names (as the google-genai SDK documents them),
    # from backend/.env or the environment. Credentials come from Application Default Credentials
    # (`gcloud auth application-default login`); no key is stored in this project.
    google_genai_use_vertexai: bool = Field(
        default=True,
        validation_alias=AliasChoices("GOOGLE_GENAI_USE_VERTEXAI", "PATHWISE_GOOGLE_GENAI_USE_VERTEXAI"),
    )
    google_cloud_project: str | None = Field(
        default=None, validation_alias=AliasChoices("GOOGLE_CLOUD_PROJECT", "PATHWISE_GOOGLE_CLOUD_PROJECT")
    )
    google_cloud_location: str = Field(
        default="us-central1",
        validation_alias=AliasChoices("GOOGLE_CLOUD_LOCATION", "PATHWISE_GOOGLE_CLOUD_LOCATION"),
    )

    # CORS for the future frontend (local only by default)
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:8791"]

    @field_validator("jwt_secret")
    @classmethod
    def _secret_length(cls, value: SecretStr) -> SecretStr:
        if len(value.get_secret_value()) < 32:
            raise ValueError("PATHWISE_JWT_SECRET must be at least 32 characters")
        return value

    @model_validator(mode="after")
    def _own_secret_when_shared(self) -> Self:
        if self.environment in (Environment.STAGING, Environment.PRODUCTION) and (
            self.jwt_secret.get_secret_value() == DEV_JWT_SECRET
        ):
            raise ValueError(
                "PATHWISE_JWT_SECRET is the public development value; set your own for staging or production"
            )
        return self

    @property
    def is_production(self) -> bool:
        return self.environment == Environment.PRODUCTION

    @property
    def cookie_secure(self) -> bool:
        return self.is_production if self.refresh_cookie_secure is None else self.refresh_cookie_secure


@lru_cache
def get_settings() -> Settings:
    return Settings()
