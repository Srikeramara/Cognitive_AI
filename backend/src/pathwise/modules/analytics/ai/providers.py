"""AI provider seam: ``disabled`` (the default) or ``gemini`` (Gemini on Vertex AI).

Every provider only words a findings packet that is already anonymised and computed (see packets.py);
caching, the monthly budget, the output guard and the template fallback apply to all of them (service.py).

Gemini uses Google's official ``google-genai`` SDK with Application Default Credentials: sign in once with
``gcloud auth application-default login``. Nothing is deployed and no Google Cloud resource is created or
changed; Pathwise only calls ``generate_content`` (and the read-only model list in the connection check).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

from pathwise.core.config import Environment, Settings


@dataclass(frozen=True, slots=True)
class Completion:
    text: str
    input_tokens: int
    output_tokens: int


class AiUnavailableError(Exception):
    pass


class LLMProvider(Protocol):
    name: str
    model: str

    async def complete(self, *, system: str, user: str, max_tokens: int) -> Completion: ...


class DisabledProvider:
    name = "disabled"
    model = "none"

    async def complete(self, *, system: str, user: str, max_tokens: int) -> Completion:
        raise AiUnavailableError("AI narration is turned off for this deployment.")


def vertex_client(settings: Settings) -> Any:
    """A google-genai client for Vertex AI in the configured project and region (ADC credentials)."""
    from google import genai  # noqa: PLC0415 - only imported when Gemini is switched on
    from google.genai import types  # noqa: PLC0415

    if not settings.google_cloud_project:
        raise AiUnavailableError("Set GOOGLE_CLOUD_PROJECT in backend/.env to use Gemini.")
    try:
        return genai.Client(
            vertexai=settings.google_genai_use_vertexai,
            project=settings.google_cloud_project,
            location=settings.google_cloud_location,
            http_options=types.HttpOptions(
                timeout=settings.ai_timeout_seconds * 1000,
                # One retry for a momentary server-side failure (seen: 504 deadline exceeded on 'global').
                retry_options=types.HttpRetryOptions(
                    attempts=2, initial_delay=1.0, max_delay=3.0, http_status_codes=[429, 500, 502, 503, 504]
                ),
            ),
        )
    except Exception as exc:  # no sign-in yet, bad settings: say so, the template wording is used
        raise AiUnavailableError(
            f"Can't reach Gemini ({type(exc).__name__}). Sign in with: gcloud auth application-default login"
        ) from exc


class GeminiProvider:
    """Gemini via Vertex AI: JSON output, low thinking, a hard timeout. Usage counts thinking tokens too."""

    name = "gemini"

    def __init__(self, settings: Settings, client: Any | None = None) -> None:
        if not settings.ai_model:
            raise AiUnavailableError(
                "Set PATHWISE_AI_MODEL (for example a Gemini Flash model) to use Gemini."
            )
        self.model = settings.ai_model
        self._settings = settings
        self._client = client if client is not None else vertex_client(settings)

    def config(self, *, system: str, max_tokens: int) -> Any:
        from google.genai import types  # noqa: PLC0415

        level = self._settings.ai_thinking_level
        return types.GenerateContentConfig(
            system_instruction=system,
            max_output_tokens=max_tokens,
            temperature=self._settings.ai_temperature,
            response_mime_type="application/json",
            thinking_config=types.ThinkingConfig(thinking_level=types.ThinkingLevel(level))
            if level
            else None,
        )

    async def complete(self, *, system: str, user: str, max_tokens: int) -> Completion:
        response = await self._client.aio.models.generate_content(
            model=self.model, contents=user, config=self.config(system=system, max_tokens=max_tokens)
        )
        usage = getattr(response, "usage_metadata", None)
        input_tokens = int(getattr(usage, "prompt_token_count", 0) or 0)
        output_tokens = int(getattr(usage, "candidates_token_count", 0) or 0) + int(
            getattr(usage, "thoughts_token_count", 0) or 0
        )
        text = getattr(response, "text", None) or ""
        if not text.strip():
            reason = ""
            if getattr(response, "candidates", None):
                reason = str(getattr(response.candidates[0], "finish_reason", "") or "")
            raise AiUnavailableError(f"Gemini returned no text{f' ({reason})' if reason else ''}.")
        return Completion(text=text, input_tokens=input_tokens, output_tokens=output_tokens)


def get_provider(settings: Settings) -> LLMProvider:
    if settings.ai_provider == "disabled":
        return DisabledProvider()
    if settings.environment == Environment.TEST:
        # Tests and end-to-end runs never call a real model, whatever backend/.env says.
        return DisabledProvider()
    if settings.ai_provider == "gemini":
        return GeminiProvider(settings)
    raise AiUnavailableError(f"AI provider '{settings.ai_provider}' isn't available.")
