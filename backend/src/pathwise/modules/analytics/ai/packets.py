"""Findings packets: the only thing an AI model would ever see.

Small, anonymised, already-ranked facts. No names, roll numbers, raw answers or events. Everything in
a packet was computed deterministically; the model's job is wording, not analysis.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

MAX_STUDENT_FINDINGS = 5
MAX_CLASS_MOVES = 6

_DROP_KEYS = {"item_ids", "dependent_ids", "root_topic_id", "topic_id"}


# Statistical internals a student's paragraph must never quote (they mean nothing to a student).
_STUDENT_DROP = {"p_value", "lz", "theta", "theta_se", "bias", "z", "rte", "chance", "expected"}
# Where marks went, in the student's words (the same wording the feedback page uses).
STUDENT_CAUSE = {
    "not_reached": "ran out of time",
    "left_blank": "left blank",
    "rapid_guess": "answered in a few seconds",
    "changed_right_answer": "changed a right answer",
    "slip": "slips on questions you know",
    "misconception": "a recurring trap",
    "recurring_error": "a mistake you keep making",
    "partly_right": "marks dropped in partly-right answers",
    "prerequisite_gap": "an earlier topic to revisit",
    "not_yet_learned": "still to learn",
}


def _num(v: float) -> float | int:
    """6.0 → 6 (so a narrative says '6 marks', not '6.0 marks')."""
    r = round(v, 2)
    return int(r) if float(r).is_integer() else r


def _tidy(value: Any) -> Any:
    """Whole numbers as integers throughout ('702 marks', not '702.0 marks')."""
    if isinstance(value, float):
        return _num(value)
    if isinstance(value, dict):
        return {k: _tidy(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_tidy(v) for v in value]
    return value


def _facts(evidence: dict[str, Any], *, student: bool = False) -> dict[str, Any]:
    """Keep compact, meaningful evidence; round numbers; drop ids. For students, proportions become whole
    percentages ('57%') and statistical internals are left out."""
    out: dict[str, Any] = {}
    for k, v in evidence.items():
        if k in _DROP_KEYS or (student and k in _STUDENT_DROP):
            continue
        if isinstance(v, float):
            out[k] = f"{round(v * 100)}%" if student and 0 < v < 1 else _num(v)
        elif isinstance(v, list) and len(v) > 6:
            out[k] = v[:6]
        else:
            out[k] = v
    return out


def student_packet(
    *, course_code: str, assessment_code: str, marks: str, details: dict[str, Any], pattern: str
) -> dict[str, Any]:
    findings = [
        f for f in details.get("findings", []) if "student" in f.get("audience", []) and f.get("student_text")
    ][:MAX_STUDENT_FINDINGS]
    impact = details.get("marks_impact") or {}
    mastery = details.get("mastery") or []
    return {
        "v": 1,
        "scope": "student_feedback",
        "course": course_code,
        "test": assessment_code,
        "marks": marks,
        # No learning-pattern label: an indicator for faculty must never become a label in a student's paragraph.
        "findings": [
            {
                "id": f["id"],
                "code": f["code"],
                "marks_at_stake": _num(float(f["impact_marks"])),
                "questions": f["items"][:6],
                "positive": f["positive"],
                "facts": _facts(f["evidence"], student=True),
            }
            for f in findings
        ],
        "marks_lost": {
            "total": _num(float(impact.get("total_lost") or 0)),
            "within_quick_reach": _num(float(impact.get("recoverable") or 0)),
            "by_cause": {
                STUDENT_CAUSE.get(c["cause"], c["cause"].replace("_", " ")): _num(float(c["marks"]))
                for c in impact.get("causes", [])
            },
        },
        "topics": {
            "doing_well": [
                m["topic"] for m in mastery if m["label"] == "secure" or (m.get("now") or 0) >= 0.8
            ][:4],
            "not_yet": [m["topic"] for m in mastery if m["label"] == "not_yet"][:4],
        },
    }


def class_packet(*, course_code: str, assessment_code: str, report: dict[str, Any]) -> dict[str, Any]:
    quality = report.get("quality") or {}
    tidy: dict[str, Any] = _tidy(
        {
            "v": 1,
            "scope": "class_briefing",
            "course": course_code,
            "test": assessment_code,
            "students": report.get("students"),
            "moves": [
                {
                    "code": m["code"],
                    "title": m["title"],
                    "students": m["students"],
                    "marks": m["marks"],
                    "questions": m.get("items", [])[:8],
                }
                for m in report.get("teaching_moves", [])[:MAX_CLASS_MOVES]
            ],
            "reteach_groups": [
                {"trap": g["tag"], "students": g["student_count"]} for g in report.get("groups", [])[:4]
            ],
            "habits": report.get("habits"),
            "marks_lost_by_cause": report.get("impact"),
            "test_quality": {
                k: quality.get(k) for k in ("kr20", "speededness", "low_effort_share", "items_needing_review")
            },
        }
    )
    return tidy


def canonical(packet: dict[str, Any]) -> str:
    return json.dumps(packet, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def packet_hash(packet: dict[str, Any]) -> str:
    return hashlib.sha256(canonical(packet).encode()).hexdigest()


def estimate_tokens(text: str) -> int:
    """Conservative estimate (~3.5 characters per token for English JSON); providers report exact usage."""
    return max(1, round(len(text) / 3.5))
