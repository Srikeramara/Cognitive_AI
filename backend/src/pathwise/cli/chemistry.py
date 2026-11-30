"""Procedural, chemically correct question generators for the demo course CY1101 (seed data only)."""

from __future__ import annotations

import random
import re
from dataclasses import dataclass, field

ATOMIC_MASS = {
    "H": 1.008,
    "C": 12.011,
    "N": 14.007,
    "O": 15.999,
    "Na": 22.990,
    "Mg": 24.305,
    "Al": 26.982,
    "S": 32.06,
    "Cl": 35.45,
    "K": 39.098,
    "Ca": 40.078,
    "Fe": 55.845,
}
SUBSCRIPT = str.maketrans("0123456789", "₀₁₂₃₄₅₆₇₈₉")


def molar_mass(formula: str) -> float:
    total = 0.0
    for element, count in re.findall(r"([A-Z][a-z]?)(\d*)", formula):
        total += ATOMIC_MASS[element] * (int(count) if count else 1)
    return total


def pretty(formula: str) -> str:
    return formula.translate(SUBSCRIPT)


def sig(x: float, digits: int = 3) -> str:
    return f"{x:.{digits}g}" if abs(x) < 1000 else f"{x:,.0f}"


@dataclass
class GeneratedOption:
    label: str
    body: str
    is_correct: bool
    rationale: str | None = None


@dataclass
class GeneratedQuestion:
    key: str  # generator family, used to place the item in assessments
    topic: str
    co: str
    question_type: str
    stem: str
    difficulty: str
    demand: str
    bloom: int
    expected_seconds: int
    skills: list[str]
    explanation: str
    options: list[GeneratedOption] = field(default_factory=list)
    numeric_answer: float | None = None
    numeric_tolerance: float | None = None
    unit: str | None = None
    ambiguous: bool = False  # demo: an item whose two options differ only by rounding


def _mcq(rng: random.Random, correct: str, distractors: list[tuple[str, str]]) -> list[GeneratedOption]:
    seen, pool = {correct}, []
    for body, why in distractors:
        if body not in seen:
            seen.add(body)
            pool.append((body, why))
    entries = [(correct, None, True), *[(b, w, False) for b, w in pool[:3]]]
    rng.shuffle(entries)
    return [GeneratedOption("ABCD"[i], b, ok, w) for i, (b, w, ok) in enumerate(entries)]


COMPOUNDS = ["H2O", "CO2", "NaCl", "CaCO3", "H2SO4", "NH3", "C6H12O6", "CH4", "MgO", "NaOH", "KCl", "Al2O3"]


def molar_mass_question(rng: random.Random, formula: str) -> GeneratedQuestion:
    m = molar_mass(formula)
    no_subscripts = sum(ATOMIC_MASS[e] for e, _ in re.findall(r"([A-Z][a-z]?)(\d*)", formula))
    return GeneratedQuestion(
        key="molar_mass",
        topic="Molar mass",
        co="CO2",
        question_type="mcq_single",
        stem=f"What is the molar mass of {pretty(formula)}?",
        difficulty="easy",
        demand="concept",
        bloom=3,
        expected_seconds=60,
        skills=["molar mass"],
        explanation=f"Add atomic masses × subscripts: {sig(m, 5)} g/mol.",
        options=_mcq(
            rng,
            f"{m:.2f} g/mol",
            [
                (f"{no_subscripts:.2f} g/mol", "ignores subscripts"),
                (f"{m + 16:.2f} g/mol", "adds an extra oxygen"),
                (f"{m / 2:.2f} g/mol", "halves the formula"),
                (f"{m * 2:.2f} g/mol", "doubles the formula"),
            ],
        ),
    )


def moles_from_mass_question(rng: random.Random, formula: str) -> GeneratedQuestion:
    m = molar_mass(formula)
    mass = round(m * rng.choice([0.5, 1.5, 2, 2.5, 3, 0.25]), 1)
    n = mass / m
    return GeneratedQuestion(
        key="moles_numeric",
        topic="Mass–mole–particle conversions",
        co="CO2",
        question_type="numeric",
        stem=f"How many moles are present in {mass} g of {pretty(formula)}? (Answer in mol, to 2 decimal places)",
        difficulty="easy",
        demand="concept",
        bloom=3,
        expected_seconds=75,
        skills=["unit conversion"],
        explanation=f"n = m / M = {mass} / {m:.2f} = {n:.3f} mol.",
        numeric_answer=round(n, 3),
        numeric_tolerance=0.02,
        unit="mol",
    )


def _sci(x: float) -> str:
    return f"{x:.3e}".replace("e+", " × 10^")


def avogadro_question(rng: random.Random, formula: str) -> GeneratedQuestion:
    n = rng.choice([0.5, 2, 1.5, 3, 0.25])
    correct = n * 6.022e23
    return GeneratedQuestion(
        key="avogadro",
        topic="Avogadro's number & the mole",
        co="CO2",
        question_type="mcq_single",
        stem=f"How many molecules are present in {n} mol of {pretty(formula)}?",
        difficulty="easy",
        demand="concept",
        bloom=2,
        expected_seconds=60,
        skills=["Avogadro's number"],
        explanation=f"N = n × Nₐ = {n} × 6.022 × 10²³ = {_sci(correct)}.",
        options=_mcq(
            rng,
            _sci(correct),
            [
                (_sci(6.022e23 / n), "divides instead of multiplying"),
                (_sci(n * 6.022e22), "wrong power of ten"),
                (_sci(n * 3.011e23), "halves Avogadro's number"),
            ],
        ),
    )


BALANCING = [
    ("C3H8 + __O2 → 3CO2 + 4H2O", "O₂", 5, ["3", "4", "7"]),
    ("2H2 + __O2 → 2H2O", "O₂", 1, ["2", "3", "4"]),
    ("N2 + __H2 → 2NH3", "H₂", 3, ["1", "2", "6"]),
    ("CH4 + __O2 → CO2 + 2H2O", "O₂", 2, ["1", "3", "4"]),
    ("4Fe + __O2 → 2Fe2O3", "O₂", 3, ["2", "4", "6"]),
    ("2Al + __Cl2 → 2AlCl3", "Cl₂", 3, ["1", "2", "6"]),
]


def balancing_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    eq, species, answer, wrong = BALANCING[idx % len(BALANCING)]
    return GeneratedQuestion(
        key="balancing",
        topic="Balancing equations",
        co="CO3",
        question_type="mcq_single",
        stem=f"Balance the equation {pretty(eq)}. What is the coefficient of {species}?",
        difficulty="medium",
        demand="concept",
        bloom=3,
        expected_seconds=75,
        skills=["conservation of mass"],
        explanation=f"Count atoms on both sides; the coefficient of {species} is {answer}.",
        options=_mcq(rng, str(answer), [(w, "atom count error") for w in wrong]),
    )


# reactant, product, coefficient of reactant, coefficient of product, equation text
STOICH = [
    ("H2", "H2O", 2, 2, "2H2 + O2 → 2H2O"),
    ("C3H8", "CO2", 1, 3, "C3H8 + 5O2 → 3CO2 + 4H2O"),
    ("CH4", "H2O", 1, 2, "CH4 + 2O2 → CO2 + 2H2O"),
    ("Mg", "MgO", 2, 2, "2Mg + O2 → 2MgO"),
    ("CaCO3", "CO2", 1, 1, "CaCO3 → CaO + CO2"),
    ("N2", "NH3", 1, 2, "N2 + 3H2 → 2NH3"),
    ("C3H8", "H2O", 1, 4, "C3H8 + 5O2 → 3CO2 + 4H2O"),
]


def stoichiometry_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    reactant, product, cr, cp, eq = STOICH[idx % len(STOICH)]
    mr, mp = molar_mass(reactant), molar_mass(product)
    mass = round(mr * rng.choice([0.5, 1, 2, 0.25, 1.5]), 1)
    n_in = mass / mr
    correct = n_in * cp / cr * mp
    return GeneratedQuestion(
        key="stoichiometry",
        topic="Mole ratios & multi-step conversions",
        co="CO3",
        question_type="mcq_single",
        stem=(
            f"How many grams of {pretty(product)} are produced when {mass} g of {pretty(reactant)} reacts "
            f"completely? ({pretty(eq)})"
        ),
        difficulty=rng.choice(["medium", "medium", "hard"]),
        demand="application",
        bloom=3,
        expected_seconds=120,
        skills=["unit conversion", "ratio reasoning"],
        explanation=(
            f"{mass} g ÷ {mr:.2f} g/mol = {n_in:.3f} mol {pretty(reactant)} → × {cp}/{cr} = "
            f"{n_in * cp / cr:.3f} mol {pretty(product)} → × {mp:.2f} g/mol = {correct:.3g} g."
        ),
        options=_mcq(
            rng,
            f"{sig(correct)} g",
            [
                (f"{sig(n_in * mp)} g", "ignores the mole ratio"),
                (f"{sig(n_in * cr / cp * mp)} g", "inverts the mole ratio"),
                (f"{sig(mass * cp / cr)} g", "applies the ratio to mass"),
                (f"{sig(correct * 2)} g", "doubles the result"),
            ],
        ),
    )


# reactant A, reactant B, coef A, coef B, equation
LIMITING = [
    ("N₂", "H₂", 1, 3, "N₂ + 3H₂ → 2NH₃"),
    ("H₂", "O₂", 2, 1, "2H₂ + O₂ → 2H₂O"),
    ("Al", "Cl₂", 2, 3, "2Al + 3Cl₂ → 2AlCl₃"),
    ("CH₄", "O₂", 1, 2, "CH₄ + 2O₂ → CO₂ + 2H₂O"),
]


def limiting_mcq_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    a, b, ca, cb, eq = LIMITING[idx % len(LIMITING)]
    na = rng.choice([2.0, 3.0, 4.0, 5.0])
    nb = round(na * cb / ca * rng.choice([0.6, 0.75, 1.4, 1.8]), 1)
    limiting = b if nb / cb < na / ca else a
    return GeneratedQuestion(
        key="limiting_mcq",
        topic="Limiting reagent",
        co="CO3",
        question_type="mcq_single",
        stem=f"A vessel contains {na} mol {a} and {nb} mol {b}. For {eq}, which reactant is limiting?",
        difficulty="medium",
        demand="application",
        bloom=4,
        expected_seconds=120,
        skills=["ratio reasoning"],
        explanation=f"Compare moles ÷ coefficient: {a} {na / ca:.2f}, {b} {nb / cb:.2f}. The smaller is limiting: {limiting}.",
        options=_mcq(
            rng,
            limiting,
            [
                (a if limiting == b else b, "compares moles without coefficients"),
                ("Neither: they are in exact ratio", "ratio misread"),
                ("Both are limiting", "misconception"),
            ],
        ),
    )


def limiting_numeric_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    pairs = [
        ("H2", "O2", "H2O", 2, 1, 2, "2H2 + O2 → 2H2O"),
        ("N2", "H2", "NH3", 1, 3, 2, "N2 + 3H2 → 2NH3"),
        ("CH4", "O2", "CO2", 1, 2, 1, "CH4 + 2O2 → CO2 + 2H2O"),
    ]
    a, b, p, ca, cb, cp, eq = pairs[idx % len(pairs)]
    ma, mb = rng.choice([4.0, 8.0, 10.0, 16.0]), rng.choice([16.0, 32.0, 20.0, 12.0])
    na, nb = ma / molar_mass(a), mb / molar_mass(b)
    extent = min(na / ca, nb / cb)
    product_mass = extent * cp * molar_mass(p)
    return GeneratedQuestion(
        key="limiting_numeric",
        topic="Limiting reagent",
        co="CO3",
        question_type="numeric",
        stem=(
            f"{ma} g of {pretty(a)} reacts with {mb} g of {pretty(b)} ({pretty(eq)}). "
            f"What mass of {pretty(p)} forms? (Answer in g)"
        ),
        difficulty="hard",
        demand="application",
        bloom=4,
        expected_seconds=180,
        skills=["unit conversion", "ratio reasoning", "limiting reagent"],
        explanation=f"Identify the limiting reactant from moles ÷ coefficient, then convert: {product_mass:.3g} g.",
        numeric_answer=round(product_mass, 3),
        numeric_tolerance=round(product_mass * 0.02, 3),
        unit="g",
    )


def ambiguous_limiting_question() -> GeneratedQuestion:
    """Mirrors the prototype's Q14: two options differ only by molar-mass rounding."""
    return GeneratedQuestion(
        key="limiting_ambiguous",
        topic="Limiting reagent",
        co="CO3",
        question_type="mcq_single",
        stem="10.0 g of Al reacts with 10.0 g of Cl₂ (2Al + 3Cl₂ → 2AlCl₃). Which reactant is limiting, and what mass of AlCl₃ forms?",
        difficulty="hard",
        demand="application",
        bloom=4,
        expected_seconds=180,
        skills=["limiting reagent", "unit conversion"],
        explanation="Cl₂ is limiting: 10.0 / 70.90 = 0.141 mol → 0.0940 mol AlCl₃ × 133.33 = 12.5 g.",
        options=[
            GeneratedOption("A", "Al is limiting; 37.6 g AlCl₃", False, "chooses the smaller mass"),
            GeneratedOption("B", "Cl₂ is limiting; 12.5 g AlCl₃", True),
            GeneratedOption("C", "Cl₂ is limiting; 12.6 g AlCl₃", False, "rounds Cl₂ molar mass to 71.0"),
            GeneratedOption("D", "Neither; 20.0 g AlCl₃", False, "adds the masses"),
        ],
        ambiguous=True,
    )


REACTION_TYPES = [
    ("AgNO₃(aq) + NaCl(aq) → AgCl(s) + NaNO₃(aq)", "Precipitation"),
    ("HCl(aq) + NaOH(aq) → NaCl(aq) + H₂O(l)", "Neutralisation"),
    ("CaCO₃(s) → CaO(s) + CO₂(g)", "Decomposition"),
    ("CH₄(g) + 2O₂(g) → CO₂(g) + 2H₂O(g)", "Combustion"),
    ("Zn(s) + CuSO₄(aq) → ZnSO₄(aq) + Cu(s)", "Displacement"),
]


def reaction_type_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    eq, answer = REACTION_TYPES[idx % len(REACTION_TYPES)]
    others = [t for _, t in REACTION_TYPES if t != answer]
    return GeneratedQuestion(
        key="reaction_type",
        topic="Types of chemical reactions",
        co="CO5",
        question_type="mcq_single",
        stem=f"Classify the reaction: {eq}",
        difficulty="easy",
        demand="concept",
        bloom=4,
        expected_seconds=60,
        skills=["classification"],
        explanation=f"This is a {answer.lower()} reaction.",
        options=_mcq(rng, answer, [(o, "classification error") for o in others]),
    )


def molarity_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    formula = ["NaOH", "NaCl", "KCl", "C6H12O6"][idx % 4]
    m = molar_mass(formula)
    mass, volume_ml = round(m * rng.choice([0.1, 0.2, 0.25, 0.5]), 2), rng.choice([250, 500, 1000])
    molarity = mass / m / (volume_ml / 1000)
    return GeneratedQuestion(
        key="molarity",
        topic="Molarity & molality",
        co="CO4",
        question_type="numeric",
        stem=f"{mass} g of {pretty(formula)} is dissolved to make {volume_ml} mL of solution. What is its molarity? (mol/L)",
        difficulty="medium",
        demand="application",
        bloom=3,
        expected_seconds=90,
        skills=["unit conversion"],
        explanation=f"M = (m / M) / V = ({mass} / {m:.2f}) / {volume_ml / 1000} = {molarity:.3f} M.",
        numeric_answer=round(molarity, 3),
        numeric_tolerance=0.01,
        unit="mol/L",
    )


def dilution_question(rng: random.Random, idx: int) -> GeneratedQuestion:
    m1, v1 = rng.choice([1.0, 2.0, 0.5]), rng.choice([50, 100, 25])
    v2 = v1 * rng.choice([2, 4, 5])
    m2 = m1 * v1 / v2
    return GeneratedQuestion(
        key="dilution",
        topic="Dilution",
        co="CO4",
        question_type="mcq_single",
        stem=f"{v1} mL of {m1} M HCl is diluted to {v2} mL. What is the new concentration?",
        difficulty="medium",
        demand="application",
        bloom=3,
        expected_seconds=120,
        skills=["M₁V₁ = M₂V₂"],
        explanation=f"M₂ = M₁V₁ / V₂ = {m1} × {v1} / {v2} = {m2:.3g} M.",
        options=_mcq(
            rng,
            f"{m2:.3g} M",
            [
                (f"{m1 * v2 / v1:.3g} M", "inverts the volumes"),
                (f"{m1:.3g} M", "assumes concentration is unchanged"),
                (f"{m2 * 2:.3g} M", "arithmetic slip"),
            ],
        ),
    )
