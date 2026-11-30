"""Statistical building blocks: Rasch model, reliability, correlations and Bayesian mastery.

Pure Python on purpose: class sizes are small (tens to a few hundred students), every formula stays
inspectable, and there is no numerical-library dependency to audit.
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Hashable, Sequence
from dataclasses import dataclass
from typing import Any


def sigmoid(x: float) -> float:
    if x >= 0:
        return 1.0 / (1.0 + math.exp(-x))
    e = math.exp(x)
    return e / (1.0 + e)


@dataclass(frozen=True, slots=True)
class RaschFit:
    theta: dict[Hashable, float]
    theta_se: dict[Hashable, float]
    b: dict[Hashable, float]

    def p(self, person: Hashable, item: Hashable) -> float | None:
        if person not in self.theta or item not in self.b:
            return None
        return sigmoid(self.theta[person] - self.b[item])


def fit_rasch(
    observations: dict[tuple[Any, Any], int],
    *,
    item_prior_mean: dict[Any, float] | None = None,
    theta_sd: float = 1.5,
    b_sd: float = 1.5,
    iterations: int = 100,
    tolerance: float = 1e-4,
) -> RaschFit:
    """Penalised joint maximum likelihood (MAP) for the 1-parameter logistic model.

    Gaussian priors keep estimates finite for perfect/zero scores and stabilise small classes. Item priors
    are centred on the faculty's difficulty tag (easy −1, medium 0, hard +1), so a few responses refine,
    rather than replace, the faculty's judgement.
    """
    persons = sorted({p for p, _ in observations}, key=str)
    items = sorted({i for _, i in observations}, key=str)
    prior = item_prior_mean or {}
    theta = dict.fromkeys(persons, 0.0)
    b = {i: prior.get(i, 0.0) for i in items}
    by_person: dict[Hashable, list[tuple[Hashable, int]]] = {p: [] for p in persons}
    by_item: dict[Hashable, list[tuple[Hashable, int]]] = {i: [] for i in items}
    for (p, i), u in observations.items():
        by_person[p].append((i, u))
        by_item[i].append((p, u))

    for _ in range(iterations):
        delta = 0.0
        for p in persons:
            grad = -theta[p] / theta_sd**2
            hess = -1.0 / theta_sd**2
            for i, u in by_person[p]:
                pr = sigmoid(theta[p] - b[i])
                grad += u - pr
                hess -= pr * (1 - pr)
            step = max(-1.0, min(1.0, grad / hess))
            theta[p] -= step
            delta = max(delta, abs(step))
        for i in items:
            mu = prior.get(i, 0.0)
            grad = -(b[i] - mu) / b_sd**2
            hess = -1.0 / b_sd**2
            for p, u in by_item[i]:
                pr = sigmoid(theta[p] - b[i])
                grad += pr - u
                hess -= pr * (1 - pr)
            step = max(-1.0, min(1.0, grad / hess))
            b[i] -= step
            delta = max(delta, abs(step))
        if delta < tolerance:
            break

    theta_se = {}
    for p in persons:
        info = 1.0 / theta_sd**2 + sum(
            sigmoid(theta[p] - b[i]) * (1 - sigmoid(theta[p] - b[i])) for i, _ in by_person[p]
        )
        theta_se[p] = 1.0 / math.sqrt(info)
    return RaschFit(theta=theta, theta_se=theta_se, b=b)


def estimate_theta(
    pairs: Sequence[tuple[int, float]],
    *,
    prior_mean: float = 0.0,
    prior_sd: float = 1.5,
    iterations: int = 40,
) -> float:
    """MAP ability from (score, item difficulty) pairs with item difficulties held fixed."""
    theta = prior_mean
    for _ in range(iterations):
        ps = [sigmoid(theta - b) for _, b in pairs]
        grad = sum(u - p for (u, _), p in zip(pairs, ps, strict=True)) - (theta - prior_mean) / prior_sd**2
        info = sum(p * (1 - p) for p in ps) + 1 / prior_sd**2
        step = grad / info
        theta += max(-1.0, min(1.0, step))
        if abs(step) < 1e-5:
            break
    return theta


def logistic_with_offsets(
    rows: Sequence[tuple[int, float, Sequence[float]]],
    *,
    prior_mean: Sequence[float],
    prior_sd: Sequence[float],
    iterations: int = 50,
) -> tuple[list[float], list[float]]:
    """MAP logistic regression where each row is (y, offset, covariates); returns (coefficients, SEs).

    Used with item difficulty as a fixed offset (offset = −b), so coefficients are person-level effects:
    ability, decline with position, extra difficulty on certain topics. Gaussian priors keep it stable on
    one student's 20-30 answers.
    """
    k = len(prior_mean)
    beta = list(prior_mean)
    info = [[0.0] * k for _ in range(k)]
    for _ in range(iterations):
        grad = [-(beta[j] - prior_mean[j]) / prior_sd[j] ** 2 for j in range(k)]
        info = [[(1 / prior_sd[i] ** 2 if i == j else 0.0) for j in range(k)] for i in range(k)]
        for y, offset, x in rows:
            p = sigmoid(offset + sum(bj * xj for bj, xj in zip(beta, x, strict=True)))
            w = p * (1 - p)
            for i in range(k):
                grad[i] += (y - p) * x[i]
                for j in range(k):
                    info[i][j] += w * x[i] * x[j]
        step = _solve(info, grad)
        beta = [bj + max(-1.0, min(1.0, sj)) for bj, sj in zip(beta, step, strict=True)]
        if max(abs(sj) for sj in step) < 1e-6:
            break
    cov = [_solve(info, [1.0 if i == j else 0.0 for i in range(k)]) for j in range(k)]
    return beta, [max(cov[j][j], 0.0) ** 0.5 for j in range(k)]


def _solve(a: Sequence[Sequence[float]], b: Sequence[float]) -> list[float]:
    """Gaussian elimination with partial pivoting for a small dense system."""
    n = len(b)
    m = [[*row, b[i]] for i, row in enumerate(a)]
    for c in range(n):
        piv = max(range(c, n), key=lambda r: abs(m[r][c]))
        m[c], m[piv] = m[piv], m[c]
        if abs(m[c][c]) < 1e-12:
            return [0.0] * n
        for r in range(n):
            if r != c:
                f = m[r][c] / m[c][c]
                m[r] = [vr - f * vc for vr, vc in zip(m[r], m[c], strict=True)]
    return [m[i][n] / m[i][i] for i in range(n)]


def fisher_greater(k1: int, n1: int, k2: int, n2: int) -> float:
    """One-sided Fisher exact test: P(a success rate this much higher in group 1 than group 2 by chance)."""
    total, successes = n1 + n2, k1 + k2
    denom = math.comb(total, n1)
    return min(
        1.0,
        sum(
            math.comb(successes, x) * math.comb(total - successes, n1 - x)
            for x in range(k1, min(n1, successes) + 1)
        )
        / denom,
    )


def poisson_binomial_cdf(k: int, ps: Sequence[float]) -> float:
    """P(X ≤ k) where X is the number of successes in independent trials with probabilities ps."""
    dist = [1.0]
    for p in ps:
        nxt = [0.0] * (len(dist) + 1)
        for j, q in enumerate(dist):
            nxt[j] += q * (1 - p)
            nxt[j + 1] += q * p
        dist = nxt
    return min(1.0, sum(dist[: k + 1]))


def person_fit_lz(pairs: Sequence[tuple[int, float]]) -> float | None:
    """Standardised log-likelihood lz (Drasgow, Levine & Williams, 1985) over (response, P(correct)) pairs.

    Values below about −1.64 indicate a response pattern that is unusual for the person's level.
    """
    if len(pairs) < 10:
        return None
    l0 = expected = variance = 0.0
    for u, raw in pairs:
        p = min(max(raw, 1e-6), 1 - 1e-6)
        l0 += u * math.log(p) + (1 - u) * math.log(1 - p)
        expected += p * math.log(p) + (1 - p) * math.log(1 - p)
        variance += p * (1 - p) * math.log(p / (1 - p)) ** 2
    if variance <= 0:
        return None
    return (l0 - expected) / math.sqrt(variance)


def spearman(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    if len(xs) < 3 or len(xs) != len(ys):
        return None

    def ranks(values: Sequence[float]) -> list[float]:
        order = sorted(range(len(values)), key=lambda k: values[k])
        result = [0.0] * len(values)
        i = 0
        while i < len(order):
            j = i
            while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
                j += 1
            avg = (i + j) / 2 + 1
            for k in range(i, j + 1):
                result[order[k]] = avg
            i = j + 1
        return result

    return pearson(ranks(xs), ranks(ys))


def pearson(xs: Sequence[float], ys: Sequence[float]) -> float | None:
    if len(xs) < 3:
        return None
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True))
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    if sxx == 0 or syy == 0:
        return None
    return sxy / math.sqrt(sxx * syy)


def kr20(matrix: Sequence[Sequence[int]]) -> float | None:
    """Kuder–Richardson 20 reliability for a students × items 0/1 matrix (Cronbach's α for binary items)."""
    if len(matrix) < 5 or not matrix[0] or len(matrix[0]) < 2:
        return None
    k = len(matrix[0])
    totals = [sum(row) for row in matrix]
    var_total = statistics.pvariance(totals)
    if var_total == 0:
        return None
    pq = 0.0
    for j in range(k):
        p = sum(row[j] for row in matrix) / len(matrix)
        pq += p * (1 - p)
    return (k / (k - 1)) * (1 - pq / var_total)


def binomial_tail(k: int, n: int, p: float) -> float:
    """P(X ≥ k) for X ~ Binomial(n, p)."""
    if k <= 0:
        return 1.0
    return sum(math.comb(n, x) * p**x * (1 - p) ** (n - x) for x in range(k, n + 1))


def beta_mastery(successes: float, failures: float) -> tuple[float, float, float]:
    """Mean and approximate 80% interval of a Beta(1 + s, 1 + f) posterior (normal approximation)."""
    a, b = 1.0 + successes, 1.0 + failures
    mean = a / (a + b)
    sd = math.sqrt(a * b / ((a + b) ** 2 * (a + b + 1)))
    return mean, max(0.0, mean - 1.2816 * sd), min(1.0, mean + 1.2816 * sd)
