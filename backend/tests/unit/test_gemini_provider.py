"""The Gemini provider, offline: what it sends, how it counts usage, and when it refuses to run."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from pathwise.core.config import Environment, Settings
from pathwise.modules.analytics.ai.providers import (
    AiUnavailableError,
    DisabledProvider,
    GeminiProvider,
    get_provider,
)


class FakeModels:
    def __init__(self, response: Any) -> None:
        self.response = response
        self.calls: list[dict[str, Any]] = []

    async def generate_content(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return self.response


def _client(response: Any) -> Any:
    return SimpleNamespace(aio=SimpleNamespace(models=FakeModels(response)))


def _settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "environment": Environment.LOCAL,
        "ai_provider": "gemini",
        "ai_model": "gemini-test-flash",
        "google_cloud_project": "demo-project",
        "google_cloud_location": "us-central1",
    }
    return Settings(**(base | overrides))


async def test_sends_the_packet_as_json_with_the_system_prompt_and_counts_thinking_tokens() -> None:
    usage = SimpleNamespace(prompt_token_count=310, candidates_token_count=120, thoughts_token_count=40)
    client = _client(
        SimpleNamespace(text='{"summary": "ok", "actions": []}', usage_metadata=usage, candidates=[])
    )
    provider = GeminiProvider(_settings(), client=client)
    out = await provider.complete(system="SYSTEM", user='{"v":1}', max_tokens=350)
    [call] = client.aio.models.calls
    assert call["model"] == "gemini-test-flash" and call["contents"] == '{"v":1}'
    config = call["config"]
    assert config.system_instruction == "SYSTEM" and config.response_mime_type == "application/json"
    assert config.max_output_tokens == 350 and config.thinking_config.thinking_level.value == "LOW"
    assert (out.input_tokens, out.output_tokens) == (310, 160)  # thinking is billed as output


async def test_an_empty_answer_is_an_error_so_the_template_is_used() -> None:
    blocked = SimpleNamespace(
        text=None, usage_metadata=None, candidates=[SimpleNamespace(finish_reason="SAFETY")]
    )
    with pytest.raises(AiUnavailableError, match="SAFETY"):
        await GeminiProvider(_settings(), client=_client(blocked)).complete(
            system="s", user="u", max_tokens=100
        )


def test_tests_never_reach_a_real_model_and_settings_must_be_complete() -> None:
    assert isinstance(get_provider(_settings(environment=Environment.TEST)), DisabledProvider)
    assert isinstance(get_provider(_settings(ai_provider="disabled")), DisabledProvider)
    with pytest.raises(AiUnavailableError, match="PATHWISE_AI_MODEL"):
        GeminiProvider(_settings(ai_model=""), client=object())
    with pytest.raises(AiUnavailableError, match="GOOGLE_CLOUD_PROJECT"):
        get_provider(_settings(google_cloud_project=None))


def test_without_a_sign_in_the_client_error_becomes_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    """Before `gcloud auth application-default login`, feedback must fall back to the template, not fail."""
    from google import genai  # noqa: PLC0415

    def no_credentials(**_: Any) -> Any:
        raise RuntimeError("Your default credentials were not found")

    monkeypatch.setattr(genai, "Client", no_credentials)
    with pytest.raises(AiUnavailableError, match="gcloud auth application-default login"):
        get_provider(_settings())
