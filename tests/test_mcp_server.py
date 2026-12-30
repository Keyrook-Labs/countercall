"""Tests for CounterCall's zero-dependency JetBrains Junie MCP Server."""

from __future__ import annotations

import json
import os
import subprocess
import sys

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
