"""FastAPI server for CounterCall — serves both local GRID cache and synthetic demo mode."""

from __future__ import annotations

import os
import pathlib
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from engine.analytics import (
    build_team_map_report,
    compare_matchup,
    compute_league_benchmark,
    get_overview,
    list_team_maps,
    list_teams,
)
from engine.ingest import default_cache_path
from engine.synthetic import build_synthetic_db

app = FastAPI(
    title="CounterCall API",
    description="VALORANT Operator Profiler, Utility-to-Op Sync, and 10-Second Counter-Strat Engine for Cloud9 Coaches",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


def resolve_db_path() -> str:
    mode = os.environ.get("COUNTERCALL_MODE", "auto").lower()
    real_path = default_cache_path()
    syn_path = pathlib.Path(__file__).resolve().parent.parent / ".cache" / "synthetic_demo.sqlite"

    if mode == "synthetic":
        if not syn_path.exists():
            build_synthetic_db(syn_path)
        return str(syn_path)

    if real_path.exists():
        return str(real_path)

    if not syn_path.exists():
        build_synthetic_db(syn_path)
    return str(syn_path)


@app.get("/api/overview")
def api_overview():
    return get_overview(resolve_db_path())


@app.get("/api/teams")
def api_teams(circuit: Optional[str] = Query(default=None), search: Optional[str] = Query(default=None)):
    return {"teams": list_teams(resolve_db_path(), circuit=circuit, search=search)}


@app.get("/api/teams/{team_id}/maps")
def api_team_maps(team_id: str):
    return {"teamId": team_id, "maps": list_team_maps(resolve_db_path(), team_id)}


@app.get("/api/report")
def api_report(
    team_id: str = Query(...),
    map: str = Query(...),
    side: str = Query(default="defender"),
    phase_max_t: float = Query(default=35.0, ge=5.0, le=120.0),
):
    try:
        return build_team_map_report(resolve_db_path(), team_id=team_id, map_key=map, side=side, phase_max_t=phase_max_t)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/matchup")
def api_matchup(
    our_team_id: str = Query(...),
    opponent_team_id: str = Query(...),
    map: str = Query(...),
    our_side: str = Query(default="attacker"),
):
    try:
        return compare_matchup(
            resolve_db_path(),
            our_team_id=our_team_id,
            opponent_team_id=opponent_team_id,
            map_key=map,
            our_side=our_side,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/benchmark")
def api_benchmark():
    return compute_league_benchmark(resolve_db_path())


# Serve built static frontend if present
_DIST_DIR = pathlib.Path(__file__).resolve().parent.parent / "web" / "dist"
if _DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(_DIST_DIR), html=True), name="static")
