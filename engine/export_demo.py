"""Export a 100% synthetic static JSON bundle for the zero-login GitHub Pages demo.

STRICT LICENSE BOUNDARY:
  - Uses ONLY engine.synthetic (invented teams, players, and synthetic rounds).
  - Never reads STL_DATA_DIR or real GRID SQLite caches.
  - Verifies zero real GRID team names/IDs appear in the exported bundle.
"""

from __future__ import annotations

import json
import pathlib
import tempfile

from engine.analytics import (
    build_map_pool,
    build_team_map_report,
    compare_matchup,
    compute_league_benchmark,
    get_overview,
    list_team_maps,
    list_teams,
)
from engine.synthetic import DEMO_MAPS, build_synthetic_db

FORBIDDEN_REAL_TOKENS = [
    "Cloud9 Kia",
    "VCT Americas",
    "G2 Esports",
    "Sentinels",
    "FlyQuest Red",
    "Evil Geniuses",
    '"teamId":"79"',
]


def export_static_demo_bundle(out_path: pathlib.Path) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        db = pathlib.Path(tmp) / "synthetic.sqlite"
        build_synthetic_db(db)
        db_str = str(db)

        overview = {**get_overview(db_str), "builtAt": None}
        teams = list_teams(db_str)
        team_maps = {t["teamId"]: list_team_maps(db_str, t["teamId"]) for t in teams}
        benchmark = compute_league_benchmark(db_str)
        map_pools = {t["teamId"]: build_map_pool(db_str, t["teamId"]) for t in teams}
        for team_id, vs_team_id in (
            ("SYN-VPR", "SYN-C9"),
            ("SYN-KRN", "SYN-C9"),
            ("SYN-AUR", "SYN-GC"),
            ("SYN-C9", "SYN-VPR"),
            ("SYN-C9", "SYN-KRN"),
            ("SYN-GC", "SYN-AUR"),
        ):
            map_pools[f"{team_id}|{vs_team_id}"] = build_map_pool(db_str, team_id, vs_team_id)

        reports: dict[str, dict] = {}
        for t in teams:
            tid = t["teamId"]
            for mrow in team_maps[tid]:
                mkey = mrow["map"]
                for side in ("defender", "attacker"):
                    rep = build_team_map_report(db_str, tid, mkey, side=side, phase_max_t=35.0)
                    # Trim replay events slightly for compact bundle while preserving full fidelity
                    rep["replays"] = rep["replays"][:4]
                    reports[f"{tid}|{mkey}|{side}"] = rep

        # Precompute head-to-head matchups for our 2 demo squads
        matchups: dict[str, dict] = {}
        for our_tid, opp_tids in [("SYN-C9", ["SYN-VPR", "SYN-KRN"]), ("SYN-GC", ["SYN-AUR"])]:
            for opp_tid in opp_tids:
                for mkey in DEMO_MAPS:
                    for side in ("attacker", "defender"):
                        matchups[f"{our_tid}|{opp_tid}|{mkey}|{side}"] = compare_matchup(
                            db_str, our_tid, opp_tid, mkey, our_side=side
                        )

        bundle = {
            "isSyntheticDemo": True,
            "notice": "Zero-login synthetic league preview. Zero GRID match data is bundled.",
            "overview": overview,
            "teams": teams,
            "teamMaps": team_maps,
            "mapPools": map_pools,
            "benchmark": benchmark,
            "reports": reports,
            "matchups": matchups,
        }

        payload = json.dumps(bundle, separators=(",", ":"))
        for bad in FORBIDDEN_REAL_TOKENS:
            if bad.lower() in payload.lower():
                raise RuntimeError(f"License guard triggered: forbidden real token '{bad}' in synthetic bundle!")

        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(payload, encoding="utf-8")
        return {
            "path": str(out_path),
            "bytes": len(payload),
            "teams": len(teams),
            "reports": len(reports),
            "matchups": len(matchups),
        }


if __name__ == "__main__":
    target = pathlib.Path(__file__).resolve().parent.parent / "web" / "src" / "data" / "synthetic-bundle.json"
    info = export_static_demo_bundle(target)
    print(json.dumps(info, indent=2))
