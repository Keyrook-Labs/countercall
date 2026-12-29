"""FastAPI server for CounterCall — serves both local GRID cache and synthetic demo mode."""

from __future__ import annotations

import math
import os
import pathlib
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from engine.analytics import (
    build_map_pool,
    build_team_map_report,
    compare_matchup,
    compute_league_benchmark,
    evaluate_execute_plan,
    get_overview,
    list_team_maps,
    list_teams,
)
from engine.ingest import default_cache_path
from engine.synthetic import build_synthetic_db

app = FastAPI(
    title="CounterCall API",
    description="VALORANT Operator Profiler, Utility-to-Op Sync, Tactical Timeout Mode & Execute Stress-Test Engine for Cloud9 Coaches",
    version="1.7.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8090",
        "http://localhost:8090",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_api_caching(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def resolve_db_path() -> str:
    mode = os.environ.get("COUNTERCALL_MODE", "auto").lower()
    real_path = default_cache_path()
    syn_path = pathlib.Path(__file__).resolve().parent.parent / ".cache" / "synthetic_demo_v15.sqlite"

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


@app.get("/api/map-pool")
def api_map_pool(team_id: str = Query(...), vs_team_id: Optional[str] = Query(default=None)):
    try:
        return build_map_pool(resolve_db_path(), team_id, vs_team_id)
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


class CounterUtilityPlacement(BaseModel):
    kind: Literal["smoke", "flash"]
    perchIndex: int = Field(ge=0, strict=True)
    u: float = Field(ge=0, le=1)
    v: float = Field(ge=0, le=1)
    startSec: float = Field(ge=0, le=95)


class StressTestRequest(BaseModel):
    team_id: str
    map: str
    side: str = "defender"
    execute_pace_sec: float = Field(default=18.0, ge=3.0, le=95.0)
    waypoints_uv: list[tuple[float, float]] = Field(..., min_length=2, max_length=8)
    counter_utilities: list[CounterUtilityPlacement] = Field(default_factory=list, max_length=2)


@app.get("/api/benchmark")
def api_benchmark():
    return compute_league_benchmark(resolve_db_path())


@app.get("/api/timeout")
def api_timeout(
    team_id: str = Query(...),
    map: str = Query(...),
    side: str = Query(default="defender"),
    situation: str = Query(default="full_buy"),
):
    try:
        rep = build_team_map_report(resolve_db_path(), team_id=team_id, map_key=map, side=side)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    buckets = rep.get("timeoutBuckets", {})
    bucket = buckets.get(situation) or buckets.get("all")
    return {
        "team": rep["team"],
        "map": rep["map"]["key"],
        "side": rep["side"],
        "situation": situation,
        "bucket": bucket,
        "baseline": buckets.get("all"),
        "counterCards": rep["counterCards"],
    }


@app.post("/api/stress-test")
def api_stress_test(req: StressTestRequest):
    if any(not math.isfinite(value) or not 0.0 <= value <= 1.0
           for point in req.waypoints_uv for value in point):
        raise HTTPException(status_code=400, detail="Waypoints must be finite UV coordinates within [0, 1].")
    try:
        rep = build_team_map_report(resolve_db_path(), team_id=req.team_id, map_key=req.map, side=req.side)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    try:
        return evaluate_execute_plan(
            rep, req.waypoints_uv, execute_pace_sec=req.execute_pace_sec,
            counter_utilities=[counter.model_dump() for counter in req.counter_utilities],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# Serve built static frontend if present
_DIST_DIR = pathlib.Path(__file__).resolve().parent.parent / "web" / "dist"
if _DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(_DIST_DIR), html=True), name="static")
