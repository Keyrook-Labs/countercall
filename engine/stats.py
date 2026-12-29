"""Statistical primitives for CounterCall: Wilson intervals, clustering, and walk-forward validation."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence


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
            k = len(prior_counts)
            m = len(unique_actual & prior_counts.keys())
            q = min(2, k)
            folds.append(
                HeldOutSeries(
                    top1_hit=ranked[0][0] in unique_actual,
                    top2_hit=any(label in unique_actual for label, _ in ranked[:2]),
                    chance_top2=1.0 - math.comb(k - m, q) / math.comb(k, q) if m else 0.0,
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
