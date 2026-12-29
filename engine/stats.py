"""Statistical primitives for CounterCall: Wilson intervals, clustering, and walk-forward validation."""

from __future__ import annotations

import heapq
import math
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from itertools import groupby
from typing import Callable, Iterable, Mapping, Optional, Sequence


@dataclass(frozen=True)
class WilsonCI:
    k: int
    n: int
    rate: float
    low: float
    high: float

    def to_dict(self) -> dict:
        return {
            "k": self.k,
            "n": self.n,
            "rate": round(self.rate, 4),
            "low": round(self.low, 4),
            "high": round(self.high, 4),
        }


def wilson_interval(k: int, n: int, z: float = 1.959963984540054) -> WilsonCI:
    """Compute exact Wilson score confidence interval (default 95%)."""
    if n <= 0:
        return WilsonCI(k=0, n=0, rate=0.0, low=0.0, high=0.0)
    k_clamped = max(0, min(k, n))
    p = k_clamped / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)) / denom
    low = max(0.0, center - half) if k_clamped > 0 else 0.0
    high = min(1.0, center + half) if k_clamped < n else 1.0
    return WilsonCI(
        k=k_clamped,
        n=n,
        rate=p,
        low=low,
        high=high,
    )


def newcombe_diff_interval(k1: int, n1: int, k2: int, n2: int) -> dict:
    """Compute the Newcombe hybrid Wilson interval for a difference in proportions."""
    if n1 <= 0 or n2 <= 0:
        return {"diff": 0.0, "low": -1.0, "high": 1.0}
    w1, w2 = wilson_interval(k1, n1), wilson_interval(k2, n2)
    diff = w1.rate - w2.rate
    low = max(-1.0, diff - math.hypot(w1.rate - w1.low, w2.high - w2.rate))
    high = min(1.0, diff + math.hypot(w1.high - w1.rate, w2.rate - w2.low))
    return {"diff": round(diff, 4), "low": round(low, 4), "high": round(high, 4)}


def confidence_tier(n: int) -> str:
    """Classify sample size reliability for coaches."""
    if n >= 15:
        return "HIGH"
    if n >= 6:
        return "MEDIUM"
    if n >= 3:
        return "LOW"
    return "EXPLORATORY"


def median(values: Sequence[float]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    mid = len(s) // 2
    if len(s) % 2 == 1:
        return float(s[mid])
    return float((s[mid - 1] + s[mid]) / 2.0)


def percentile(values: Sequence[float], pct: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = (len(s) - 1) * max(0.0, min(1.0, pct / 100.0))
    lo = int(math.floor(idx))
    hi = int(math.ceil(idx))
    if lo == hi:
        return float(s[lo])
    return float(s[lo] + (s[hi] - s[lo]) * (idx - lo))


@dataclass
class SpatialPoint:
    x: float
    y: float
    vx: float = 0.0
    vy: float = 0.0
    t: float = 0.0
    series_id: str = ""
    round_num: int = 0
    weight: float = 1.0


@dataclass
class SpatialCluster:
    x: float
    y: float
    radius: float
    aim_vx: float
    aim_vy: float
    aim_coherence: float  # 0..1 resultant vector length of unit aim vectors
    count: int
    series_count: int
    median_t: float
    p25_t: float
    p75_t: float
    callout: str
    member_indices: tuple[int, ...]


def cluster_spatial_points(
    points: Sequence[SpatialPoint],
    radius_cm: float = 650.0,
    min_count: int = 2,
    max_clusters: int = 4,
    callout_fn=None,
) -> list[SpatialCluster]:
    """Deterministic greedy density-seeded clustering in world units (cm).

    Avoids K-means randomness and handles arbitrary numbers of cast spots cleanly.
    Each cluster returns its centroid, spatial spread, mean aim vector, aim coherence
    (mean resultant length R in [0,1]), timing quartiles, and distinct series count.
    """
    if not points:
        return []

    remaining = list(range(len(points)))
    clusters: list[SpatialCluster] = []

    while remaining and len(clusters) < max_clusters:
        # Pick point with highest neighbor density within radius_cm
        best_neighbors: list[int] = []
        for idx in remaining:
            pi = points[idx]
            neigh = [
                j
                for j in remaining
                if math.hypot(points[j].x - pi.x, points[j].y - pi.y) <= radius_cm
            ]
            if len(neigh) > len(best_neighbors):
                best_neighbors = neigh

        if len(best_neighbors) < min_count:
            break

        # Re-center once around centroid and gather points within radius_cm of centroid
        cx = sum(points[j].x for j in best_neighbors) / len(best_neighbors)
        cy = sum(points[j].y for j in best_neighbors) / len(best_neighbors)
        members = [
            j
            for j in remaining
            if math.hypot(points[j].x - cx, points[j].y - cy) <= radius_cm
        ]
        if len(members) < min_count:
            members = best_neighbors

        cx = sum(points[j].x for j in members) / len(members)
        cy = sum(points[j].y for j in members) / len(members)
        dists = [math.hypot(points[j].x - cx, points[j].y - cy) for j in members]
        spread = percentile(dists, 75) if dists else 0.0

        # Circular mean of 2D horizontal unit aim vectors
        svx = 0.0
        svy = 0.0
        aim_n = 0
        for j in members:
            norm = math.hypot(points[j].vx, points[j].vy)
            if norm > 1e-6:
                svx += points[j].vx / norm
                svy += points[j].vy / norm
                aim_n += 1
        if aim_n > 0:
            r_len = math.hypot(svx, svy)
            coherence = min(1.0, r_len / aim_n)
            aim_vx = svx / r_len if r_len > 1e-6 else 0.0
            aim_vy = svy / r_len if r_len > 1e-6 else 0.0
        else:
            coherence = 0.0
            aim_vx = 0.0
            aim_vy = 0.0

        times = [points[j].t for j in members]
        series_ids = {points[j].series_id for j in members if points[j].series_id}
        label = callout_fn(cx, cy) if callout_fn else f"({cx:.0f}, {cy:.0f})"

        clusters.append(
            SpatialCluster(
                x=round(cx, 1),
                y=round(cy, 1),
                radius=round(max(120.0, spread), 1),
                aim_vx=round(aim_vx, 4),
                aim_vy=round(aim_vy, 4),
                aim_coherence=round(coherence, 3),
                count=len(members),
                series_count=len(series_ids),
                median_t=round(median(times), 1),
                p25_t=round(percentile(times, 25), 1),
                p75_t=round(percentile(times, 75), 1),
                callout=label,
                member_indices=tuple(members),
            )
        )

        member_set = set(members)
        remaining = [j for j in remaining if j not in member_set]

    return clusters


@dataclass(frozen=True)
class HeldOutSeries:
    """One walk-forward test: a series predicted only from the series before it."""

    top1_hit: bool
    top2_hit: bool
    # Probability that a random top-2 pick from the same prior labels would have hit.
    chance_top2: float


def random_top2_chance(prior_labels: Iterable[str], actual: Iterable[str]) -> float:
    """Chance that two distinct labels drawn at random from `prior_labels` include one in `actual`."""
    prior = set(prior_labels)
    k = len(prior)
    m = len(prior.intersection(actual))
    q = min(2, k)
    return 1.0 - math.comb(k - m, q) / math.comb(k, q) if m else 0.0


def walk_forward_folds(
    series_events: Sequence[tuple[str, Sequence[str]]],
    min_prior_series: int = 2,
) -> list[HeldOutSeries]:
    """One fold per held-out series of chronologically ordered (series_id, callout_labels).

    Series i >= min_prior_series is tested against the two most frequent labels of series
    [0..i-1]. Hits and chance come from the same fold, so any pooled rate over folds weights
    both by the same held-out series.
    """
    prior_counts: dict[str, int] = {}
    folds: list[HeldOutSeries] = []

    for idx, (_sid, labels) in enumerate(series_events):
        unique_actual = set(labels)
        if idx >= min_prior_series and prior_counts and unique_actual:
            ranked = sorted(prior_counts.items(), key=lambda kv: (-kv[1], kv[0]))
            folds.append(
                HeldOutSeries(
                    top1_hit=ranked[0][0] in unique_actual,
                    top2_hit=any(label in unique_actual for label, _ in ranked[:2]),
                    chance_top2=random_top2_chance(prior_counts, unique_actual),
                )
            )
        for lbl in labels:
            prior_counts[lbl] = prior_counts.get(lbl, 0) + 1

    return folds


def walk_forward_repeatability(
    series_events: Sequence[tuple[str, Sequence[str]]],
    min_prior_series: int = 2,
) -> dict:
    """Temporal out-of-sample walk-forward validation.

    Given chronologically ordered (series_id, list_of_callout_labels_in_series),
    for each series i >= min_prior_series, predict the top-2 most frequent callouts
    from strictly prior series [0..i-1], and check whether the actual next series
    hits those predicted callouts.

    Returns exact hit rate, Wilson 95% CI, baseline comparison, and tested series count.
    """
    if len(series_events) <= min_prior_series:
        return {
            "evaluatedSeries": 0,
            "top1Hits": 0,
            "top2Hits": 0,
            "top1Rate": 0.0,
            "top2Rate": 0.0,
            "top2Wilson": wilson_interval(0, 0).to_dict(),
            "randomTop2Baseline": 0.0,
            "liftVsRandom": 0.0,
            "status": "INSUFFICIENT_HISTORY",
        }

    folds = walk_forward_folds(series_events, min_prior_series)
    evaluated = len(folds)
    top1_hits = sum(f.top1_hit for f in folds)
    top2_hits = sum(f.top2_hit for f in folds)

    w2 = wilson_interval(top2_hits, evaluated)
    random_top2_baseline = sum(f.chance_top2 for f in folds) / evaluated if evaluated else 0.0

    return {
        "evaluatedSeries": evaluated,
        "top1Hits": top1_hits,
        "top2Hits": top2_hits,
        "top1Rate": round(top1_hits / evaluated, 4) if evaluated else 0.0,
        "top2Rate": round(w2.rate, 4),
        "top2Wilson": w2.to_dict(),
        "randomTop2Baseline": round(random_top2_baseline, 4),
        "liftVsRandom": round(w2.rate - random_top2_baseline, 4) if evaluated else 0.0,
        "status": "VALIDATED" if evaluated >= 3 else "LOW_SAMPLE",
    }


# ---------------- Empirical-Bayes blend: team history shrunk toward the league map-side ----------------


@dataclass(frozen=True)
class SeriesLabels:
    """What one team recorded in one series of one map-side: each label with its count."""

    stamp: datetime
    cohort: tuple  # (team_id, map, side): the history being predicted
    group: tuple  # (map, side): the league it is shrunk toward
    series_id: str
    labels: Mapping[str, int]


class CohortHistory:
    """A team's earlier series on one map-side, kept as Bühlmann–Straub's sufficient statistics."""

    __slots__ = ("counts", "total", "series", "_squares", "_replicate")

    def __init__(self) -> None:
        self.counts: Counter = Counter()
        self.total = 0  # recorded labels over all series
        self.series = 0
        self._squares = 0  # sum over labels of counts[label] ** 2
        self._replicate = 0.0  # sum over series of (sum of squared counts) / series size

    def add(self, labels: Mapping[str, int]) -> None:
        size = sum(labels.values())
        if size <= 0:
            return
        for label, n in labels.items():
            before = self.counts[label]
            self._squares += (before + n) ** 2 - before**2
            self.counts[label] = before + n
        self.total += size
        self.series += 1
        self._replicate += sum(n * n for n in labels.values()) / size

    @property
    def mean_square(self) -> float:
        """total × squared length of the team's label shares."""
        return self._squares / self.total if self.total else 0.0

    @property
    def within_square(self) -> float:
        """Size-weighted squared distance of each series' shares from the team's own shares."""
        return max(0.0, self._replicate - self.mean_square)


def buhlmann_straub_k(histories: Sequence[CohortHistory], league: Mapping[str, int]) -> float:
    """Prior strength K = s² / a, in recorded labels, from the Bühlmann–Straub credibility model.

    Each series is one replicate of its team's habit, because labels within a series are not
    independent. s² is the series-to-series variance around a team's own shares and a the variance
    between teams' shares, both unbiased moment estimates summed over labels. `league` must be the
    pooled counts of the histories passed. A team with m earlier labels then gets weight m / (m + K).
    Returns inf when teams differ by no more than that noise (use the league alone) and 0 when no
    team varies between its series (use the team alone).
    """
    teams = [h for h in histories if h.total > 0]
    total = sum(h.total for h in teams)
    replicates = sum(h.series - 1 for h in teams)
    if len(teams) < 2 or replicates < 1:
        return math.inf
    within = math.fsum(h.within_square for h in teams) / replicates
    between = math.fsum(h.mean_square for h in teams) - sum(v * v for v in league.values()) / total
    spread = (between - (len(teams) - 1) * within) / (total - math.fsum(h.total**2 for h in teams) / total)
    return within / spread if spread > 0 else math.inf


# ---------------- Habit predictability (Self-Scout): one habit against everything else ----------------

#: A habit is readable from one round in three: of the team's own rounds, and of its next-series score.
READABLE_BAR = 1.0 / 3.0
READABLE_MIN_OPPORTUNITIES = 4
READABLE_MIN_SERIES = 2


def habit_predictability(
    rounds: int, opportunities: int, league_rounds: int, league_opportunities: int, prior_strength: Optional[float]
) -> tuple[float, float, float]:
    """(next-series score, team weight, league rate) for one habit.

    The same Empirical-Bayes blend as walk-forward, for one habit against everything else:
    `w × rounds/opportunities + (1 − w) × league rate`, `w = n / (n + K)`. `prior_strength` is None when
    teams cannot be told apart (K = ∞), and the league rate stands alone.
    Same arithmetic as web/src/lib/selfScout.ts:habitPredictability.
    """
    league = league_rounds / league_opportunities if league_opportunities > 0 else 0.0
    if opportunities <= 0:
        return league, 0.0, league
    weight = 0.0 if prior_strength is None else opportunities / (opportunities + prior_strength)
    return weight * (rounds / opportunities) + (1.0 - weight) * league, weight, league


def is_readable(rounds: int, opportunities: int, series_seen: int, score: float, bar: float = READABLE_BAR) -> bool:
    """Whether an opponent can act on a habit: enough rounds, repeated across series, and both the team's own
    share and its next-series score at `bar` (one in three) or better."""
    return (
        opportunities >= READABLE_MIN_OPPORTUNITIES
        and series_seen >= READABLE_MIN_SERIES
        and rounds >= bar * opportunities - 1e-9
        and score >= bar - 1e-9
    )


class HabitPool:
    """Running Bühlmann–Straub statistics for every "habit or not" split on one league map-side.

    Each team series is one replicate: `opportunities` rounds, `hits[habit]` of which showed the habit.
    `strength(habit)` equals `buhlmann_straub_k` over the two labels {habit, not}, kept as running sums
    so the held-out benchmark can ask for it before every series.
    """

    def __init__(self) -> None:
        self.total = 0
        self.hits: Counter = Counter()  # habit -> league rounds showing it
        self._team_total: Counter = Counter()
        self._team_series: Counter = Counter()
        self._team_hits: dict[str, Counter] = {}
        self._squared_totals = 0  # sum over teams of opportunities ** 2
        self._replicates = 0  # sum over teams of (series - 1)
        self._series_terms: dict = {}  # habit -> sum over series of hits ** 2 / opportunities
        self._team_terms: dict = {}  # habit -> sum over teams of hits ** 2 / opportunities

    def add(self, team: str, opportunities: int, hits: Mapping) -> None:
        if opportunities <= 0:
            return
        mine = self._team_hits.setdefault(team, Counter())
        before = self._team_total[team]
        for habit, n in mine.items():
            self._team_terms[habit] -= n * n / before
        self._squared_totals += (before + opportunities) ** 2 - before**2
        self._team_total[team] = before + opportunities
        self.total += opportunities
        if self._team_series[team]:
            self._replicates += 1
        self._team_series[team] += 1
        for habit, n in hits.items():
            mine[habit] += n
            self.hits[habit] += n
            self._series_terms[habit] = self._series_terms.get(habit, 0.0) + n * n / opportunities
        for habit, n in mine.items():
            self._team_terms[habit] = self._team_terms.get(habit, 0.0) + n * n / self._team_total[team]

    def strength(self, habit) -> Optional[float]:
        """K in opportunities, or None when teams differ by no more than series-to-series noise."""
        teams = len(self._team_total)
        if teams < 2 or self._replicates < 1:
            return None
        team_terms = self._team_terms.get(habit, 0.0)
        within = max(0.0, 2 * (self._series_terms.get(habit, 0.0) - team_terms)) / self._replicates
        between = 2 * (team_terms - self.hits[habit] ** 2 / self.total)
        spread = (between - (teams - 1) * within) / (self.total - self._squared_totals / self.total)
        # Running sums leave rounding dust where the two-label model is exactly zero.
        return within / spread if spread > 1e-12 else None


def mean_resultant_length(vectors: Iterable[tuple[float, float]]) -> tuple[Optional[float], int]:
    """Aim coherence R in [0, 1] of 2D directions, and how many directions it rests on."""
    sx = sy = 0.0
    n = 0
    for vx, vy in vectors:
        norm = math.hypot(vx, vy)
        if norm > 1e-6:
            sx += vx / norm
            sy += vy / norm
            n += 1
    return (round(min(1.0, math.hypot(sx, sy) / n), 3), n) if n else (None, 0)


def top_picks(scores: Mapping[str, float], team_counts: Optional[Mapping[str, int]] = None) -> tuple[str, ...]:
    """The two highest-scoring labels. Ties go to the label the team used more, then alphabetical."""
    used = team_counts or {}
    return tuple(heapq.nsmallest(2, scores, key=lambda label: (-scores[label], -used.get(label, 0), label)))


@dataclass(frozen=True)
class BlendFold:
    """One held-out series, with every predictor scored against the same recorded labels."""

    cohort: tuple
    series_id: str
    actual: frozenset
    chance_top2: float
    team_picks: tuple[str, ...]
    meta_picks: tuple[str, ...]
    blend_picks: tuple[str, ...]
    team_weight: float
    prior_strength: float

    def hit(self, method: str, top: int = 2) -> bool:
        """`method` is "team", "meta" or "blend"."""
        return any(label in self.actual for label in getattr(self, f"{method}_picks")[:top])


def walk_forward_blend(
    series: Iterable[SeriesLabels],
    min_prior_series: int = 2,
    score: Optional[Callable[[tuple], bool]] = None,
    fixed_strength: Optional[float] = None,
) -> list[BlendFold]:
    """Score team history, league map meta and their Empirical-Bayes blend on the same held-out series.

    Series are replayed in scheduled order. Those sharing a start time are all predicted before any of
    them is learned, so every pick, and the K behind it, uses strictly earlier series only. A series
    is held out once its team has `min_prior_series` earlier ones on that map-side; `score` can limit
    the scored cohorts while the rest still form the league. `fixed_strength` replaces the estimated K
    with a constant, for the benchmark's sensitivity check only.
    """
    histories: dict[tuple, CohortHistory] = {}
    members: dict[tuple, list[CohortHistory]] = {}
    league: dict[tuple, Counter] = {}
    folds: list[BlendFold] = []
    ordered = sorted(series, key=lambda s: (s.stamp, s.cohort, s.series_id))
    for _, batch_entries in groupby(ordered, key=lambda s: s.stamp):
        batch = list(batch_entries)
        strengths: dict[tuple, float] = {}
        for s in batch:
            team = histories.get(s.cohort)
            actual = frozenset(label for label, n in s.labels.items() if n > 0)
            if team is None or team.series < min_prior_series or not actual or (score and not score(s.cohort)):
                continue
            meta = league[s.group]
            if s.group not in strengths:
                strengths[s.group] = (
                    fixed_strength if fixed_strength is not None else buhlmann_straub_k(members[s.group], meta)
                )
            k = strengths[s.group]
            weight = 0.0 if math.isinf(k) else team.total / (team.total + k)
            mass = sum(meta.values())
            blend = {
                label: weight * team.counts[label] / team.total + (1.0 - weight) * n / mass
                for label, n in meta.items()
            }
            folds.append(
                BlendFold(
                    cohort=s.cohort,
                    series_id=s.series_id,
                    actual=actual,
                    chance_top2=random_top2_chance(team.counts, actual),
                    team_picks=top_picks(team.counts),
                    meta_picks=top_picks(meta),
                    blend_picks=top_picks(blend, team.counts),
                    team_weight=weight,
                    prior_strength=k,
                )
            )
        for s in batch:
            if s.cohort not in histories:
                histories[s.cohort] = CohortHistory()
                members.setdefault(s.group, []).append(histories[s.cohort])
            histories[s.cohort].add(s.labels)
            league.setdefault(s.group, Counter()).update(s.labels)
    return folds


def summarize_blend(folds: Sequence[BlendFold]) -> dict:
    """Chance, team history, map meta and blend over one set of folds, so all share one denominator."""
    n = len(folds)

    def method(name: str) -> dict:
        top2 = wilson_interval(sum(f.hit(name) for f in folds), n)
        return {
            "top1Hits": sum(f.hit(name, 1) for f in folds),
            "top2Hits": top2.k,
            "top2Rate": round(top2.rate, 4),
            "top2Wilson": top2.to_dict(),
        }

    def paired(other: str) -> dict:
        return {
            "blendOnly": sum(f.hit("blend") and not f.hit(other) for f in folds),
            "otherOnly": sum(f.hit(other) and not f.hit("blend") for f in folds),
        }

    finite = [f.prior_strength for f in folds if not math.isinf(f.prior_strength)]
    return {
        "evaluatedSeries": n,
        "chance": sum(f.chance_top2 for f in folds) / n if n else 0.0,
        "team": method("team"),
        "meta": method("meta"),
        "blend": method("blend"),
        "medianTeamWeight": round(median([f.team_weight for f in folds]), 4),
        "medianPriorStrength": round(median(finite), 1) if finite else None,
        "pairedVsTeam": paired("team"),
        "pairedVsMapMeta": paired("meta"),
    }
