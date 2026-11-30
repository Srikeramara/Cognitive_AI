"""Regression guard on the engine's measured accuracy (Monte Carlo over simulated classes).

If a change makes a diagnosis less sensitive or noisier, this fails. See pathwise/cli/validate_engine.py
and docs/analytics-engine.md for the full numbers.
"""

from pathwise.cli import validate_engine

MIN_SENSITIVITY = 0.7
MAX_ALARM_RATE = 0.07


def test_each_scenario_is_detected_and_ordinary_students_are_rarely_flagged() -> None:
    result = validate_engine.run(runs=25, seed=2024)
    weak = {k: v for k, v in result["sensitivity"].items() if v < MIN_SENSITIVITY}
    noisy = {k: v for k, v in result["alarm_rate_ordinary_students"].items() if v > MAX_ALARM_RATE}
    assert not weak, f"diagnoses below {MIN_SENSITIVITY:.0%} sensitivity: {weak} ({result['typical_misses']})"
    assert not noisy, f"findings above {MAX_ALARM_RATE:.0%} false-alarm rate: {noisy}"
