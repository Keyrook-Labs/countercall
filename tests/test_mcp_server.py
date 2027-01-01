"""Tests for CounterCall's zero-dependency JetBrains Junie MCP Server."""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys

import pytest

from engine.analytics import build_team_map_report, evaluate_execute_plan, optimize_counter_plan, plan_counter
from engine.api import resolve_db_path
from engine.mcp_server import TOOLS, handle_request


def test_mcp_initialize_and_list_tools():
    init = handle_request({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert init["result"]["serverInfo"]["name"] == "countercall-mcp"
    listed = handle_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    names = [t["name"] for t in listed["result"]["tools"]]
    assert names == [t["name"] for t in TOOLS]
    assert set(names) == {
        "countercall_overview",
        "countercall_scout_team",
        "countercall_map_pool",
        "countercall_stress_test",
        "countercall_optimize_plan",
    }


def test_mcp_tools_execute_live_in_synthetic_mode(monkeypatch):
    monkeypatch.setenv("COUNTERCALL_MODE", "synthetic")
    ov = handle_request({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "countercall_overview", "arguments": {}}})
    assert ov["result"]["isError"] is False
    ov_data = json.loads(ov["result"]["content"][0]["text"])
    assert ov_data["overview"]["teamsIndexed"] >= 2
    tid = ov_data["sampleTeams"][0]["teamId"]

    scout = handle_request({
        "jsonrpc": "2.0",
        "id": 4,
        "method": "tools/call",
        "params": {"name": "countercall_scout_team", "arguments": {"team_id": tid, "map": "lotus", "side": "defender"}},
    })
    assert scout["result"]["isError"] is False
    scout_data = json.loads(scout["result"]["content"][0]["text"])
    assert scout_data["map"] == "lotus"
    assert isinstance(scout_data["operatorSpots"], list)

    pool = handle_request({
        "jsonrpc": "2.0",
        "id": 5,
        "method": "tools/call",
        "params": {"name": "countercall_map_pool", "arguments": {"team_id": tid}},
    })
    assert pool["result"]["isError"] is False
    assert len(json.loads(pool["result"]["content"][0]["text"])["maps"]) >= 1

    stress = handle_request({
        "jsonrpc": "2.0",
        "id": 6,
        "method": "tools/call",
        "params": {
            "name": "countercall_stress_test",
            "arguments": {
                "team_id": tid,
                "map": "lotus",
                "side": "defender",
                "waypoints_uv": [[0.2, 0.8], [0.55, 0.45], [0.78, 0.28]],
                "execute_pace_sec": 18.0,
            },
        },
    })
    assert stress["result"]["isError"] is False
    stress_data = json.loads(stress["result"]["content"][0]["text"])
    assert 0 <= stress_data["safetyScore"] <= 100

    opt = handle_request({
        "jsonrpc": "2.0",
        "id": 7,
        "method": "tools/call",
        "params": {
            "name": "countercall_optimize_plan",
            "arguments": {
                "team_id": tid,
                "map": "lotus",
                "side": "defender",
                "waypoints_uv": [[0.2, 0.8], [0.55, 0.45], [0.78, 0.28]],
                "execute_pace_sec": 18.0,
                "budget_credits": 450,
            },
        },
    })
    assert opt["result"]["isError"] is False
    opt_data = json.loads(opt["result"]["content"][0]["text"])
    assert opt_data["budgetCredits"] == 450
    assert 0 <= opt_data["baselineSafety"] <= 100
    if opt_data["optimal"]:
        assert opt_data["optimal"]["totalCostCredits"] <= 450
        assert opt_data["optimal"]["safetyGain"] > 0


OPTIMIZER_GOLDEN = json.loads(pathlib.Path(__file__).with_name("golden_optimizer.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", OPTIMIZER_GOLDEN["cases"], ids=lambda case: case["name"])
def test_golden_optimizer_matches_web_execute_lab(case):
    """web/src/lib/timeoutExecuteHandoff.test.ts holds optimizeCounterPlan to the same fixture."""
    report = OPTIMIZER_GOLDEN["reports"][case["report"]]
    route = OPTIMIZER_GOLDEN["routes"][case["route"]]
    plan = optimize_counter_plan(report, route, case["executePaceSec"], case["budgetCredits"])
    if case["plan"] is None:
        assert plan is None
        return
    expected = dict(case["plan"])
    assert plan["result"]["penaltyFormula"] == expected.pop("penaltyFormula")
    assert plan["result"]["mitigation"] == expected.pop("mitigation")
    assert {k: v for k, v in plan.items() if k != "result"} == expected
    assert plan["mitigatedSafety"] > plan["baselineSafety"]
    assert plan["economy"]["totalCostCredits"] <= case["budgetCredits"]


def test_optimizer_refuses_zero_gain_plan_on_floored_route():
    report = OPTIMIZER_GOLDEN["reports"]["floored"]
    route = OPTIMIZER_GOLDEN["routes"]["vertical"]
    smoke = plan_counter(report, route, 18, "smoke", 0)
    scored = evaluate_execute_plan(report, route, 18, [smoke])
    assert scored["mitigation"]["credit"] > 0 and scored["safetyScore"] == 5
    assert optimize_counter_plan(report, route, 18, 1000) is None


def _call(name: str, arguments: dict) -> dict:
    resp = handle_request({"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    return resp["result"]


def test_mcp_optimize_plan_is_the_execute_lab_plan(monkeypatch):
    """Regression: the MCP tool used its own route-centroid heuristic and told Junie "no plan" on routes where
    the Execute Lab found one (SYN-GC Haven: +7.5 safety from one smoke)."""
    monkeypatch.setenv("COUNTERCALL_MODE", "synthetic")
    route = [[0.2, 0.8], [0.55, 0.45], [0.78, 0.28]]
    out = _call("countercall_optimize_plan", {"team_id": "SYN-GC", "map": "haven", "waypoints_uv": route})
    assert out["isError"] is False
    data = json.loads(out["content"][0]["text"])
    report = build_team_map_report(resolve_db_path(), team_id="SYN-GC", map_key="haven", side="defender")
    plan = optimize_counter_plan(report, route, 18.0, 450)
    assert plan is not None and data["optimal"] is not None
    assert data["optimal"]["counters"] == plan["counters"]
    assert data["optimal"]["mitigatedSafety"] == plan["mitigatedSafety"] == 55.5
    assert data["optimal"]["safetyPer100Cr"] == plan["economy"]["safetyPer100Cr"]
    assert data["baselineSafety"] == 48
    # The recommended pieces replay through the stress-test tool to the same score.
    replay = _call("countercall_stress_test", {
        "team_id": "SYN-GC", "map": "haven", "waypoints_uv": route, "counter_utilities": data["optimal"]["counters"],
    })
    assert json.loads(replay["content"][0]["text"])["safetyScore"] == 55.5


@pytest.mark.parametrize("arguments", [
    {"execute_pace_sec": 200},
    {"execute_pace_sec": 0},
    {"execute_pace_sec": "fast"},
    {"budget_credits": 50},
    {"budget_credits": 5000},
    {"budget_credits": 450.5},
    {"budget_credits": True},
])
def test_mcp_optimize_plan_enforces_schema_bounds(monkeypatch, arguments):
    monkeypatch.setenv("COUNTERCALL_MODE", "synthetic")
    out = _call("countercall_optimize_plan", {"team_id": "SYN-GC", "map": "haven", "waypoints_uv": [[0.2, 0.8], [0.78, 0.28]], **arguments})
    assert out["isError"] is True
    assert "must be" in out["content"][0]["text"]


def test_mcp_stdio_roundtrip():
    env = {**os.environ, "COUNTERCALL_MODE": "synthetic"}
    payload = json.dumps({"jsonrpc": "2.0", "id": 10, "method": "ping"}) + "\n"
    proc = subprocess.run(
        [sys.executable, "-m", "engine.mcp_server"],
        input=payload.encode("utf-8"),
        capture_output=True,
        env=env,
        timeout=15,
        check=True,
    )
    resp = json.loads(proc.stdout.decode("utf-8").strip())
    assert resp == {"jsonrpc": "2.0", "id": 10, "result": {}}
