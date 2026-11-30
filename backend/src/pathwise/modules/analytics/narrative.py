"""Turns engine findings into short summaries.

The deterministic ``TemplateNarrator`` is the default and is always available. An AI narrator (see
``analytics/ai``) may later rephrase the *same* findings; it can never add numbers or claims.
"""

from __future__ import annotations

from typing import Protocol

from pathwise.modules.analytics.engine import StudentV2
from pathwise.modules.analytics.models import LearningPattern


class Narrator(Protocol):
    def student_summary(self, student: StudentV2) -> str: ...

    def faculty_summary(self, student: StudentV2) -> str: ...


_OPENING = {
    LearningPattern.FLUENT: "You worked accurately and at a comfortable pace.",
    LearningPattern.CORRECT_BUT_SLOW: (
        "Your answers were mostly right, but multi-step problems took longer. "
        "This is a speed gap, not a knowledge gap: timed practice will help."
    ),
    LearningPattern.FAST_BUT_ERROR_PRONE: "You moved quickly and lost some marks along the way. Here is exactly where they went.",
    LearningPattern.SLOW_AND_INCORRECT: "Some topics need another look before the next test. The plan below shows where to start.",
    LearningPattern.LOW_EFFORT: "This test probably doesn't show what you really know.",
    LearningPattern.INSUFFICIENT_DATA: "There isn't enough information from this attempt for detailed feedback on your approach.",
}


class TemplateNarrator:
    """Deterministic, encouraging, exam-stress-aware wording (Indian English)."""

    def student_summary(self, student: StudentV2) -> str:
        opening = _OPENING[student.pattern]
        if student.pattern == LearningPattern.FAST_BUT_ERROR_PRONE and (student.time_ratio or 0) > 0.85:
            # "Not slow" isn't "fast": at a normal pace, don't tell the student they rushed.
            opening = "You worked at a steady pace but lost some marks. Here is exactly where they went."
        parts = [opening]
        concerns = [
            f for f in student.findings if not f.positive and "student" in f.audience and f.student_text
        ]
        if student.pattern != LearningPattern.LOW_EFFORT:
            parts.extend(f.student_text for f in concerns[:2] if f.student_text not in parts[0])
        impact = student.sections.get("marks_impact", {})
        if (
            impact.get("recoverable")
            and impact.get("total_lost")
            and student.pattern != LearningPattern.LOW_EFFORT
        ):
            parts.append(
                f"{impact['recoverable']:g} of the {impact['total_lost']:g} marks you lost are within quick reach."
            )
        strength = next((f for f in student.findings if f.code == "STRENGTH"), None)
        if strength:
            parts.append(strength.student_text)
        return " ".join(parts)

    def faculty_summary(self, student: StudentV2) -> str:
        label = student.pattern.value.replace("_", " ")
        lines = [f"Indicator: {label} (engine v2, for faculty review, not a diagnosis)."]
        concerns = [f for f in student.findings if not f.positive]
        lines.extend(f.faculty_text for f in concerns[:3])
        if concerns and concerns[0].faculty_action:
            lines.append(f"Suggested next step: {concerns[0].faculty_action}")
        return " ".join(lines)


default_narrator: Narrator = TemplateNarrator()
