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
from engine.mcp_server import TOOLS, execute_tool, handle_request
from engine.selfscout import matchup_delta, self_scout_audit
from engine.stats import wilson_interval
from engine.timeout import build_timeout_pack


ROOT = pathlib.Path(__file__).resolve().parents[1]


def test_mcp_initialize_and_list_tools():
    init = handle_request({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert init["result"]["serverInfo"] == {"name": "countercall-mcp", "version": "1.18.0"}
    listed = handle_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    names = [t["name"] for t in listed["result"]["tools"]]
    assert names == [t["name"] for t in TOOLS]
    assert set(names) == {
        "countercall_overview",
        "countercall_scout_team",
        "countercall_map_pool",
        "countercall_stress_test",
        "countercall_optimize_plan",
        "countercall_self_scout",
        "countercall_timeout_pack",
        "countercall_defensive_playbook",
        "countercall_compare_teams",
        "countercall_verify_parity",
    }
    assert len(names) == 10
    schemas = {t["name"]: t["inputSchema"] for t in TOOLS}
    for name, ids, map_key, side in [
        ("countercall_self_scout", {"own_team_id", "opponent_team_id"}, "lotus", "attacker"),
        ("countercall_timeout_pack", {"team_id"}, "haven", "defender"),
    ]:
        schema = schemas[name]
        assert not schema.get("required") and schema["additionalProperties"] is False
        props = schema["properties"]
        assert all(props[key]["type"] == "string" for key in ids)
        assert props["map"] == {"type": "string", "default": map_key}
        assert props["side"] == {"type": "string", "enum": ["defender", "attacker"], "default": side}
    assert schemas["countercall_timeout_pack"]["properties"]["budget"] == {
        "type": "integer", "minimum": 0, "maximum": 1000, "default": 450,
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


@pytest.fixture
def synthetic(monkeypatch):
    monkeypatch.setenv("COUNTERCALL_MODE", "synthetic")
    return resolve_db_path()


def test_self_scout_matches_audit_and_opposite_side_delta(synthetic):
    args = {"own_team_id": "SYN-GC", "opponent_team_id": "SYN-AUR", "map": "Lotus", "side": "defender"}
    data = execute_tool("countercall_self_scout", args)
    ours = build_team_map_report(synthetic, "SYN-GC", "lotus", "defender")
    theirs = build_team_map_report(synthetic, "SYN-AUR", "lotus", "attacker")
    audit = self_scout_audit(ours)
    delta = matchup_delta(ours, theirs)
    assert data["readableCount"] == audit["readableCount"] > 0
    assert data["thresholds"] == {
        "flag": "READABLE BY OPPONENT · BREAK HABIT", "minOpportunities": 4, "minSeriesSeen": 2,
        "minObservedShare": 1 / 3, "minNextSeriesScore": 1 / 3,
        "method": "Wilson 95% CI for observed share, Empirical-Bayes next-series score",
    }
    for habit, expected in zip(data["habits"], audit["habits"], strict=True):
        assert habit == {k: v for k, v in expected.items() if k not in ("roundNums", "evidenceRounds")}
        assert habit["flag"] == (data["thresholds"]["flag"] if habit["readable"] else None)
    assert data["topReadable"]["OP_PERCH"] == ["C Bend Op perch"]
    assert data["topReadable"]["SETUP"]
    assert data["validation"] == ours["validation"]
    assert data["matchup"]["theirSide"] == "attacker"
    assert data["matchup"]["opRate"] == delta["opRate"]
    assert data["matchup"]["opRate"]["diff"] == {"diff": 0.1875, "low": 0.0113, "high": 0.3499}
    assert data["matchup"]["calls"] == delta["calls"]


def test_self_scout_defaults_choose_distinct_teams(synthetic):
    data = execute_tool("countercall_self_scout")
    assert (data["map"], data["side"]) == ("lotus", "attacker")
    assert data["team"]["teamId"] == "SYN-GC"
    assert data["matchup"]["theirTeam"]["teamId"] == "SYN-AUR"
    for key, team in [("opponent_team_id", "SYN-GC"), ("own_team_id", "SYN-AUR")]:
        match = execute_tool("countercall_self_scout", {key: team})["matchup"]
        assert match["ourTeam"] != match["theirTeam"]
        assert match["ourTeam" if key == "own_team_id" else "theirTeam"]["teamId"] == team


def test_timeout_default_replays_optimizer_and_scored_arithmetic(synthetic):
    pack = execute_tool("countercall_timeout_pack")
    assert (pack["team"]["teamId"], pack["map"], pack["side"]) == ("SYN-AUR", "haven", "defender")
    assert (pack["durationSec"], pack["budgetCredits"]) == (60, 450)
    report = build_team_map_report(synthetic, "SYN-AUR", "haven", "defender")
    assert pack["validation"] == report["validation"]
    alert, utility, execute = pack["phases"]
    assert "11/30" in alert["call"] and "No clear lift" in alert["call"]
    assert utility["pair"] == report["pairedUtilitySyncs"][0]
    assert utility["ci"] == wilson_interval(4, 11).to_dict()
    assert execute["route"] == "A Long"
    assert execute["executePaceSec"] == 18
    plan = optimize_counter_plan(report, execute["waypoints_uv"], 18, 450)
    assert execute["optimal"] == plan
    assert execute["economy"] == plan["economy"]
    assert "29 raw − 13.5 credit = 15.5 net" in execute["call"]
    assert "200 cr · +6.8 safety/100cr" in pack["discordBrief"]
    replay = execute_tool("countercall_stress_test", {
        "team_id": "SYN-AUR", "map": "haven", "waypoints_uv": execute["waypoints_uv"],
        "counter_utilities": plan["counters"], "execute_pace_sec": execute["executePaceSec"],
    })
    assert replay == plan["result"]
    assert replay["mitigation"] == execute["mitigation"]
    assert replay["safetyScore"] == execute["safetyScore"] == 84.5


@pytest.mark.parametrize("budget", [0, 199, 200, 1000])
def test_timeout_honors_budget_and_does_not_invent_roi(synthetic, budget):
    pack = execute_tool("countercall_timeout_pack", {"budget": budget})
    execute = pack["phases"][2]
    assert execute["economy"]["totalCostCredits"] <= pack["budgetCredits"] == budget
    if budget < 200:
        assert execute["optimal"] is None
        assert execute["economy"]["safetyPer100Cr"] is None
        assert execute["baselineSafety"] == execute["safetyScore"]
        assert "29 raw − 0 credit = 29 net" in pack["discordBrief"]
    else:
        assert execute["optimal"]["safetyGain"] > 0


def test_timeout_lift_requires_wilson_lower_bound_above_baseline(synthetic):
    args = {"team_id": "SYN-AUR", "map": "lotus", "side": "attacker"}
    pack = execute_tool("countercall_timeout_pack", args)
    buckets = build_team_map_report(synthetic, "SYN-AUR", "lotus", "attacker")["timeoutBuckets"]
    assert pack["baseline"] == pack["gauges"]["all"]
    assert pack["gauges"].keys() == buckets.keys() and len(buckets) == 9
    for key, bucket in buckets.items():
        gauge = pack["gauges"][key]
        assert gauge["opProbCI"] == bucket["opProbCI"]
        assert gauge["seriesCount"] == bucket["seriesCount"]
        assert gauge["lift"] == (bucket["opProbCI"]["low"] > buckets["all"]["opProbCI"]["rate"])
        assert gauge["flag"] == ("LIFT" if key == "late_clutch" else None)


def test_no_sample_yields_no_habits_or_execute(synthetic):
    args = {"map": "icebox"}
    audit = execute_tool("countercall_self_scout", args)
    assert audit["habits"] == [] and audit["verdict"] == "THIN_SAMPLE"
    assert audit["matchup"]["opRate"]["verdict"] == "NO_SAMPLE"
    pack = execute_tool("countercall_timeout_pack", args)
    assert all(not g["lift"] for g in pack["gauges"].values())
    assert pack["phases"][1]["pair"] is None
    assert pack["phases"][2]["optimal"] is None
    assert "No route can be scored" in pack["discordBrief"]


def _check_brief(pack):
    brief = pack["discordBrief"]
    assert 0 < len(brief.encode("utf-16-le")) // 2 < 2000
    assert brief.startswith("SYNTHETIC DEMO")
    expected = [("00–15s", "OP ALERT"), ("15–35s", "UTILITY COUNTER"), ("35–55s", "EXECUTE CALL")]
    assert [(p["range"], p["label"]) for p in pack["phases"]] == expected
    for line, (window, label) in zip(brief.splitlines()[1:], expected, strict=True):
        assert f"{window} {label}" in line


def test_discord_brief_fits_every_demo_report_and_long_unicode_fields():
    reports = json.loads((ROOT / "web/src/data/synthetic-bundle.json").read_text())["reports"]
    for report in reports.values():
        _check_brief(build_timeout_pack(report, 450))
    report = reports["SYN-AUR|haven|defender"]
    report["team"]["name"] = "@everyone\n" + "🎧" * 3000
    report["pairedUtilitySyncs"][0]["abilityLabel"] = "🎧" * 3000
    report["timeoutBuckets"]["full_buy"]["topOpCallouts"][0]["callout"] = "🎧" * 3000
    pack = build_timeout_pack(report, 450)
    _check_brief(pack)
    assert "@everyone" not in pack["discordBrief"]
    assert "safety/100cr" in pack["discordBrief"]


@pytest.mark.parametrize("name,args", [
    ("overview", {"team_id": "SYN-GC"}),
    ("scout_team", {"side": "both"}),
    ("map_pool", {"team_id": 3}),
    ("stress_test", {"waypoints_uv": [[0.2, 0.4]]}),
    ("stress_test", {"waypoints_uv": [[0, 0], [True, 0]]}),
    ("optimize_plan", {}),
    ("self_scout", {"side": "attack"}),
    ("self_scout", {"own_team_id": 1}),
    ("self_scout", {"opponent_team_id": " "}),
    ("self_scout", {"own_team_id": "SYN-AUR", "opponent_team_id": "SYN-AUR"}),
    ("self_scout", {"opponent_team_id": "SYN-MISSING"}),
    ("self_scout", {"map": "missing"}),
    ("timeout_pack", {"side": "both"}),
    ("timeout_pack", {"budget": -1}),
    ("timeout_pack", {"budget": 1001}),
    ("timeout_pack", {"budget": True}),
    ("timeout_pack", {"budget": 200.5}),
    ("timeout_pack", {"budget": "450"}),
    ("timeout_pack", {"budget_credits": 450}),
    ("timeout_pack", {"map": None}),
    ("timeout_pack", {"team_id": "SYN-MISSING"}),
    ("timeout_pack", []),
    ("defensive_playbook", {"map": "not_a_map"}),
    ("defensive_playbook", {"budget": -5}),
    ("compare_teams", {"team_a_id": "SYN-GC", "team_b_id": "SYN-GC"}),
    ("verify_parity", {"map": "not_a_map"}),
    ("missing", {}),
])
def test_invalid_arguments_return_tool_errors(synthetic, name, args):
    out = _call("countercall_" + name, args)
    assert out["isError"] is True and out["content"][0]["text"].startswith("Error:")


def test_wave36_playbook_compare_and_parity_tools(synthetic):
    pb = execute_tool("countercall_defensive_playbook", {"map": "lotus", "side": "defender"})
    assert pb["map"] == "lotus"
    assert pb["side"] == "defender"
    assert isinstance(pb["rehearsedPerches"], list)
    assert pb["timeoutPack"]["budget"] == 450

    cmp_out = execute_tool("countercall_compare_teams", {"map": "lotus", "side": "defender"})
    assert cmp_out["teamA"]["team"]["teamId"] != cmp_out["teamB"]["team"]["teamId"]
    assert "opRateDelta" in cmp_out
    assert isinstance(cmp_out["mapPoolComparison"], list)

    par = execute_tool("countercall_verify_parity", {"map": "lotus"})
    assert par["verified"] is True
    assert par["deterministicSolver"] is True
    assert par["wilsonBoundsValid"] is True
    assert "golden_optimizer.json" in par["goldenFixturesPresent"]


@pytest.mark.parametrize("entry", [["-m", "engine.mcp_server"], ["engine/mcp_server.py"]])
def test_mcp_stdio_roundtrip(entry, synthetic):
    route = {"team_id": "SYN-GC", "map": "haven", "waypoints_uv": [[0.2, 0.8], [0.55, 0.45], [0.78, 0.28]]}
    calls = {
        "countercall_overview": {}, "countercall_scout_team": {}, "countercall_map_pool": {},
        "countercall_stress_test": route, "countercall_optimize_plan": route,
        "countercall_self_scout": {"side": "defender"}, "countercall_timeout_pack": {},
        "countercall_defensive_playbook": {}, "countercall_compare_teams": {}, "countercall_verify_parity": {},
    }
    messages = [
        {"id": 1, "method": "initialize"},
        {"method": "notifications/initialized"},
        {"id": 2, "method": "tools/list"},
        {"id": 3, "method": "tools/call", "params": {"name": "countercall_timeout_pack", "arguments": {"budget": -1}}},
        *({"id": i, "method": "tools/call", "params": {"name": name, "arguments": args}}
          for i, (name, args) in enumerate(calls.items(), 4)),
        {"id": 14, "method": "ping"},
    ]
    env = {**os.environ, "PYTHONPATH": ""}
    proc = subprocess.run(
        [sys.executable, *entry], cwd=ROOT, env=env, timeout=30, check=True, capture_output=True, text=True,
        input="".join(json.dumps({"jsonrpc": "2.0", **m}) + "\n" for m in messages),
    )
    replies = [json.loads(line) for line in proc.stdout.splitlines()]
    assert [r["id"] for r in replies] == list(range(1, 15))
    assert replies[0]["result"]["serverInfo"]["version"] == "1.18.0"
    assert [tool["name"] for tool in replies[1]["result"]["tools"]] == list(calls)
    assert replies[2]["result"]["isError"] is True
    for (name, args), reply in zip(calls.items(), replies[3:-1], strict=True):
        assert reply["result"]["isError"] is False
        payload = json.loads(reply["result"]["content"][0]["text"])
        assert payload == execute_tool(name, args)
        if name == "countercall_timeout_pack":
            _check_brief(payload)
    assert replies[-1] == {"jsonrpc": "2.0", "id": 14, "result": {}}
