"""Zero-dependency JSON-RPC 2.0 stdio MCP Server for CounterCall.

Exposes live VALORANT & Game Changers scouting, map-pool veto metrics, and
bit-exact Python↔TypeScript counter-utility stress-testing directly to
JetBrains Junie, JetBrains AI Assistant, and any MCP-compatible client.

Run via `.junie/mcp/mcp.json` or:
    .venv/bin/python -m engine.mcp_server
    .venv/bin/python engine/mcp_server.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

if not __package__:
    # Direct script execution puts engine/, not its parent, on the import path.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from engine.analytics import (
    COUNTER_COST_CREDITS,  # noqa: F401  re-exported: formerly defined here
    DEFAULT_COUNTER_BUDGET,
    build_map_pool,
    build_team_map_report,
    evaluate_execute_plan,
    get_overview,
    list_teams,
    optimize_counter_plan,
)
from engine.database import resolve_db_path
from engine.maps import load_maps
from engine.selfscout import READABLE_FLAG, matchup_delta, self_scout_audit
from engine.stats import READABLE_BAR, READABLE_MIN_OPPORTUNITIES, READABLE_MIN_SERIES
from engine.timeout import build_timeout_pack

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "countercall-mcp", "version": "1.18.0"}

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
    {
        "name": "countercall_self_scout",
        "description": (
            "Audit our side for readable Operator perches and opening setups with Wilson 95% CIs, "
            "Empirical-Bayes scores and the opposite-side Newcombe Op-rate delta."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "own_team_id": {"type": "string", "description": "Defaults to an indexed own squad when available."},
                "opponent_team_id": {"type": "string", "description": "Defaults to the first other team."},
                "map": {"type": "string", "default": "lotus"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "attacker"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_timeout_pack",
        "description": (
            "Prepare a 60s full-buy timeout against the scouted side with Op risk by round state, "
            "optimized counter-utility, safety/100cr and a Discord brief under 2,000 characters."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "team_id": {"type": "string"},
                "map": {"type": "string", "default": "haven"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
                "budget": {"type": "integer", "default": DEFAULT_COUNTER_BUDGET, "minimum": 0, "maximum": 1000},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_defensive_playbook",
        "description": (
            "Compile a team's rehearsed map defensive playbook: Operator perches with Wilson 95% CIs, "
            "Op-sync support utility timing windows, adaptation split-half trend, walk-forward validation, "
            "top counter cards, and ready-to-call counter-utility pack."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "team_id": {"type": "string"},
                "map": {"type": "string", "default": "lotus"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
                "budget": {"type": "integer", "default": DEFAULT_COUNTER_BUDGET, "minimum": 0, "maximum": 1000},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_compare_teams",
        "description": (
            "Head-to-head comparison of two indexed teams on a map and across their map pools: "
            "Operator rate delta (Newcombe 95% CI), Op-round win rate, loadout economy, perch overlap, and veto edge."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "team_a_id": {"type": "string", "description": "First team ID (defaults to first indexed team)."},
                "team_b_id": {"type": "string", "description": "Second team ID (defaults to first distinct team)."},
                "map": {"type": "string", "default": "lotus"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "countercall_verify_parity",
        "description": (
            "Run deterministic solver and statistical integrity verification on the active dataset: "
            "Wilson CI bounds, 2x repeat execute-plan & optimizer determinism, and golden parity check."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "team_id": {"type": "string"},
                "map": {"type": "string", "default": "lotus"},
                "side": {"type": "string", "enum": ["defender", "attacker"], "default": "defender"},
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


def _self_scout(db_path: str, args: dict) -> dict:
    own, opp = args.get("own_team_id"), args.get("opponent_team_id")
    if not own or not opp:
        teams = list_teams(db_path)
        if not own:
            candidates = [t for t in teams if t["teamId"] != opp]
            squad = next((t for t in candidates if t["isOwnSquad"]), None)
            own = squad["teamId"] if squad else next((t["teamId"] for t in candidates), None)
        if not opp:
            opp = next((t["teamId"] for t in teams if t["teamId"] != own), None)
    if not own or not opp or own == opp:
        raise ValueError("Self-Scout requires two distinct indexed teams.")

    side, map_key = args["side"], args["map"]
    ours = build_team_map_report(db_path, own, map_key, side)
    theirs = build_team_map_report(db_path, opp, map_key, "defender" if side == "attacker" else "attacker")
    audit = self_scout_audit(ours)
    delta = matchup_delta(ours, theirs)
    # Keep the ranked evidence and adjustments without shipping replay identifiers.
    habits = [{k: v for k, v in h.items() if k not in ("evidenceRounds", "roundNums")}
              for h in audit["habits"]]
    return {
        **audit,
        "habits": habits,
        "thresholds": {
            "flag": READABLE_FLAG,
            "minOpportunities": READABLE_MIN_OPPORTUNITIES,
            "minSeriesSeen": READABLE_MIN_SERIES,
            "minObservedShare": READABLE_BAR,
            "minNextSeriesScore": READABLE_BAR,
            "method": "Wilson 95% CI for observed share, Empirical-Bayes next-series score",
        },
        "topReadable": {
            kind: [h["name"] for h in habits if h["readable"] and h["kind"] == kind][:3]
            for kind in ("OP_PERCH", "SETUP", "UTILITY")
        },
        "matchup": {
            **{k: delta[k] for k in ("ourTeam", "theirTeam", "ourSide", "theirSide", "ourRounds", "theirRounds", "opRate", "calls")},
            "method": "Our Op rate minus theirs on opposite sides, Newcombe 95% CI",
        },
        "validation": ours["validation"],
    }


def _arguments(name: str, arguments: dict | None) -> dict:
    schema = next((tool["inputSchema"] for tool in TOOLS if tool["name"] == name), None)
    if schema is None:
        raise KeyError(f"Unknown MCP tool: {name}")
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise ValueError("Tool arguments must be an object.")
    props = schema["properties"]
    for key, value in arguments.items():
        if key not in props:
            raise ValueError(f"Unknown argument: {key}")
        spec = props[key]
        if spec["type"] == "string" and (not isinstance(value, str) or not value.strip()):
            raise ValueError(f"{key} must be a non-empty string.")
        if "enum" in spec and value not in spec["enum"]:
            raise ValueError(f"{key} must be one of {spec['enum']}.")
        if spec["type"] == "array" and not isinstance(value, list):
            raise ValueError(f"{key} must be an array.")
    for key in schema.get("required", []):
        if key not in arguments:
            raise ValueError(f"{key} is required.")
    args = {**{k: v["default"] for k, v in props.items() if "default" in v}, **arguments}
    if name in (
        "countercall_self_scout",
        "countercall_timeout_pack",
        "countercall_defensive_playbook",
        "countercall_compare_teams",
        "countercall_verify_parity",
    ):
        args["map"] = args["map"].lower()
        if args["map"] not in load_maps():
            raise ValueError(f"Unknown map: {args['map']}")
    if "budget" in args:
        low, high = props["budget"]["minimum"], props["budget"]["maximum"]
        if type(args["budget"]) is not int or not low <= args["budget"] <= high:
            raise ValueError(f"budget must be an integer in [{low}, {high}].")
    if "waypoints_uv" in args:
        points = args["waypoints_uv"]
        if len(points) < 2 or any(
            not isinstance(p, list) or len(p) != 2 or any(type(x) not in (int, float) or not 0 <= x <= 1 for x in p)
            for p in points
        ):
            raise ValueError("waypoints_uv must contain at least two numeric UV pairs within [0, 1].")
    return args


def execute_tool(name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
    args = _arguments(name, arguments)
    db_path = resolve_db_path()

    if name == "countercall_self_scout":
        return _self_scout(db_path, args)

    if name == "countercall_timeout_pack":
        tid = _default_team_id(db_path, args.get("team_id"))
        report = build_team_map_report(db_path, tid, args["map"], args["side"])
        return build_timeout_pack(report, args["budget"])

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
        pace = _bounded(args, "execute_pace_sec", 18.0, 3.0, 95.0)
        counters = args.get("counter_utilities") or []
        return evaluate_execute_plan(rep, wps, execute_pace_sec=pace, counter_utilities=counters)

    if name == "countercall_optimize_plan":
        tid = _default_team_id(db_path, args.get("team_id"))
        map_key = str(args.get("map") or "lotus").lower()
        side = str(args.get("side") or "defender").lower()
        rep = build_team_map_report(db_path, team_id=tid, map_key=map_key, side=side)
        wps = [(float(p[0]), float(p[1])) for p in args["waypoints_uv"]]
        pace = _bounded(args, "execute_pace_sec", 18.0, 3.0, 95.0)
        budget = _bounded(args, "budget_credits", DEFAULT_COUNTER_BUDGET, 200, 1000)
        if not budget.is_integer():
            raise ValueError(f"budget_credits must be an integer, got {args['budget_credits']!r}.")
        return _optimize_counter_plan(rep, wps, pace, int(budget))

    if name == "countercall_defensive_playbook":
        tid = _default_team_id(db_path, args.get("team_id"))
        rep = build_team_map_report(db_path, team_id=tid, map_key=args["map"], side=args["side"])
        pack = build_timeout_pack(rep, args["budget"])
        map_meta = rep.get("map")
        return {
            "team": rep.get("team"),
            "map": map_meta.get("key") if isinstance(map_meta, dict) else args["map"],
            "mapName": map_meta.get("name") if isinstance(map_meta, dict) else args["map"],
            "side": rep.get("side"),
            "summary": rep.get("summary"),
            "rehearsedPerches": rep.get("operatorSpots", [])[:5],
            "opSyncUtility": rep.get("opSyncUtility", rep.get("utilityCasts", []))[:6],
            "adaptation": rep.get("adaptation"),
            "validation": rep.get("validation"),
            "counterCards": rep.get("counterCards", [])[:3],
            "timeoutPack": {
                "budget": args["budget"],
                "bestExecute": pack.get("bestExecute"),
                "recommendedPlan": pack.get("recommendedPlan"),
                "brief": pack.get("brief"),
            },
        }

    if name == "countercall_compare_teams":
        teams = list_teams(db_path)
        team_a = args.get("team_a_id") or (teams[0]["teamId"] if teams else None)
        team_b = args.get("team_b_id") or next((t["teamId"] for t in teams if t["teamId"] != team_a), None)
        if not team_a or not team_b or team_a == team_b:
            raise ValueError("Comparing teams requires two distinct indexed team IDs.")
        rep_a = build_team_map_report(db_path, team_id=team_a, map_key=args["map"], side=args["side"])
        rep_b = build_team_map_report(db_path, team_id=team_b, map_key=args["map"], side=args["side"])
        delta = matchup_delta(rep_a, rep_b)
        perches_a = {s.get("callout") or s.get("spotName") for s in rep_a.get("operatorSpots", [])[:5] if isinstance(s, dict)}
        perches_b = {s.get("callout") or s.get("spotName") for s in rep_b.get("operatorSpots", [])[:5] if isinstance(s, dict)}
        perches_a.discard(None)
        perches_b.discard(None)
        pool = build_map_pool(db_path, team_a, team_b)
        return {
            "map": args["map"],
            "side": args["side"],
            "teamA": {"team": rep_a.get("team"), "summary": rep_a.get("summary")},
            "teamB": {"team": rep_b.get("team"), "summary": rep_b.get("summary")},
            "opRateDelta": delta.get("opRate"),
            "sharedTopPerches": sorted(perches_a & perches_b),
            "uniqueTeamAPerches": sorted(perches_a - perches_b),
            "uniqueTeamBPerches": sorted(perches_b - perches_a),
            "mapPoolComparison": pool.get("maps", []),
        }

    if name == "countercall_verify_parity":
        tid = _default_team_id(db_path, args.get("team_id"))
        rep = build_team_map_report(db_path, team_id=tid, map_key=args["map"], side=args["side"])
        wps = [(0.2, 0.8), (0.55, 0.45), (0.78, 0.28)]
        eval_1 = evaluate_execute_plan(rep, wps, execute_pace_sec=18.0, counter_utilities=[])
        eval_2 = evaluate_execute_plan(rep, wps, execute_pace_sec=18.0, counter_utilities=[])
        opt_1 = _optimize_counter_plan(rep, wps, 18.0, DEFAULT_COUNTER_BUDGET)
        opt_2 = _optimize_counter_plan(rep, wps, 18.0, DEFAULT_COUNTER_BUDGET)
        summary = rep.get("summary") or {}
        ci_ok = True
        for key in ("opRateCi", "opWinRateCi"):
            ci = summary.get(key)
            if isinstance(ci, dict) and {"low", "high"}.issubset(ci):
                ci_ok = ci_ok and (0.0 <= float(ci["low"]) <= float(ci["high"]) <= 1.0)
        golden_dir = Path(__file__).resolve().parents[1] / "tests"
        golden_files = [
            f for f in ("golden_optimizer.json", "golden_stress_test.json", "golden_counter_utility.json")
            if (golden_dir / f).exists()
        ]
        deterministic = (eval_1 == eval_2) and (opt_1 == opt_2)
        return {
            "teamId": tid,
            "map": args["map"],
            "side": args["side"],
            "verified": bool(deterministic and ci_ok),
            "deterministicSolver": deterministic,
            "wilsonBoundsValid": ci_ok,
            "baselineSafety": eval_1.get("safetyScore"),
            "mitigatedSafety": (opt_1.get("optimal") or {}).get("mitigatedSafety"),
            "goldenFixturesPresent": golden_files,
        }

    raise KeyError(f"Unknown MCP tool: {name}")


def _bounded(args: dict[str, Any], key: str, default: float, low: float, high: float) -> float:
    """Enforce the advertised inputSchema bounds (the HTTP API's pace bounds too): MCP clients do not."""
    raw = args.get(key, default)
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or not low <= raw <= high:
        raise ValueError(f"{key} must be a number in [{low:g}, {high:g}], got {raw!r}.")
    return float(raw)


def _optimize_counter_plan(
    rep: dict[str, Any],
    wps: list[tuple[float, float]],
    pace: float,
    budget: int,
) -> dict[str, Any]:
    """Junie's view of the Execute Lab optimizer: the same plan, placements and ROI the web whiteboard shows."""
    baseline = evaluate_execute_plan(rep, wps, execute_pace_sec=pace, counter_utilities=[])
    if baseline.get("verdict") == "INSUFFICIENT_DATA":
        return {"budgetCredits": budget, "baselineSafety": None, "baseline": baseline, "optimal": None}
    plan = optimize_counter_plan(rep, wps, pace, budget)
    optimal = None
    if plan:
        result = plan["result"]
        optimal = {
            "counters": plan["counters"],
            "totalCostCredits": plan["economy"]["totalCostCredits"],
            "baselineSafety": plan["baselineSafety"],
            "mitigatedSafety": plan["mitigatedSafety"],
            "safetyGain": plan["safetyGain"],
            "safetyPer100Cr": plan["economy"]["safetyPer100Cr"],
            "economy": plan["economy"],
            "penaltyFormula": result["penaltyFormula"],
            "mitigation": result["mitigation"],
            "verdict": result["verdict"],
        }
    return {
        "budgetCredits": budget,
        "baselineSafety": baseline["safetyScore"],
        "baselinePenaltyFormula": baseline["penaltyFormula"],
        "optimal": optimal,
        "parity": "Same solver as web/src/lib/counterWhiteboard.ts:optimizeCounterPlan (tests/golden_optimizer.json).",
    }


def handle_request(msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params", {})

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
        try:
            if not isinstance(params, dict):
                raise ValueError("Tool params must be an object.")
            payload = execute_tool(params.get("name", ""), params.get("arguments", {}))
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
