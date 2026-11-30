"""Ten student scenarios with the diagnosis the engine must reach (ground truth for acceptance testing).

The same definitions feed the demo seed ("Unit Test 3 · Diagnostic") and the scenario acceptance test,
which drives every student through the real HTTP API and then checks the engine's conclusions.
"""

from __future__ import annotations

import random
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from pathwise.cli import chemistry as chem
from pathwise.cli.simulation import Behaviour

MOLE_RATIO_TRAP = "ignores the mole ratio"
ROOT_TOPIC = "Mass–mole–particle conversions"


@dataclass(frozen=True, slots=True)
class Scenario:
    key: str
    title: str
    story: str
    behaviour: Behaviour
    pattern: set[str] = field(default_factory=set)  # acceptable patterns (empty = any)
    must_find: set[str] = field(default_factory=set)
    must_not_find: set[str] = field(default_factory=set)
    checks: tuple[str, ...] = ()  # extra named checks, see evaluate()


SCENARIOS: list[Scenario] = [
    Scenario(
        "fluent",
        "Fluent and well calibrated",
        "Strong student who works steadily and knows when they know.",
        Behaviour(
            "fluent",
            ability=2.3,
            concept_pace=0.75,
            application_pace=0.85,
            change_rate=0.04,
            harmful_changes=0.0,
        ),
        pattern={"fluent"},
        must_find={"STRENGTH"},
        must_not_find={"LOW_EFFORT", "TIME_TROUBLE", "MISCONCEPTION", "SECOND_GUESSING", "ROOT_CAUSE"},
    ),
    Scenario(
        "slow",
        "Correct but slow",
        "Understands the chemistry but takes nearly twice as long on multi-step problems.",
        Behaviour("slow", ability=2.1, concept_pace=1.05, application_pace=1.7, change_rate=0.05),
        pattern={"correct_but_slow"},
        must_find={"SLOW_APPLICATION"},
        must_not_find={"LOW_EFFORT", "TIME_TROUBLE"},
    ),
    Scenario(
        "rapid",
        "Disengaged rapid guesser",
        "Clicks through most questions in a couple of seconds.",
        Behaviour("rapid", ability=0.5, rapid_rate=0.9, confidence="none"),
        pattern={"low_effort"},
        must_find={"LOW_EFFORT"},
        must_not_find={"MISCONCEPTION", "ROOT_CAUSE", "SLIPS"},
        checks=("no_knowledge_diagnosis",),
    ),
    Scenario(
        "misconception",
        "Confident misconception",
        "Repeatedly ignores the mole ratio, and is sure of it.",
        Behaviour(
            "misconception", ability=0.9, trap=MOLE_RATIO_TRAP, trap_rate=0.95, confidence="overconfident"
        ),
        must_find={"MISCONCEPTION"},
        must_not_find={"LOW_EFFORT"},
        checks=("trap_named", "trap_confident"),
    ),
    Scenario(
        "prerequisite",
        "Prerequisite gap",
        "Shaky on converting grams to moles, so every later topic built on it falls apart.",
        Behaviour(
            "prerequisite",
            ability=1.2,
            topic_penalties=(
                (ROOT_TOPIC, 4.5),
                ("Mole ratios & multi-step conversions", 3.0),
                ("Limiting reagent", 3.0),
            ),
        ),
        must_find={"ROOT_CAUSE"},
        must_not_find={"LOW_EFFORT"},
        checks=("root_is_prerequisite",),
    ),
    Scenario(
        "slips",
        "Careless slips",
        "A strong student who rushes and drops easy marks.",
        Behaviour("slips", ability=2.6, slip_rate=0.25, concept_pace=0.6, application_pace=0.7),
        must_find={"SLIPS"},
        must_not_find={"LOW_EFFORT", "ROOT_CAUSE"},
        checks=("slips_recoverable",),
    ),
    Scenario(
        "second_guess",
        "Second-guesser",
        "Gets it right first, then talks themselves out of it.",
        Behaviour("second_guess", ability=1.4, change_rate=0.55, harmful_changes=0.9),
        must_find={"SECOND_GUESSING"},
        must_not_find={"LOW_EFFORT", "REVIEW_HELPS"},
    ),
    Scenario(
        "time_trouble",
        "Poor pacing",
        "Spends far too long on the first questions and runs out of time.",
        Behaviour("time_trouble", ability=1.2, early_overinvest=3.5, concept_pace=1.4, application_pace=1.4),
        must_find={"TIME_TROUBLE"},
        must_not_find={"LOW_EFFORT"},
        checks=("unreached_counted",),
    ),
    Scenario(
        "fatigue",
        "Fades in the second half",
        "Starts strongly, then accuracy collapses as the test goes on.",
        Behaviour("fatigue", ability=2.4, fatigue=5.0),
        must_find={"STAMINA_DROP"},
        must_not_find={"LOW_EFFORT"},
    ),
    Scenario(
        "pwd",
        "PwD student with compensatory time",
        "Works at a steady pace using UGC compensatory time (20 minutes per hour).",
        Behaviour("pwd", ability=1.3, concept_pace=1.0, application_pace=1.05, multiplier=round(80 / 60, 3)),
        pattern={"fluent", "fast_but_error_prone"},
        must_not_find={"TIME_TROUBLE", "SLOW_APPLICATION", "LOW_EFFORT"},
        checks=("pwd_not_slow",),
    ),
]


def cohort_behaviour(rng: random.Random, index: int) -> Behaviour:
    """An ordinary classmate: provides realistic item statistics around the scenario students."""
    return Behaviour(
        f"cohort-{index}",
        ability=rng.gauss(0.5, 0.9),
        concept_pace=max(0.5, rng.gauss(1.0, 0.15)),
        application_pace=max(0.5, rng.gauss(1.1, 0.2)),
        change_rate=0.08,
        harmful_changes=0.3,
    )


def diagnostic_paper(rng: random.Random) -> list[chem.GeneratedQuestion]:
    """28 questions along the prerequisite chain: mass ↔ moles → mole ratios → limiting reagent.

    Enough evidence per topic for confident diagnoses, and ≥ 10 trustworthy answers per half for the
    stamina analysis.
    """
    compounds = ["H2O", "CO2", "NaCl", "CaCO3", "NH3", "CH4"]
    seen: set[str] = set()

    def unique(
        make: Callable[[random.Random, Any], chem.GeneratedQuestion], arg: Any
    ) -> chem.GeneratedQuestion:
        """A paper never asks the same question twice: redraw the numbers until the stem is new."""
        q = make(rng, arg)
        for _ in range(20):
            if q.stem not in seen:
                break
            q = make(rng, arg)
        seen.add(q.stem)
        return q

    # Four questions on the prerequisite topic: with three, a weak student guessing two right is too likely
    # for a confident root-cause call.
    questions = [unique(chem.moles_from_mass_question, c) for c in compounds[:4]]
    questions += [unique(chem.avogadro_question, c) for c in ("NH3", "CH4")]
    questions += [unique(chem.molar_mass_question, c) for c in ("H2SO4", "MgO")]
    questions += [unique(chem.balancing_question, i) for i in (0, 2, 4)]
    # Mole-ratio questions where the ratio isn't 1:1, so the "ignores the mole ratio" trap is offered each time.
    questions += [unique(chem.stoichiometry_question, i) for i in (1, 2, 5, 6, 1, 2, 5)]
    questions += [unique(chem.limiting_mcq_question, i) for i in range(6)]
    questions += [unique(chem.reaction_type_question, i) for i in range(4)]
    # Interleave topics (round-robin) so no topic is bunched at the start or end of the paper.
    by_topic: dict[str, list[chem.GeneratedQuestion]] = {}
    for q in questions:
        by_topic.setdefault(q.topic, []).append(q)
    mixed: list[chem.GeneratedQuestion] = []
    while any(by_topic.values()):
        for bucket in by_topic.values():
            if bucket:
                mixed.append(bucket.pop(0))
    return mixed


DIAGNOSTIC_TITLE = "Unit Test 3 · Diagnostic"
DIAGNOSTIC_CODE = "UT-3"
DIAGNOSTIC_MINUTES = 70


def evaluate(
    scenario: Scenario, insight: dict[str, Any], attempt_multiplier: float | None = None
) -> list[str]:
    """Return a list of problems (empty = the engine reached the expected diagnosis)."""
    problems: list[str] = []
    details = insight["details"]
    codes = {f["code"] for f in details.get("findings", [])}
    if scenario.pattern and insight["pattern"] not in scenario.pattern:
        problems.append(f"pattern {insight['pattern']} not in {sorted(scenario.pattern)}")
    for code in scenario.must_find - codes:
        problems.append(f"missing finding {code}")
    for code in scenario.must_not_find & codes:
        problems.append(f"unexpected finding {code}")
    for check in scenario.checks:
        if check == "no_knowledge_diagnosis" and (codes - {"LOW_EFFORT"} or details.get("root_causes")):
            problems.append(f"diagnosed beyond low effort: {sorted(codes - {'LOW_EFFORT'})}")
        if check == "trap_named" and not any(
            m["tag"] == MOLE_RATIO_TRAP for m in details.get("misconceptions", [])
        ):
            problems.append(f"trap '{MOLE_RATIO_TRAP}' not identified")
        if check == "trap_confident" and not any(
            m["tag"] == MOLE_RATIO_TRAP and m["high_confidence"] >= 2
            for m in details.get("misconceptions", [])
        ):
            problems.append("confidence in the trap not detected")
        if check == "root_is_prerequisite" and not any(
            rc["root"] == ROOT_TOPIC for rc in details.get("root_causes", [])
        ):
            problems.append(f"root cause {ROOT_TOPIC} not identified")
        if check == "slips_recoverable":
            impact = details.get("marks_impact", {})
            if not any(c["cause"] == "slip" for c in impact.get("causes", [])):
                problems.append("slip marks not attributed")
        if check == "unreached_counted" and not details.get("pacing", {}).get("unreached_items"):
            problems.append("unreached questions not counted")
        if check == "pwd_not_slow":
            ratio = details.get("speed", {}).get("time_ratio")
            if ratio is None or ratio > 1.2:
                problems.append(f"PwD student judged slow (time ratio {ratio})")
            if attempt_multiplier is not None and attempt_multiplier < 1.3:
                problems.append("compensatory time not applied to the attempt")
    return problems
