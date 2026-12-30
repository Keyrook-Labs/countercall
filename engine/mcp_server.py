"""Zero-dependency JSON-RPC 2.0 stdio MCP Server for CounterCall.

Exposes live VALORANT & Game Changers scouting, map-pool veto metrics, and
bit-exact Python↔TypeScript counter-utility stress-testing directly to
JetBrains Junie, JetBrains AI Assistant, and any MCP-compatible client.

Run via `.junie/mcp/mcp.json` or:
    .venv/bin/python -m engine.mcp_server
"""

from __future__ import annotations

import json
import sys
from typing import Any

from engine.analytics import (
    build_map_pool,
    build_team_map_report,
    evaluate_execute_plan,
    get_overview,
    list_teams,
)
from engine.api import resolve_db_path

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "countercall-mcp", "version": "1.16.0"}
COUNTER_COST_CREDITS = {"smoke": 200, "flash": 250}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "countercall_overview",
        "description": "Return CounterCall dataset overview (real GRID SQLite cache or synthetic league), indexed teams, sniper rounds, and map list.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "countercall_scout_team",
        "description": "Scout a VALORANT or Game Changers team on a map and side: Operator anchors, Wilson 95% CIs, Empirical-Bayes walk-forward metrics, and top counter cards.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "team_id": {"type": "string", "description": "Team ID (omit to inspect the first indexed team)."},
                "map": {"type": "string", "description": "Map name, e.g. lotus, haven, ascent."},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_map_pool",
        "description": "Return a team's map pool with DEF/ATK Operator rates (Wilson 95% CI), round win rates, and optional head-to-head matchup stats.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "team_id": {"type": "string"},
                "vs_team_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_stress_test",
        "description": "Evaluate an execute route (UV waypoints) against an opponent's Operator perches and aim wedges, with optional Smoke/Flash counter-utilities (0.000 parity with web Execute Lab).",
        "inputSchema": {
            "type": "object",
            "required": ["waypoints_uv"],
            "properties": {
                "team_id": {"type": "string"},
                "map": {"type": "string", "default": "lotus"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
                "waypoints_uv": {
                    "type": "array",
                    "minItems": 2,
                    "items": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2},
                },
                "execute_pace_sec": {"type": "number", "default": 18.0},
                "counter_utilities": {"type": "array", "items": {"type": "object"}, "default": []},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_optimize_plan",
        "description": "Deterministically optimize 1- or 2-piece Smoke (200 cr) / Flash (250 cr) counter-utility placements under a credit budget (default 450 cr) for maximum safety/100cr ROI.",
        "inputSchema": {
            "type": "object",
            "required": ["waypoints_uv"],
            "properties": {
                "team_id": {"type": "string"},
                "map": {"type": "string", "default": "lotus"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
                "waypoints_uv": {
                    "type": "array",
                    "minItems": 2,
                    "items": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2},
                },
                "execute_pace_sec": {"type": "number", "default": 18.0},
                "budget_credits": {"type": "integer", "minimum": 200, "maximum": 1000, "default": 450},
            },
            "additionalProperties": False,
        },
    },
]


def _default_team_id(db_path: str, team_id: str | None) -> str:
    if team_id:
        return team_id
    teams = list_teams(db_path)
    if not teams:
        raise ValueError("No teams indexed in database.")
    return teams[0]["teamId"]


def execute_tool(name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    args = arguments or {}
    db_path = resolve_db_path()

    if name == "countercall_overview":
        ov = get_overview(db_path)
        teams = list_teams(db_path)
        return {"overview": ov, "sampleTeams": [{"teamId": t["teamId"], "name": t["name"], "circuit": t["circuit"]} for t in teams[:8]]}

    if name == "countercall_scout_team":
        tid = _default_team_id(db_path, args.get("team_id"))
        map_key = str(args.get("map") or "lotus").lower()
        side = str(args.get("side") or "defender").lower()
        rep = build_team_map_report(db_path, team_id=tid, map_key=map_key, side=side)
        map_meta = rep.get("map")
        map_key_out = map_meta.get("key") if isinstance(map_meta, dict) else map_meta
        return {
            "team": rep.get("team"),
            "map": map_key_out,
            "mapName": map_meta.get("name") if isinstance(map_meta, dict) else map_key_out,
            "side": rep.get("side"),
            "summary": rep.get("summary"),
            "operatorSpots": rep.get("operatorSpots", [])[:5],
            "counterCards": rep.get("counterCards", [])[:3],
            "operatorSpotRepeatability": rep.get("operatorSpotRepeatability"),
        }

    if name == "countercall_map_pool":
        tid = _default_team_id(db_path, args.get("team_id"))
        return build_map_pool(db_path, tid, args.get("vs_team_id"))

    if name == "countercall_stress_test":
        tid = _default_team_id(db_path, args.get("team_id"))
        map_key = str(args.get("map") or "lotus").lower()
        side = str(args.get("side") or "defender").lower()
        rep = build_team_map_report(db_path, team_id=tid, map_key=map_key, side=side)
        wps = [(float(p[0]), float(p[1])) for p in args["waypoints_uv"]]
        pace = float(args.get("execute_pace_sec", 18.0))
        counters = args.get("counter_utilities") or []
        return evaluate_execute_plan(rep, wps, execute_pace_sec=pace, counter_utilities=counters)

    if name == "countercall_optimize_plan":
        tid = _default_team_id(db_path, args.get("team_id"))
        map_key = str(args.get("map") or "lotus").lower()
        side = str(args.get("side") or "defender").lower()
        rep = build_team_map_report(db_path, team_id=tid, map_key=map_key, side=side)
        wps = [(float(p[0]), float(p[1])) for p in args["waypoints_uv"]]
        pace = float(args.get("execute_pace_sec", 18.0))
        budget = int(args.get("budget_credits", 450))
        return _optimize_counter_plan(rep, wps, pace, budget)

    raise KeyError(f"Unknown MCP tool: {name}")


def _optimize_counter_plan(
    rep: dict[str, Any],
    wps: list[tuple[float, float]],
    pace: float,
    budget: int,
) -> dict[str, Any]:
    baseline = evaluate_execute_plan(rep, wps, execute_pace_sec=pace, counter_utilities=[])
    if baseline.get("verdict") == "INSUFFICIENT_DATA":
        return {"budgetCredits": budget, "baseline": baseline, "optimal": None}
    base_safety = float(baseline.get("safetyScore") or 0)
    spots = rep.get("operatorSpots", [])
    mid_u = sum(p[0] for p in wps) / len(wps)
    mid_v = sum(p[1] for p in wps) / len(wps)

    singles: list[dict[str, Any]] = []
    for idx, op in enumerate(spots):
        cu = max(0.02, min(0.98, (float(op["u"]) + mid_u) / 2.0))
        cv = max(0.02, min(0.98, (float(op["v"]) + mid_v) / 2.0))
        for kind in ("smoke", "flash"):
            cost = COUNTER_COST_CREDITS[kind]
            if cost > budget:
                continue
            start_candidates = [max(0.0, min(95.0, pace * f)) for f in (0.15, 0.35, 0.55, 0.75)]
            best_for_spot = None
            for start_sec in start_candidates:
                placement = {"kind": kind, "perchIndex": idx, "u": round(cu, 4), "v": round(cv, 4), "startSec": round(start_sec, 1)}
                scored = evaluate_execute_plan(rep, wps, execute_pace_sec=pace, counter_utilities=[placement])
                mit_safety = float(scored.get("safetyScore") or 0)
                if best_for_spot is None or mit_safety > best_for_spot["mitigatedSafety"]:
                    best_for_spot = {"placement": placement, "cost": cost, "mitigatedSafety": mit_safety, "result": scored}
            if best_for_spot and best_for_spot["mitigatedSafety"] > base_safety:
                singles.append(best_for_spot)

    plans: list[dict[str, Any]] = []
    for s in singles:
        gain = round(s["mitigatedSafety"] - base_safety, 1)
        plans.append({
            "counters": [s["placement"]],
            "totalCostCredits": s["cost"],
            "baselineSafety": base_safety,
            "mitigatedSafety": s["mitigatedSafety"],
            "safetyGain": gain,
            "safetyPer100Cr": round((gain / s["cost"]) * 100.0, 2),
        })
    for i in range(len(singles)):
        for j in range(i + 1, len(singles)):
            a, b = singles[i], singles[j]
            if a["placement"]["perchIndex"] == b["placement"]["perchIndex"] and a["placement"]["kind"] == b["placement"]["kind"]:
                continue
            total_cost = a["cost"] + b["cost"]
            if total_cost > budget:
                continue
            pair = [a["placement"], b["placement"]]
            scored = evaluate_execute_plan(rep, wps, execute_pace_sec=pace, counter_utilities=pair)
            mit_safety = float(scored.get("safetyScore") or 0)
            if mit_safety > max(a["mitigatedSafety"], b["mitigatedSafety"]):
                gain = round(mit_safety - base_safety, 1)
                plans.append({
                    "counters": pair,
                    "totalCostCredits": total_cost,
                    "baselineSafety": base_safety,
                    "mitigatedSafety": mit_safety,
                    "safetyGain": gain,
                    "safetyPer100Cr": round((gain / total_cost) * 100.0, 2),
                })

    plans.sort(key=lambda p: (-p["mitigatedSafety"], p["totalCostCredits"], -p["safetyPer100Cr"], len(p["counters"])))
    return {
        "budgetCredits": budget,
        "baselineSafety": base_safety,
        "optimal": plans[0] if plans else None,
        "candidatesEvaluated": len(plans),
    }


def handle_request(msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    if method == "notifications/initialized":
        return None
    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        tool_name = params.get("name", "")
        tool_args = params.get("arguments") or {}
        try:
            payload = execute_tool(tool_name, tool_args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(payload, indent=2)}],
                    "isError": False,
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                },
            }
    if req_id is None:
        return None
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def _read_message() -> tuple[dict[str, Any] | None, str]:
    line = sys.stdin.buffer.readline()
    if not line:
        return None, "jsonl"
    text = line.decode("utf-8", errors="replace").strip()
    if not text:
        return {}, "jsonl"
    if text.lower().startswith("content-length:"):
        length = int(text.split(":", 1)[1].strip())
        while True:
            hdr = sys.stdin.buffer.readline()
            if not hdr or hdr in (b"\r\n", b"\n"):
                break
        body = sys.stdin.buffer.read(length)
        return json.loads(body.decode("utf-8")), "lsp"
    return json.loads(text), "jsonl"


def _write_message(resp: dict[str, Any], framing: str) -> None:
    encoded = json.dumps(resp).encode("utf-8")
    if framing == "lsp":
        sys.stdout.buffer.write(f"Content-Length: {len(encoded)}\r\n\r\n".encode("ascii") + encoded)
    else:
        sys.stdout.buffer.write(encoded + b"\n")
    sys.stdout.buffer.flush()


def main() -> None:
    while True:
        msg, framing = _read_message()
        if msg is None:
            break
        if not msg:
            continue
        resp = handle_request(msg)
        if resp is not None:
            _write_message(resp, framing)


if __name__ == "__main__":
    main()
