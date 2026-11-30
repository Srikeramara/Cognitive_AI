"""Small statistical building blocks used by the engine's significance tests."""

import math
import random

import pytest

from pathwise.modules.analytics.engine.stats import (
    estimate_theta,
    fisher_greater,
    logistic_with_offsets,
    poisson_binomial_cdf,
)


def test_poisson_binomial_matches_binomial_when_probabilities_are_equal() -> None:
    n, p, k = 7, 0.6, 2
    binomial = sum(math.comb(n, j) * p**j * (1 - p) ** (n - j) for j in range(k + 1))
    assert poisson_binomial_cdf(k, [p] * n) == pytest.approx(binomial)
    assert poisson_binomial_cdf(n, [0.3, 0.9]) == pytest.approx(1.0)


def test_fisher_needs_real_evidence_before_calling_a_change() -> None:
    assert fisher_greater(2, 2, 1, 2) == pytest.approx(0.5)  # 2/2 → 1/2 is nothing
    assert fisher_greater(4, 4, 0, 4) < 0.05  # 4/4 → 0/4 is a real drop


def test_estimate_theta_moves_with_the_evidence() -> None:
    items = [-1.0, -0.5, 0.0, 0.5, 1.0, 1.5]
    high = estimate_theta([(1, b) for b in items], prior_mean=0.0)
    low = estimate_theta([(0, b) for b in items], prior_mean=0.0)
    assert low < 0.0 < high and math.isfinite(high)


def test_logistic_with_offsets_recovers_a_position_effect() -> None:
    rng = random.Random(7)  # noqa: S311 - simulation, not security
    rows = []
    for i in range(600):
        pos, gap, b = (i % 28) / 27 - 0.5, 1.0 if i % 5 == 0 else 0.0, rng.gauss(0, 1)
        eta = 0.8 - 1.5 * pos - 2.0 * gap - b
        rows.append((int(rng.random() < 1 / (1 + math.exp(-eta))), -b, (1.0, pos, gap)))
    coef, se = logistic_with_offsets(rows, prior_mean=(0.0, 0.0, 0.0), prior_sd=(3.0, 3.0, 3.0))
    assert coef[1] == pytest.approx(-1.5, abs=3 * se[1])
    assert coef[2] == pytest.approx(-2.0, abs=3 * se[2])
