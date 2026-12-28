"""Comprehensive automated test suite for CounterCall engine, stats, synthetic demo, and FastAPI."""

from __future__ import annotations

import json
import pathlib

import pytest
from fastapi.testclient import TestClient

from engine.analytics import (
    build_team_map_report,
    compare_matchup,
    compute_league_benchmark,
    evaluate_execute_plan,
    get_overview,
    list_team_maps,
    list_teams,
)
from engine.export_demo import export_static_demo_bundle
from engine.ingest import classify_circuit, classify_econ
from engine.maps import ability_category, ability_label, load_maps, nearest_callout, view_to_uv_delta, world_to_uv
from engine.stats import (
    SpatialPoint,
    cluster_spatial_points,
    confidence_tier,
    median,
    percentile,
    walk_forward_repeatability,
    wilson_interval,
)
from engine.synthetic import build_synthetic_db


@pytest.fixture(scope="module")
def syn_db(tmp_path_factory) -> pathlib.Path:
    p = tmp_path_factory.mktemp("syn") / "demo.sqlite"
    build_synthetic_db(p, seed=42)
    return p


class TestStats:
    def test_wilson_bounds_valid(self):
        w = wilson_interval(8, 10)
        assert 0.45 < w.low < w.rate < w.high < 0.98
        assert w.rate == pytest.approx(0.8)

    def test_wilson_edge_cases(self):
        assert wilson_interval(0, 0).rate == 0.0
        w0 = wilson_interval(0, 10)
        assert w0.low == 0.0 and 0.0 < w0.high < 0.4
        w1 = wilson_interval(10, 10)
        assert w1.high == 1.0 and 0.6 < w1.low < 1.0

    def test_confidence_tiers(self):
        assert confidence_tier(20) == "HIGH"
        assert confidence_tier(8) == "MEDIUM"
        assert confidence_tier(4) == "LOW"
        assert confidence_tier(1) == "EXPLORATORY"

    def test_median_and_percentile(self):
        assert median([1, 9, 3]) == 3.0
        assert median([1, 2, 3, 4]) == 2.5
        assert percentile([0, 10, 20, 30, 40], 25) == 10.0
        assert percentile([0, 10, 20, 30, 40], 75) == 30.0

    def test_spatial_clustering_and_aim_coherence(self):
        pts = [
            SpatialPoint(x=1000, y=1000, vx=1.0, vy=0.0, t=5.0, series_id="S1"),
            SpatialPoint(x=1120, y=1040, vx=0.98, vy=0.2, t=6.0, series_id="S2"),
            SpatialPoint(x=1050, y=950, vx=0.99, vy=-0.1, t=7.0, series_id="S3"),
            SpatialPoint(x=5000, y=5000, vx=0.0, vy=1.0, t=12.0, series_id="S1"),
            SpatialPoint(x=5100, y=5080, vx=0.1, vy=0.99, t=14.0, series_id="S2"),
        ]
        cl = cluster_spatial_points(pts, radius_cm=600.0, min_count=2)
        assert len(cl) == 2
        assert cl[0].count == 3
        assert cl[0].series_count == 3
        assert cl[0].aim_coherence > 0.95
        assert cl[1].count == 2

    def test_walk_forward_repeatability_perfect_habit(self):
        seq = [
            ("S1", ["A Main", "A Main"]),
            ("S2", ["A Main", "Mid Doors"]),
            ("S3", ["A Main"]),
            ("S4", ["A Main", "B Site"]),
            ("S5", ["A Main"]),
        ]
        res = walk_forward_repeatability(seq, min_prior_series=2)
        assert res["evaluatedSeries"] == 3
        assert res["top1Hits"] == 3
        assert res["top2Hits"] == 3
        assert res["status"] == "VALIDATED"

    def test_walk_forward_insufficient(self):
        res = walk_forward_repeatability([("S1", ["A"]), ("S2", ["B"])], min_prior_series=2)
        assert res["evaluatedSeries"] == 0
        assert res["status"] == "INSUFFICIENT_HISTORY"


class TestMapsAndTaxonomy:
    def test_maps_loaded(self):
        maps = load_maps()
        for m in ("haven", "lotus", "ascent", "pearl", "split", "bind", "fracture"):
            assert m in maps
            assert len(maps[m]["callouts"]) >= 15

    def test_world_to_uv_and_callout(self):
        u, v = world_to_uv("haven", 3100.0, -4684.0)
        assert 0.0 <= u <= 1.0 and 0.0 <= v <= 1.0
        lbl, sr = nearest_callout("haven", 3100.0, -4684.0)
        assert "A" in lbl or sr == "A"

    def test_view_delta_nonzero(self):
        du, dv = view_to_uv_delta("haven", 1.0, 0.0, length_cm=1500.0)
        assert abs(du) + abs(dv) > 0.01

    def test_ability_taxonomy(self):
        assert ability_category("recon-bolt") == "recon"
        assert ability_category("dark-cover") == "smoke"
        assert ability_category("flashpoint") == "flash"
        assert ability_category("trapwire") == "trap"
        assert ability_category("tailwind") == "mobility"
        assert ability_label("recon-bolt") == "Recon Bolt"

    def test_econ_and_circuit(self):
        assert classify_econ(800, 1) == "pistol"
        assert classify_econ(4300, 5) == "full_buy"
        assert classify_econ(2800, 2) == "half_force"
        assert classify_econ(1200, 4) == "eco"
        assert classify_circuit("VCT Americas - Stage 1 2025") == "VCT"
        assert classify_circuit("Game Changers NA - Split 2 2026") == "Game Changers"


class TestAnalyticsAndAPI:
    def test_synthetic_overview_and_teams(self, syn_db):
        ov = get_overview(str(syn_db))
        assert ov["mode"] == "synthetic_demo"
        assert ov["teamRounds"] > 200
        assert ov["abilityCasts"] > 500
        teams = list_teams(str(syn_db))
        assert len(teams) == 5
        vct = list_teams(str(syn_db), circuit="VCT")
        gc = list_teams(str(syn_db), circuit="Game Changers")
        assert len(vct) == 3 and len(gc) == 2

    def test_team_map_report_complete(self, syn_db):
        maps = list_team_maps(str(syn_db), "SYN-C9")
        assert len(maps) >= 2
        mkey = maps[0]["map"]
        rep = build_team_map_report(str(syn_db), "SYN-C9", mkey, side="defender")
        assert rep["team"]["teamId"] == "SYN-C9"
        assert rep["sample"]["roundsCount"] > 0
        assert len(rep["counterCards"]) >= 2
        assert "spatialHonestyNote" in rep["validation"]
        assert "never fabricated" in rep["validation"]["spatialHonestyNote"]

    def test_matchup_and_benchmark(self, syn_db):
        maps = list_team_maps(str(syn_db), "SYN-C9")
        m = compare_matchup(str(syn_db), "SYN-C9", "SYN-VPR", maps[0]["map"], our_side="attacker")
        assert m["ourSide"] == "attacker"
        assert m["opponentSide"] == "defender"
        assert len(m["counterCards"]) >= 1
        bench = compute_league_benchmark(str(syn_db))
        assert "operatorSpotRepeatability" in bench
        assert "openingUtilityRepeatability" in bench

    def test_export_demo_bundle_clean(self, tmp_path):
        out = tmp_path / "bundle.json"
        info = export_static_demo_bundle(out)
        assert info["bytes"] > 10_000
        data = json.loads(out.read_text(encoding="utf-8"))
        assert data["isSyntheticDemo"] is True
        assert len(data["teams"]) == 5

    def test_timeout_buckets_and_execute_stress_test(self, syn_db):
        maps = list_team_maps(str(syn_db), "SYN-C9")
        mkey = maps[0]["map"]
        rep = build_team_map_report(str(syn_db), "SYN-C9", mkey, side="defender")

        buckets = rep["timeoutBuckets"]
        expected_keys = {"all", "full_buy", "half_force", "eco", "pistol", "post_loss", "post_win", "late_clutch"}
        assert expected_keys.issubset(buckets.keys())
        assert buckets["all"]["rounds"] == rep["sample"]["roundsCount"]
        econ_sum = sum(buckets[k]["rounds"] for k in ("full_buy", "half_force", "eco", "pistol"))
        assert econ_sum == rep["sample"]["roundsCount"]
        for b in buckets.values():
            assert 0.0 <= b["opProbCI"]["low"] <= b["opProbCI"]["rate"] <= b["opProbCI"]["high"] <= 1.0
            assert 0.0 <= b["winCI"]["low"] <= b["winCI"]["rate"] <= b["winCI"]["high"] <= 1.0

        # Direct route through top Operator spot should trigger OPERATOR_ZONE hazard
        assert len(rep["operatorSpots"]) >= 1
        top_op = rep["operatorSpots"][0]
        hot_route = [
            (max(0.02, top_op["u"] - 0.08), max(0.02, top_op["v"] - 0.08)),
            (top_op["u"], top_op["v"]),
            (min(0.98, top_op["u"] + 0.08), min(0.98, top_op["v"] + 0.08)),
        ]
        hot_res = evaluate_execute_plan(rep, hot_route, execute_pace_sec=max(6.0, top_op["medianT"]))
        assert 5 <= hot_res["safetyScore"] <= 100
        assert any(h["kind"] == "OPERATOR_ZONE" for h in hot_res["hazards"])
        assert len(hot_res["preClearChecklist"]) >= 1
        assert "does not predict guaranteed" in hot_res["honestyNote"]

        # Far-corner clean route should score strictly higher than direct Op collision
        clean_res = evaluate_execute_plan(rep, [(0.01, 0.01), (0.02, 0.02)], execute_pace_sec=18.0)
        assert clean_res["safetyScore"] > hot_res["safetyScore"]

        with pytest.raises(ValueError):
            evaluate_execute_plan(rep, [(0.5, 0.5)])

    def test_fastapi_endpoints(self, syn_db, monkeypatch):
        import engine.api as api_mod

        monkeypatch.setattr(api_mod, "resolve_db_path", lambda: str(syn_db))
        client = TestClient(api_mod.app)
        assert client.get("/api/overview").status_code == 200
        teams = client.get("/api/teams").json()["teams"]
        assert len(teams) == 5
        tid = teams[0]["teamId"]
        tmaps = client.get(f"/api/teams/{tid}/maps").json()["maps"]
        assert len(tmaps) >= 1
        mkey = tmaps[0]["map"]
        r = client.get(f"/api/report?team_id={tid}&map={mkey}&side=defender")
        assert r.status_code == 200
        rep_json = r.json()
        assert "counterCards" in rep_json
        assert "timeoutBuckets" in rep_json
        assert client.get("/api/report?team_id=NOPE&map=haven").status_code == 404
        assert client.get("/api/benchmark").status_code == 200

        # Tactical Timeout endpoint
        t_res = client.get(f"/api/timeout?team_id={tid}&map={mkey}&side=defender&situation=full_buy")
        assert t_res.status_code == 200
        assert t_res.json()["bucket"]["key"] == "full_buy"
        assert client.get("/api/timeout?team_id=NOPE&map=haven").status_code == 404

        # Interactive Execute Stress-Test endpoint
        st_res = client.post(
            "/api/stress-test",
            json={
                "team_id": tid,
                "map": mkey,
                "side": "defender",
                "execute_pace_sec": 16.0,
                "waypoints_uv": [[0.2, 0.8], [0.5, 0.5], [0.7, 0.25]],
            },
        )
        assert st_res.status_code == 200
        assert 5 <= st_res.json()["safetyScore"] <= 100
        assert client.post(
            "/api/stress-test",
            json={"team_id": tid, "map": mkey, "waypoints_uv": [[0.5, 0.5]]},
        ).status_code == 422
        assert client.post(
            "/api/stress-test",
            json={"team_id": tid, "map": mkey, "waypoints_uv": [[-0.2, 0.5], [0.5, 0.5]]},
        ).status_code == 400
        assert client.post(
            "/api/stress-test",
            json={"team_id": "NOPE", "map": mkey, "waypoints_uv": [[0.2, 0.2], [0.8, 0.8]]},
        ).status_code == 404
