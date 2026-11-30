"""Output guard: an AI narrative is used only if it stays strictly within the packet's facts."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from pathwise.modules.analytics.ai.packets import canonical

# Words that label people or imply a diagnosis. Feedback describes work, never the person.
BANNED = re.compile(
    r"\b(lazy|careless person|stupid|dumb|weak student|slow learner|dyslexi\w*|adhd|disorder|disabled|"
    r"genius|failure|hopeless|cheat\w*|iq)\b",
    re.IGNORECASE,
)
_NUMBER = re.compile(r"(?<![\w.])(\d+(?:\.\d+)?)(%?)")
# Forms of address that assume someone's gender (seen: a class briefing opening with "Sir").
# ("miss" and "ms" are left out: "don't miss easy marks" is good advice, and MS appears in course codes.)
GENDERED = re.compile(r"\b(sir|madam|ma'?am|mr|mrs)\b\.?", re.IGNORECASE)
# Student paragraphs only: the engine's indicator names and statistics jargon read as labels or noise.
STUDENT_BANNED = re.compile(
    r"\b(slow and incorrect|correct but slow|fast but error[- ]prone|error[- ]prone|pattern|fragile|"
    r"calibrat\w*|bias|p-value|probability|0\.\d+|\d+\.0)\b",
    re.IGNORECASE,
)


@dataclass(slots=True)
class GuardResult:
    ok: bool
    parsed: dict[str, Any] | None = None
    reasons: list[str] = field(default_factory=list)


def _allowed_numbers(packet: dict[str, Any]) -> set[str]:
    allowed: set[str] = set()
    for raw in re.findall(r"-?\d+(?:\.\d+)?", canonical(packet)):
        x = abs(float(raw))
        for v in (x, round(x, 1), round(x)):
            allowed.add(f"{v:g}")
        if 0 < x <= 1:  # 0.85 may be written as 85%
            allowed.add(f"{round(x * 100):g}")
    return allowed


def _texts(parsed: dict[str, Any]) -> list[str]:
    texts = [str(v) for k, v in parsed.items() if isinstance(v, str)]
    for entry in parsed.get("actions", []) + parsed.get("plan", []):
        if isinstance(entry, dict):
            texts.extend(str(v) for v in entry.values() if isinstance(v, str))
    return texts


def check(
    raw: str,
    packet: dict[str, Any],
    *,
    text_key: str,
    list_key: str,
    ref_key: str,
    max_words: int,
    student: bool = False,
) -> GuardResult:
    reasons: list[str] = []
    try:
        parsed = json.loads(raw.strip().removeprefix("```json").removesuffix("```").strip())
    except json.JSONDecodeError:
        return GuardResult(False, None, ["not valid JSON"])
    if not isinstance(parsed, dict) or not isinstance(parsed.get(text_key), str):
        return GuardResult(False, None, [f"missing '{text_key}'"])
    entries = parsed.get(list_key, [])
    if not isinstance(entries, list) or len(entries) > 4:
        reasons.append(f"'{list_key}' must be a list of at most 4")
    valid_refs = (
        {f["id"] for f in packet.get("findings", [])}
        if ref_key == "finding"
        else {m["code"] for m in packet.get("moves", [])}
    )
    for entry in entries if isinstance(entries, list) else []:
        if not isinstance(entry, dict) or entry.get(ref_key) not in valid_refs:
            reasons.append(f"unknown {ref_key} reference: {entry!r}"[:120])
    if len(parsed[text_key].split()) > max_words:
        reasons.append(f"'{text_key}' longer than {max_words} words")
    allowed = _allowed_numbers(packet)
    for text in _texts(parsed):
        if BANNED.search(text):
            reasons.append(f"labelling or diagnostic language: {BANNED.search(text).group(0)!r}")  # type: ignore[union-attr]
        if hit_g := GENDERED.search(text):
            reasons.append(f"gendered form of address: {hit_g.group(0)!r}")
        if student and (hit := STUDENT_BANNED.search(text)):
            reasons.append(f"engine term or statistic in a student's text: {hit.group(0)!r}")
        for number, _pct in _NUMBER.findall(text):
            if f"{float(number):g}" not in allowed:
                reasons.append(f"number not in the packet: {number}")
    return GuardResult(not reasons, parsed if not reasons else None, reasons)
