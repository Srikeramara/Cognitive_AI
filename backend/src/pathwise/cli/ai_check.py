"""Check the Gemini (Vertex AI) connection without touching any student data or any cloud resource.

    python -m pathwise.cli.ai_check              # settings + sign-in + the Gemini models this project can use
    python -m pathwise.cli.ai_check --generate   # also word one made-up feedback packet and run the guard

What it does: reads backend/.env, finds your Application Default Credentials (from
`gcloud auth application-default login`), lists the Gemini base models in the configured project and
region (read-only), and with --generate makes one small generate_content call with an invented packet.
It never deploys, enables, creates or changes anything in Google Cloud.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import time
from typing import Any

from pathwise.core.config import Settings, get_settings
from pathwise.modules.analytics.ai import guard, packets, prompts
from pathwise.modules.analytics.ai.providers import AiUnavailableError, GeminiProvider, vertex_client

SAMPLE_DETAILS: dict[str, Any] = {
    "findings": [
        {
            "id": "F1",
            "code": "SLIPS",
            "audience": ["student", "faculty"],
            "student_text": "x",
            "impact_marks": 4,
            "items": [3, 7],
            "positive": False,
            "evidence": {"slips": 2, "easy_for_you": True},
        },
        {
            "id": "F2",
            "code": "STRENGTH",
            "audience": ["student"],
            "student_text": "x",
            "impact_marks": 0,
            "items": [],
            "positive": True,
            "evidence": {"topics": ["Molar mass"]},
        },
    ],
    "marks_impact": {
        "total_lost": 7,
        "recoverable": 4,
        "causes": [{"cause": "slip", "marks": 4}, {"cause": "not_yet_learned", "marks": 3}],
    },
    "mastery": [
        {"topic": "Molar mass", "label": "secure", "now": 0.9},
        {"topic": "Limiting reagent", "label": "not_yet", "now": 0.3},
    ],
}


def _line(ok: bool, text: str) -> None:
    print(f"  {'OK ' if ok else '!! '} {text}")


def _settings_summary(s: Settings) -> bool:
    print("Settings (backend/.env)")
    _line(s.ai_provider == "gemini", f"PATHWISE_AI_PROVIDER = {s.ai_provider}")
    _line(bool(s.ai_model), f"PATHWISE_AI_MODEL = {s.ai_model or '(not set)'}")
    _line(bool(s.google_cloud_project), f"GOOGLE_CLOUD_PROJECT = {s.google_cloud_project or '(not set)'}")
    _line(True, f"GOOGLE_CLOUD_LOCATION = {s.google_cloud_location}")
    _line(s.google_genai_use_vertexai, f"GOOGLE_GENAI_USE_VERTEXAI = {s.google_genai_use_vertexai}")
    _line(
        s.ai_monthly_token_budget > 0,
        f"PATHWISE_AI_MONTHLY_TOKEN_BUDGET = {s.ai_monthly_token_budget:,} (0 means no AI calls)",
    )
    _line(
        True, f"thinking level = {s.ai_thinking_level or 'model default'}, timeout = {s.ai_timeout_seconds}s"
    )
    return bool(s.google_cloud_project)


def _credentials() -> bool:
    print("Sign-in (Application Default Credentials)")
    try:
        import google.auth  # noqa: PLC0415
        from google.auth.exceptions import DefaultCredentialsError  # noqa: PLC0415
    except ImportError:
        _line(False, "google-auth isn't installed: run `make install` in backend/")
        return False
    try:
        credentials, project = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
    except DefaultCredentialsError:
        _line(False, "No credentials found. Run:  gcloud auth application-default login")
        return False
    kind = type(credentials).__name__
    _line(True, f"found {kind}" + (f" (ADC default project: {project})" if project else ""))
    quota = getattr(credentials, "quota_project_id", None)
    if quota:
        _line(True, f"quota project: {quota}")
    return True


async def _models(s: Settings) -> list[str]:
    print(
        f"Gemini models available to {s.google_cloud_project} in {s.google_cloud_location} (read-only list)"
    )
    client = vertex_client(s)
    names: list[str] = []
    pager = await client.aio.models.list(config={"query_base": True})
    async for model in pager:
        name = str(getattr(model, "name", "") or "")
        short = name.rsplit("/", 1)[-1]
        if "gemini" in short:
            names.append(short)
    names = sorted(set(names))
    if names:
        for n in names:
            _line(True, n + ("   <- configured" if n == s.ai_model else ""))
    else:
        _line(False, "no Gemini models listed (the Vertex AI API may be off for this project, or no access)")
    if s.ai_model and names and s.ai_model not in names:
        _line(False, f"PATHWISE_AI_MODEL '{s.ai_model}' isn't in this list; pick one of the above")
    return names


async def _generate(s: Settings) -> bool:
    print(f"Test generation with {s.ai_model} (an invented packet, no student data)")
    packet = packets.student_packet(
        course_code="CY1101",
        assessment_code="DEMO",
        marks="18/25",
        details=SAMPLE_DETAILS,
        pattern="correct_but_slow",
    )
    provider = GeminiProvider(s)
    started = time.perf_counter()
    completion = await provider.complete(
        system=prompts.STUDENT_SYSTEM, user=packets.canonical(packet), max_tokens=s.ai_max_output_tokens
    )
    elapsed = time.perf_counter() - started
    result = guard.check(
        completion.text,
        packet,
        text_key="summary",
        list_key="actions",
        ref_key="finding",
        max_words=90,
        student=True,
    )
    _line(
        True,
        f"answered in {elapsed:.1f}s · {completion.input_tokens} input + {completion.output_tokens} output tokens",
    )
    if result.ok and result.parsed:
        _line(True, "passed the guard (valid JSON, only facts from the packet, no labelling words)")
        print(f"\n    “{result.parsed['summary']}”\n")
    else:
        _line(False, f"rejected by the guard: {'; '.join(result.reasons[:3])}")
        print(f"\n    raw: {completion.text[:400]}\n")
    return result.ok


async def run(generate: bool) -> int:  # noqa: PLR0911 - one exit code per failure, for scripts
    s = get_settings()
    ok = _settings_summary(s)
    print()
    if not _credentials():
        return 2
    print()
    if not ok:
        print("Set GOOGLE_CLOUD_PROJECT in backend/.env first.")
        return 2
    try:
        names = await _models(s)
    except AiUnavailableError as exc:
        _line(False, str(exc))
        return 2
    except Exception as exc:
        _line(False, f"{type(exc).__name__}: {str(exc)[:300]}")
        print(
            "\nIf this says permission denied or API not enabled, ask the project owner; this tool changes nothing."
        )
        return 3
    if generate:
        print()
        if not s.ai_model:
            _line(False, "Set PATHWISE_AI_MODEL to one of the models above, then run again with --generate.")
            return 2
        try:
            return 0 if await _generate(s) else 4
        except Exception as exc:
            _line(False, f"{type(exc).__name__}: {str(exc)[:300]}")
            return 3
    return 0 if names else 3


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--generate", action="store_true", help="also make one small test call (invented data)"
    )
    args = parser.parse_args()
    sys.exit(asyncio.run(run(args.generate)))


if __name__ == "__main__":
    main()
