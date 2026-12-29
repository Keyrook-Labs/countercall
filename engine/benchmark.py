"""CLI script to compute and print reproducible CounterCall corpus benchmark & Cloud9 highlights."""

from __future__ import annotations

import json
import pathlib
import sys
import time

from engine.analytics import (
    CLOUD9_GC_ID,
    CLOUD9_VCT_ID,
    benchmark_series,
    build_team_map_report,
    compare_matchup,
    compute_league_benchmark,
    compute_sync_anchor_mix,
    get_overview,
    list_team_maps,
    list_teams,
)
from engine.ingest import default_cache_path
from engine.stats import walk_forward_blend

#: Fixed prior strengths compared against the estimated K. They never choose it.
SENSITIVITY_K = (2, 8, 32, 128, 512)


def prior_strength_sensitivity(db_path: str) -> dict:
    """Blend top-2 hit rate with K pinned to each constant, on the same held-out series."""
    out = {}
    for habit, records in benchmark_series(db_path).items():
        out[habit] = {}
        for k in SENSITIVITY_K:
            folds = walk_forward_blend(records, fixed_strength=k)
            hits = sum(f.hit("blend") for f in folds)
            out[habit][f"K={k}"] = {"hits": hits, "series": len(folds), "rate": round(hits / len(folds), 4) if folds else 0.0}
    return out


def run_benchmark(db_path: str) -> dict:
    t0 = time.time()
    ov = get_overview(db_path)
    bm = compute_league_benchmark(db_path)

    # Measure query latency on Cloud9 Haven Defender (real coach interaction speed)
    q_times = []
    c9_haven = None
    c9_maps = list_team_maps(db_path, CLOUD9_VCT_ID)
    target_map = c9_maps[0]["map"] if c9_maps else "haven"
    for m in c9_maps:
        if m["map"] == "haven":
            target_map = "haven"
            break
    for _ in range(5):
        qt0 = time.perf_counter()
        c9_haven = build_team_map_report(db_path, CLOUD9_VCT_ID, target_map, side="defender")
        q_times.append((time.perf_counter() - qt0) * 1000.0)

    c9_gc_maps = list_team_maps(db_path, CLOUD9_GC_ID)
    gc_best = max(c9_gc_maps, key=lambda x: x["defOpRounds"] + x["games"])["map"] if c9_gc_maps else None
    c9_gc_rep = build_team_map_report(db_path, CLOUD9_GC_ID, gc_best, side="defender") if gc_best else None

    return {
        "overview": ov,
        "walkForwardBenchmark": bm,
        "blendPriorStrengthSensitivity": prior_strength_sensitivity(db_path),
        "opSyncAnchorMix": compute_sync_anchor_mix(db_path),
        "reportLatencyMs": {
            "median": round(sorted(q_times)[len(q_times) // 2], 1),
            "runs": [round(x, 1) for x in q_times],
        },
        "cloud9VctMaps": c9_maps[:6],
        "cloud9GcMaps": c9_gc_maps[:6],
        "cloud9VctSample": {
            "map": target_map,
            "sample": c9_haven["sample"],
            "opProfile": {k: v for k, v in c9_haven["operatorProfile"].items() if k != "holders"},
            "topHolders": c9_haven["operatorProfile"]["holders"][:3],
            "counterCards": c9_haven["counterCards"],
            "pairedSyncs": c9_haven["pairedUtilitySyncs"][:4],
        }
        if c9_haven
        else None,
        "cloud9GcSample": {
            "map": gc_best,
            "sample": c9_gc_rep["sample"],
            "opProfile": {k: v for k, v in c9_gc_rep["operatorProfile"].items() if k != "holders"},
            "topHolders": c9_gc_rep["operatorProfile"]["holders"][:3],
            "counterCards": c9_gc_rep["counterCards"],
        }
        if c9_gc_rep
        else None,
        "elapsedSec": round(time.time() - t0, 2),
    }


if __name__ == "__main__":
    db = sys.argv[1] if len(sys.argv) > 1 else str(default_cache_path())
    print(json.dumps(run_benchmark(db), indent=2))
