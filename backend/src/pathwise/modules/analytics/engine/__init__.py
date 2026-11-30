"""Pathwise analytics engine (v2). Pure functions over plain data; no database access."""

from pathwise.modules.analytics.engine.core import (
    ENGINE_VERSION,
    AttemptAnalysis,
    AttemptObs,
    Breakdown,
    ItemMeta,
    ItemStats,
    ResponseObs,
    Thresholds,
    analyse_attempt,
    classify,
    co_attainment,
    item_statistics,
)
from pathwise.modules.analytics.engine.findings import Finding
from pathwise.modules.analytics.engine.pipeline import AssessmentAnalysis, analyse_assessment
from pathwise.modules.analytics.engine.student import CourseContext, HistoryObs, StudentV2, normalise_tag

__all__ = [
    "ENGINE_VERSION",
    "AssessmentAnalysis",
    "AttemptAnalysis",
    "AttemptObs",
    "Breakdown",
    "CourseContext",
    "Finding",
    "HistoryObs",
    "ItemMeta",
    "ItemStats",
    "ResponseObs",
    "StudentV2",
    "Thresholds",
    "analyse_assessment",
    "analyse_attempt",
    "classify",
    "co_attainment",
    "item_statistics",
    "normalise_tag",
]
