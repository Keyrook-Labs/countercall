"""Comprehensive automated test suite for CounterCall engine, stats, synthetic demo, and FastAPI."""

from __future__ import annotations

import json
import math
import pathlib
import sqlite3
from collections import Counter
from dataclasses import replace
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from engine.analytics import (
    _collect_series,
    _wedge_entry,
    build_map_pool,
    build_team_map_report,
    compare_matchup,
    compute_league_benchmark,
    compute_sync_anchor_mix,
    dominant_sightline,
    evaluate_execute_plan,
    get_overview,
    safety_formula,
    list_team_maps,
    list_teams,
)
from engine.export_demo import export_static_demo_bundle
from engine.ingest import SCHEMA_SQL, anchor_source, classify_circuit, classify_econ, extract_series
from engine.maps import ability_category, ability_label, load_maps, nearest_callout, view_to_uv_delta, world_to_uv
from engine.stats import (
    CohortHistory,
    SeriesLabels,
    SpatialPoint,
    buhlmann_straub_k,
    cluster_spatial_points,
    confidence_tier,
    median,
    newcombe_diff_interval,
    percentile,
    walk_forward_blend,
    walk_forward_repeatability,
    wilson_interval,
)
from engine.synthetic import FLAGSHIP_HABITS, build_synthetic_db


@pytest.fixture(scope="module")
def syn_db(tmp_path_factory) -> pathlib.Path:
    p = tmp_path_factory.mktemp("syn") / "demo.sqlite"
    build_synthetic_db(p, seed=42)
    return p


def test_extract_series_deduplicates_replayed_rounds(tmp_path, monkeypatch):
    feed = tmp_path / "feed"
    supplement = tmp_path / "supplement"
    monkeypatch.setattr("engine.ingest.open_zst_text", lambda path: path.open(encoding="utf-8"))

    def freeze(game_id, round_num, sniper_id):
        return {
            "type": "round-ended-freezetime",
            "includesFullState": True,
            "seriesState": {"games": [{
                "id": game_id,
                "map": {"name": "haven"},
                "segments": [{"sequenceNumber": round_num}],
                "teams": [
                    {"id": "home", "side": "defender", "players": [
                        {"id": sniper_id, "inventory": {"items": [{"id": "operator"}]}},
                        {"id": "teammate"},
                    ]},
                    {"id": "away", "side": "attacker"},
                ],
            }]},
        }

    def cast(event_id, ability):
        return {
            "type": "player-used-ability",
            "id": event_id,
            "actor": {"id": "teammate"},
            "target": {"id": ability},
        }

    def envelope(seconds, *events):
        return json.dumps({
            "occurredAt": f"2026-01-01T00:00:{seconds}Z",
            "seriesId": "synthetic-series",
            "events": events,
        })

    home_win = {"type": "team-won-round", "actor": {"id": "home"}}
    away_win = {"type": "team-won-round", "actor": {"id": "away"}}
    end = {"type": "game-ended-round"}
    start_feed = {"type": "grid-started-feed"}
    replay_freeze = freeze("replayed", 1, "new-sniper")
    feed.write_text("\n".join([
        envelope("00", freeze("rolled-back", 1, "old-sniper")),
        envelope("01", cast("old", "spycam")),
        envelope("02", home_win, end),
        envelope("03", {"type": "series-!started-game", "target": {"id": "rolled-back"}}),
        envelope("04", freeze("rolled-back", 1, "old-sniper")),
        envelope("05", home_win, end),
        envelope("06", freeze("replayed", 1, "old-sniper")),
        envelope("07", cast("old", "spycam")),
        envelope("08", home_win, end),
        envelope("09", start_feed, replay_freeze),
        envelope("10.001", cast("new", "dark-cover")),
        envelope("10.003", cast("new", "dark-cover")),
        envelope("11", away_win, end),
        envelope("11", away_win, end),
        envelope("12", start_feed, replay_freeze),
        envelope("13", end),
        envelope("14", freeze("replayed", 2, "new-sniper")),
        envelope("15", cast("new", "dark-cover")),
        envelope("16", home_win, end),
    ]), encoding="utf-8")
    supplement.write_text("\n".join(json.dumps({
        "grid_event_id": event_id,
        "in_grid": True,
        "interpolated": {"position": {"x": 0, "y": 0}, "view": {"x": 1, "y": 0}},
    }) for event_id in ("old", "new")), encoding="utf-8")

    result = extract_series(feed, supplement, {"rolled-back", "replayed"}, "", set())

    assert [(r[1], r[4], r[5], r[8]) for r in result["rounds"]] == [
        ("replayed", 1, "home", 0), ("replayed", 1, "away", 1),
        ("replayed", 2, "home", 1), ("replayed", 2, "away", 0),
    ]
    assert [(r[1], r[4], r[5], r[8], r[28]) for r in result["snipers"]] == [
        ("replayed", 1, "home", "new-sniper", 0),
        ("replayed", 2, "home", "new-sniper", 1),
    ]
    assert [(r[1], r[4], r[7], r[10], r[13], r[24]) for r in result["casts"]] == [
        ("replayed", 1, "teammate", "dark-cover", 1.0, 0),
        ("replayed", 2, "teammate", "dark-cover", 1.0, 1),
    ]
    assert len(json.loads(result["snipers"][0][29])) == 1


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

        meta = bench["mapMeta"]
        assert meta
        assert meta == sorted(meta, key=lambda r: (-r["rounds"], r["map"]))
        assert sum(r["rounds"] for r in meta) == get_overview(str(syn_db))["teamRounds"]
        for row in meta:
            ci = row["opRateCI"]
            assert ci == wilson_interval(row["opRounds"], row["rounds"]).to_dict()
            assert 0.0 <= ci["low"] <= ci["rate"] <= ci["high"] <= 1.0

    def test_export_demo_bundle_clean(self, tmp_path):
        out = tmp_path / "bundle.json"
        info = export_static_demo_bundle(out)
        assert info["bytes"] > 10_000
        data = json.loads(out.read_text(encoding="utf-8"))
        assert data["isSyntheticDemo"] is True
        assert len(data["teams"]) == 5
        assert data["notice"] == "Zero-login synthetic league preview. Zero GRID match data is bundled."
        assert set(data["mapPools"]) == {team["teamId"] for team in data["teams"]} | {
            "SYN-VPR|SYN-C9", "SYN-KRN|SYN-C9", "SYN-AUR|SYN-GC",
            "SYN-C9|SYN-VPR", "SYN-C9|SYN-KRN", "SYN-GC|SYN-AUR",
        }
        for key, pool in data["mapPools"].items():
            team, _, opponent = key.partition("|")
            assert pool["team"]["teamId"] == team
            assert (pool["vsTeam"]["teamId"] if pool["vsTeam"] else "") == opponent

    def test_timeout_buckets_and_execute_stress_test(self, syn_db):
        maps = list_team_maps(str(syn_db), "SYN-C9")
        mkey = maps[0]["map"]
        rep = build_team_map_report(str(syn_db), "SYN-C9", mkey, side="defender")

        buckets = rep["timeoutBuckets"]
        expected_keys = {"all", "full_buy", "half_force", "eco", "pistol", "post_loss", "post_win", "late_clutch", "op_saved_prev"}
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
        assert "does not predict round outcomes" in hot_res["honestyNote"]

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
        assert sum(s["rounds"] for s in rep_json["seriesTimeline"]) == rep_json["sample"]["roundsCount"]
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


def test_newcombe_difference():
    assert newcombe_diff_interval(80, 100, 60, 100) == {"diff": 0.2, "low": 0.0731, "high": 0.3185}
    assert newcombe_diff_interval(60, 100, 80, 100) == {"diff": -0.2, "low": -0.3185, "high": -0.0731}
    assert newcombe_diff_interval(0, 100, 100, 100)["low"] == -1.0
    assert newcombe_diff_interval(100, 100, 0, 100)["high"] == 1.0
    assert newcombe_diff_interval(5, 10, 5, 10)["low"] < 0 < newcombe_diff_interval(5, 10, 5, 10)["high"]
    for samples in ((0, 0, 5, 10), (5, 10, 0, 0), (0, 0, 0, 0)):
        assert newcombe_diff_interval(*samples) == {"diff": 0.0, "low": -1.0, "high": 1.0}


def test_walk_forward_uses_distinct_actual_labels_and_only_prior_universe():
    series = [("S1", ["A", "B", "C", "D"]), ("S2", ["A", "A", "C", "E"]), ("S3", ["Future"])]
    partial = walk_forward_repeatability(series[:2], min_prior_series=1)
    assert partial["randomTop2Baseline"] == 0.8333  # 1 - C(2, 2) / C(4, 2)
    full = walk_forward_repeatability(series, min_prior_series=1)
    assert full["top2Rate"] == 0.5
    assert full["randomTop2Baseline"] == 0.4167  # Second fold has no seen labels.
    assert full["liftVsRandom"] == 0.0833
    single = walk_forward_repeatability([("S1", ["Z"]), ("S2", ["Z"])], min_prior_series=1)
    assert single["randomTop2Baseline"] == 1.0


@pytest.fixture
def small_db(tmp_path):
    path = str(tmp_path / "tactics.sqlite")
    with sqlite3.connect(path) as conn:
        conn.executescript(SCHEMA_SQL)
        conn.executemany(
            "INSERT INTO teams (team_id, name, series_count, circuit) VALUES (?, ?, 0, 'Test')",
            [("A", "Team A"), ("B", "Team B")],
        )
    return path


def insert_sniper(conn, series, game, stamp, rnd, callout, *, team="A", side="defender",
                  xy=(3100.0, -4684.0), player="Rook", weapon="operator", died=0, paired=None):
    conn.execute(
        """
        INSERT INTO sniper_rounds (
            series_id, game_id, map, scheduled_start, round_num, team_id, opponent_id, side,
            player_id, player_name, agent, weapon, loadout_value, money_left, team_avg_loadout,
            freeze_x, freeze_y, freeze_callout, sniper_kills, first_kill_by_sniper,
            first_death_by_sniper, died, round_won, paired_utils_json
        ) VALUES (?, ?, 'haven', ?, ?, ?, 'OPP', ?, ?, ?, 'jett', ?, 5000, 0, 4000,
                  ?, ?, ?, 0, 0, 0, ?, 0, ?)
        """,
        (series, game, stamp, rnd, team, side, player, player, weapon, *xy, callout, died,
         json.dumps(paired or [])),
    )


def insert_cast(conn, series, game, stamp, rnd, callout, *, team="A", side="defender",
                map_key="haven", xy=(3100.0, -4684.0), won=0, has_op=0, player="p", view=(1.0, 0.0)):
    conn.execute(
        """
        INSERT INTO ability_casts (
            series_id, game_id, map, scheduled_start, round_num, team_id, side, player_id,
            player_name, agent, ability, category, t_round, x, y, z, vx, vy, vz, callout,
            super_region, team_has_op, round_won
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'P', 'sova', 'recon-bolt', 'recon',
                  6, ?, ?, 0, ?, ?, 0, ?, 'A', ?, ?)
        """,
        (series, game, map_key, stamp, rnd, team, side, player, *xy, *view, callout, has_op, won),
    )


def insert_round(conn, game, rnd, side, won, *, series="S", stamp="2026-01-01T00:00:00Z",
                 team="A", map_key="haven", has_op=0):
    conn.execute(
        """
        INSERT INTO rounds (
            series_id, game_id, map, scheduled_start, round_num, team_id, opponent_id, side,
            won, avg_loadout, team_money, econ_tier, has_operator, has_outlaw, has_marshal
        ) VALUES (?, ?, ?, ?, ?, ?, 'OPP', ?, ?, 4000, 0, 'full_buy', ?, 0, 0)
        """,
        (series, game, map_key, stamp, rnd, team, side, won, has_op),
    )


def test_map_meta_uses_only_prior_timestamps_on_same_map_and_side(small_db):
    with sqlite3.connect(small_db) as conn:
        for series, stamp, callout, team, side, count in (
            ("A1", "2026-01-01T00:00:00Z", "Own", "A", "defender", 1),
            ("A2", "2026-01-02T00:00:00Z", "Own", "A", "defender", 1),
            ("B1", "2026-01-02T00:00:00Z", "Meta1", "B", "defender", 4),
            ("B1", "2026-01-02T00:00:00Z", "Meta2", "B", "defender", 4),
            ("A3", "2026-01-03T00:00:00Z", "Own", "A", "defender", 1),
            ("B2", "2026-01-03T01:00:00+01:00", "Own", "B", "defender", 15),
            ("B3", "2026-01-02T00:00:00Z", "Own", "B", "attacker", 15),
        ):
            for rnd in range(count):
                insert_sniper(conn, series, series, stamp, rnd, callout, team=team, side=side)
                insert_cast(conn, series, series, stamp, rnd, callout, team=team, side=side)
        for rnd in range(15):
            insert_cast(conn, "OtherMap", "OtherMap", "2026-01-02T00:00:00Z", rnd, "Own", map_key="split")
    keys = ("operatorSpotRepeatability", "openingUtilityRepeatability")
    benchmark = compute_league_benchmark(small_db)
    for cohort in (benchmark[k] for k in keys):
        assert cohort["evaluatedNextSeries"] == 1
        assert cohort["top2Wilson"]["rate"] == 1.0
        assert cohort["mapMetaTop2Baseline"] == 0.0
        assert cohort["liftVsMapMeta"] == 1.0

    with sqlite3.connect(small_db) as conn:
        for table in ("sniper_rounds", "ability_casts"):
            conn.execute(f"UPDATE {table} SET scheduled_start = '2026-01-02T20:00:00Z' WHERE series_id = 'B2'")
    benchmark = compute_league_benchmark(small_db)
    for cohort in (benchmark[k] for k in keys):
        assert cohort["mapMetaTop2Baseline"] == 1.0
        assert cohort["liftVsMapMeta"] == 0.0


def test_timeout_momentum_comes_from_adjacent_rounds_before_side_filter(small_db):
    stamp = "2026-01-01T00:00:00Z"
    with sqlite3.connect(small_db) as conn:
        for rnd, side, won in [
            (10, "defender", 1), (11, "attacker", 0), (12, "defender", 0),
            (13, "attacker", 1), (15, "attacker", 1), (24, "attacker", 0),
            (25, "attacker", 1), (26, "attacker", 1),
        ]:
            insert_round(conn, "G", rnd, side, won)
        insert_round(conn, "G2", 2, "attacker", 0)
        for rnd in (10, 12, 24, 25):
            insert_sniper(conn, "S", "G", stamp, rnd, "A", side="defender" if rnd <= 12 else "attacker", died=rnd == 25)
        insert_sniper(conn, "S", "G", stamp, 25, "A", side="attacker", weapon="outlaw")
    buckets = build_team_map_report(small_db, "A", "haven", "attacker")["timeoutBuckets"]
    assert buckets["post_loss"]["rounds"] == 0
    assert buckets["post_win"]["rounds"] == 2
    assert buckets["post_win"]["winCI"]["k"] == 1
    assert buckets["op_saved_prev"]["rounds"] == 1
    assert buckets["op_saved_prev"]["winCI"]["k"] == 0
    both = build_team_map_report(small_db, "A", "haven", "both")["timeoutBuckets"]
    assert both["post_loss"]["rounds"] == 1
    assert both["op_saved_prev"]["rounds"] == 1


def test_spot_holders_sync_links_and_utility_cluster_rounds(small_db):
    stamp = "2026-01-01T00:00:00Z"
    primary = (3100.0, -4684.0)
    secondary = (-1500.0, 2000.0)
    first_callout = nearest_callout("haven", *primary)[0]
    second_callout = nearest_callout("haven", *secondary)[0]
    assert first_callout != second_callout
    sync = {"agent": "sova", "ability": "recon-bolt", "callout": "Sync", "t": 6, "x": 0, "y": 0, "vx": 1, "vy": 0}
    with sqlite3.connect(small_db) as conn:
        for rnd, player in enumerate(("One", "One", "One", "Two", "Two", "Three", "Four"), 1):
            insert_sniper(conn, "S", "G", stamp, rnd, first_callout, xy=primary, player=player)
        for rnd in (8, 9):
            insert_sniper(conn, "S", "G", stamp, rnd, second_callout, xy=secondary, paired=[sync])
        for rnd in (10, 11):
            insert_sniper(conn, "S", "G", stamp, rnd, "Recorded fallback", xy=secondary,
                          paired=[{**sync, "callout": "Fallback"}])
        # Both clusters carry the same source callout. Round 1 is shared by two different games.
        for game, rnd, xy, won, op in [
            ("G", 1, primary, 1, 1), ("G", 1, primary, 1, 1), ("G2", 1, primary, 0, 0),
            ("G", 2, secondary, 0, 0), ("G", 3, secondary, 0, 0),
        ]:
            insert_cast(conn, "S", game, stamp, rnd, first_callout, xy=xy, won=won, has_op=op)
    result = build_team_map_report(small_db, "A", "haven")
    first, second = result["operatorSpots"]
    assert first["holders"] == [
        {"player": "One", "agent": "jett", "count": 3},
        {"player": "Two", "agent": "jett", "count": 2},
        {"player": "Three", "agent": "jett", "count": 1},
    ]
    linked, fallback = result["pairedUtilitySyncs"]
    assert linked["linkedOpCallout"] == second_callout
    assert linked["linkedOpUv"] == [second["u"], second["v"]]
    assert fallback["linkedOpCallout"] == "Recorded fallback"
    assert fallback["linkedOpUv"] == list(world_to_uv("haven", *secondary))
    first_util, second_util = result["utilitySpots"]
    assert (first_util["count"], first_util["roundWinRate"], first_util["opPairedCount"]) == (3, 0.5, 1)
    assert first_util["roundWinCI"]["n"] == 2
    assert (second_util["roundWinRate"], second_util["opPairedCount"]) == (0.0, 0)


def test_dominant_sightline_groups_recorded_directions_only():
    def aim(deg, source="cast", series="S1"):
        return {"dx": math.cos(math.radians(deg)), "dy": math.sin(math.radians(deg)), "source": source, "seriesId": series}

    assert dominant_sightline([]) is None
    assert dominant_sightline([aim(10)]) is None
    assert dominant_sightline([aim(0), aim(90), aim(180)]) is None

    line = dominant_sightline([aim(0), aim(12, "kill", "S2"), aim(24), aim(150)])
    assert (line["n"], line["total"], line["kills"], line["casts"], line["seriesCount"]) == (3, 4, 1, 2, 2)
    assert math.degrees(line["heading"]) == pytest.approx(12.0)
    assert line["halfAngleDeg"] == 12.0

    wrapped = dominant_sightline([aim(176), aim(-176)])
    assert wrapped["n"] == 2 and wrapped["halfAngleDeg"] == 5.0
    assert abs(math.degrees(wrapped["heading"])) % 360 == pytest.approx(180.0)


def test_perch_sightline_uses_only_holder_casts_and_own_operator_kills(small_db):
    stamp = "2026-01-01T00:00:00Z"
    x, y = 3100.0, -4684.0

    def kill(dx, dy, *, t=9.0, weapon="operator", team="A"):
        return {"t": t, "kind": "kill", "teamId": team, "weapon": weapon, "kx": x, "ky": y, "vx": x + dx, "vy": y + dy}

    with sqlite3.connect(small_db) as conn:
        for rnd in (1, 2, 3):
            insert_sniper(conn, "S", "G", stamp, rnd, "Perch", xy=(x, y))
        for rnd, player, deg in ((1, "Rook", 0), (2, "Rook", 10), (3, "Teammate", 90)):
            insert_cast(conn, "S", "G", stamp, rnd, "Perch", xy=(x, y), player=player,
                        view=(math.cos(math.radians(deg)), math.sin(math.radians(deg))))
        events = [
            kill(1000, 100),
            kill(0, 1000, t=80.0),
            kill(0, 1000, weapon="vandal"),
            kill(0, 1000, team="B"),
        ]
        conn.execute(
            "INSERT INTO round_replays (series_id, game_id, map, round_num, team_id, opponent_id, side,"
            " has_operator, summary, events_json) VALUES ('S','G','haven',3,'A','B','defender',1,'R3',?)",
            (json.dumps(events),),
        )

    (spot,) = build_team_map_report(small_db, "A", "haven")["operatorSpots"]
    line = spot["sightline"]
    assert (line["n"], line["total"], line["kills"], line["casts"], line["seriesCount"]) == (3, 3, 1, 2, 1)
    assert line["halfAngleDeg"] == 5.0
    expected = view_to_uv_delta("haven", math.cos(math.radians(5)), math.sin(math.radians(5)), length_cm=1500.0)
    assert (line["du"], line["dv"]) == pytest.approx(expected, abs=1e-4)


def test_golden_stress_test():
    fixture = json.loads(pathlib.Path(__file__).with_name("golden_stress_test.json").read_text(encoding="utf-8"))
    for case in (fixture, fixture["floorCase"], fixture["sightlineCase"]):
        result = evaluate_execute_plan(case["report"], case["waypointsUv"], case["executePaceSec"])
        expected = case["expected"]
        for key in ("safetyScore", "verdict", "penaltyFormula"):
            assert result[key] == expected[key]
        assert result["exposureIndex"] == 100 - expected["safetyScore"]
        assert [h["segmentIndex"] for h in result["hazards"]] == expected["segmentIndices"]
        assert all(type(h["penalty"]) is int for h in result["hazards"])
        # Every field, string for string, is the result web/src/api.test.ts holds TypeScript to.
        assert result == case["result"]


COUNTER_GOLDEN = json.loads(pathlib.Path(__file__).with_name("golden_counter_utility.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", COUNTER_GOLDEN["cases"], ids=lambda case: case["name"])
def test_golden_counter_utility(case):
    report = COUNTER_GOLDEN["reports"][case["report"]]
    route = COUNTER_GOLDEN["waypointsUv"]
    pace = case["executePaceSec"]
    result = evaluate_execute_plan(report, route, pace, case["counters"])
    assert result == case["result"]
    if "mitigation" in result:
        m = result["mitigation"]
        assert m["credit"] == sum(c["wedgeCredit"] + c["zoneCredit"] for c in m["counters"])
        assert m["rawPenalty"] - m["credit"] == m["finalPenalty"] == sum(h["penalty"] for h in result["hazards"])
        assert [h["title"] for h in result["hazards"]] == [
            h["title"] for h in evaluate_execute_plan(report, route, pace)["hazards"]
        ]


def test_stress_api_scores_counters_and_enforces_two_slots(monkeypatch):
    import engine.api as api

    case = COUNTER_GOLDEN["cases"][0]
    monkeypatch.setattr(api, "build_team_map_report", lambda *args, **kwargs: COUNTER_GOLDEN["reports"][case["report"]])
    client = TestClient(api.app)
    payload = {
        "team_id": "SYN-TEST", "map": "haven", "execute_pace_sec": case["executePaceSec"],
        "waypoints_uv": COUNTER_GOLDEN["waypointsUv"], "counter_utilities": case["counters"],
    }
    response = client.post("/api/stress-test", json=payload)
    assert response.status_code == 200
    assert response.json() == case["result"]
    assert client.post("/api/stress-test", json={**payload, "counter_utilities": case["counters"] * 3}).status_code == 422
    assert client.post("/api/stress-test", json={**payload, "counter_utilities": case["counters"] * 2}).status_code == 400
    invalid_perch = {**case["counters"][0], "perchIndex": 42}
    assert client.post("/api/stress-test", json={**payload, "counter_utilities": [invalid_perch]}).status_code == 400


def test_penalty_formula_is_true_arithmetic_on_both_sides_of_the_floor():
    assert safety_formula(0) == "100 − 0 = 100"
    assert safety_formula(42) == "100 − 42 = 58"
    # 95 lands exactly on the floor without using it; from 96 the floor applies and says so.
    assert safety_formula(95) == "100 − 95 = 5"
    assert safety_formula(96) == "max(5, 100 − 96) = 5 (floor 5)"
    assert safety_formula(104) == "max(5, 100 − 104) = 5 (floor 5)"


def test_stress_test_counts_only_top_eight_and_handles_insufficient_sample():
    setup = {
        "u": 0.5, "v": 0.5, "du": 0, "dv": 0, "count": 2, "seriesCount": 1,
        "agent": "cypher", "ability": "trapwire", "abilityLabel": "Trapwire",
        "medianT": 6, "isPlaceable": True,
    }
    report = {
        "sample": {"roundsCount": 3},
        "utilitySpots": [{**setup, "callout": name} for name in reversed("ABCDEFGHIJ")],
    }
    route = [(0.0, 0.5), (1.0, 0.5)]
    result = evaluate_execute_plan(report, route)
    assert result["totalHazardsFound"] == 10 and result["hazardsCount"] == 8
    assert [h["callout"] for h in result["hazards"]] == list("ABCDEFGH")
    assert result["safetyScore"] == 36 and result["exposureIndex"] == 64
    assert result["penaltyFormula"] == "100 − 64 = 36"
    assert result["verdictLabel"] == "High historical Op & setup exposure"
    clean = evaluate_execute_plan({"sample": {"roundsCount": 3}}, route)
    assert clean["penaltyFormula"] == "100 − 0 = 100"
    assert clean["verdictLabel"] == "Low historical exposure"
    for sample in ({}, {"roundsCount": 2}):
        thin = evaluate_execute_plan({**report, "sample": sample}, route)
        assert thin["verdict"] == "INSUFFICIENT_DATA"
        assert thin["safetyScore"] is thin["exposureIndex"] is None
        assert thin["hazards"] == thin["preClearChecklist"] == []
        assert thin["hazardsCount"] == thin["totalHazardsFound"] == 0
        assert thin["penaltyFormula"] == "Insufficient sample (n < 3)"


def test_build_map_pool_grouped_summaries_and_signals(small_db, monkeypatch):
    def forbid_clustering(*args, **kwargs):
        pytest.fail("Map pool must use grouped data instead of spatial clustering")

    monkeypatch.setattr("engine.analytics.cluster_spatial_points", forbid_clustering)
    with sqlite3.connect(small_db) as conn:
        for map_key, games_a, games_b, wins_a, wins_b, month in (
            ("haven", 3, 3, 10, 0, "01"),
            ("ascent", 3, 3, 0, 10, "02"),
            ("pearl", 3, 3, 5, 5, "06"),
            ("split", 3, 2, 10, 0, "06"),
        ):
            for team, games, wins in (("A", games_a, wins_a), ("B", games_b, wins_b)):
                for index in range(games):
                    gid = f"{map_key}-{team}-{index}"
                    stamp = f"2026-{month}-0{index + 1}T00:00:00Z"
                    conn.execute(
                        "INSERT INTO series_index VALUES (?, 'Test', NULL, ?, ?, ?, 'OPP', 'Opp', 1, 0)",
                        (gid, stamp, team, team),
                    )
                    conn.execute(
                        "INSERT INTO games VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 'OPP', 'Opp', ?)",
                        (gid, gid, map_key, f"patch-{index % 2}", team if wins >= 5 else "OPP",
                         team, team, wins, 10 - wins),
                    )
                    for rnd in range(1, 11):
                        insert_round(conn, gid, rnd, "defender" if rnd <= 5 else "attacker", rnd <= wins,
                                     series=gid, stamp=stamp, team=team, map_key=map_key,
                                     has_op=int(map_key == "haven" and rnd == 2))
                    if team == "A" and map_key == "haven":
                        insert_sniper(conn, gid, gid, stamp, 2, "A Long")

    pool = build_map_pool(small_db, "A", "B")
    assert pool["team"]["teamId"] == "A" and pool["vsTeam"]["teamId"] == "B"
    assert pool["seriesWindow"] == {"first": "2026-01-01T00:00:00Z", "last": "2026-06-03T00:00:00Z", "series": 12}
    assert pool["honesty"] == "Maps played, not veto picks. GRID draft actions are not ingested."
    maps = {m["map"]: m for m in pool["maps"]}
    assert {key: row["vs"]["signal"] for key, row in maps.items()} == {
        "haven": "FAVOURED", "ascent": "UNFAVOURED", "pearl": "NO_SIGNAL", "split": "THIN_SAMPLE",
    }
    haven = maps["haven"]
    assert haven["games"] == haven["series"] == 3
    assert haven["patches"] == ["patch-0", "patch-1"]
    assert haven["lastPlayed"] == "2026-01-03T00:00:00Z"
    assert haven["mapWinCI"] == wilson_interval(3, 3).to_dict()
    assert haven["stale"] and not maps["pearl"]["stale"]
    assert haven["vs"]["ourGames"] == 3
    assert haven["vs"]["roundWinDiffCI"] == newcombe_diff_interval(30, 30, 0, 30)
    assert haven["vs"]["ourRoundWinCI"] == wilson_interval(30, 30).to_dict()
    assert haven["sides"]["defender"] == {
        "rounds": 15, "roundWinCI": wilson_interval(15, 15).to_dict(),
        "opRateCI": wilson_interval(3, 15).to_dict(), "opOnFullBuyRate": 0.2,
        "topHolder": {"player": "Rook", "agent": "jett", "rounds": 3},
        "topOpCallout": {"callout": "A Long", "count": 3, "seriesCount": 3},
        "opWalkForward": {"top2Hits": 1, "evaluatedSeries": 1, "top2Rate": 1.0},
        "confidence": "HIGH",
    }
    assert haven["sides"]["attacker"]["topHolder"] is None
    assert haven["sides"]["attacker"]["opWalkForward"] is None
    standalone = build_map_pool(small_db, "A")
    assert standalone["vsTeam"] is None and all(m["vs"] is None for m in standalone["maps"])


def test_map_pool_api_no_store_and_loopback_cors(syn_db, monkeypatch):
    import engine.api as api

    monkeypatch.setattr(api, "resolve_db_path", lambda: str(syn_db))
    client = TestClient(api.app)
    params = {"team_id": "SYN-C9", "vs_team_id": "SYN-VPR"}
    for origin in ("http://127.0.0.1:8090", "http://localhost:8090", "http://127.0.0.1:5173", "http://localhost:5173"):
        response = client.get("/api/map-pool", params=params, headers={"Origin": origin})
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
        assert response.headers["cache-control"] == "no-store"
        assert response.json() == build_map_pool(str(syn_db), "SYN-C9", "SYN-VPR")
    blocked = client.options("/api/map-pool", headers={
        "Origin": "https://untrusted.example", "Access-Control-Request-Method": "GET",
    })
    assert blocked.status_code == 400
    assert "access-control-allow-origin" not in blocked.headers
    assert blocked.headers["cache-control"] == "no-store"
    for bad_params in ({"team_id": "UNKNOWN"}, {**params, "vs_team_id": "UNKNOWN"}):
        response = client.get("/api/map-pool", params=bad_params)
        assert response.status_code == 404
        assert response.headers["cache-control"] == "no-store"
    assert client.get("/openapi.json").json()["info"]["version"] == "1.7.0"


@pytest.mark.parametrize("coordinate", ["NaN", "Infinity", "-Infinity", -0.01, 1.01])
def test_stress_api_validates_waypoints_before_loading_report(monkeypatch, coordinate):
    import engine.api as api

    def forbid_report(*args, **kwargs):
        pytest.fail("Invalid coordinates must be rejected before loading any report")

    monkeypatch.setattr(api, "build_team_map_report", forbid_report)
    response = TestClient(api.app).post(
        "/api/stress-test",
        json={"team_id": "UNKNOWN", "map": "haven", "waypoints_uv": [[coordinate, 0], [1, 1]]},
    )
    assert response.status_code == 400
    assert response.headers["cache-control"] == "no-store"


def test_export_guard_rejects_real_team_id(tmp_path, monkeypatch):
    monkeypatch.setattr("engine.export_demo.get_overview", lambda _: {"teamId": "79"})
    path = tmp_path / "rejected.json"
    with pytest.raises(RuntimeError, match="forbidden real token"):
        export_static_demo_bundle(path)
    assert not path.exists()


# ---------------- v0.9: flagship walk-forward, sightlines and replay flags in the synthetic league ----------------


@pytest.fixture(scope="module")
def demo_db(tmp_path_factory) -> str:
    """The exact league the public demo is exported from (default seed)."""
    path = tmp_path_factory.mktemp("demo") / "league.sqlite"
    build_synthetic_db(path)
    return str(path)


def test_flagship_primary_maps_have_four_chronological_series(demo_db):
    with sqlite3.connect(demo_db) as conn:
        for team, map_key, side in FLAGSHIP_HABITS:
            rows = conn.execute(
                """
                SELECT series_id, MIN(scheduled_start), SUM(has_operator) FROM rounds
                WHERE team_id = ? AND map = ? AND side = ?
                GROUP BY series_id ORDER BY MIN(scheduled_start)
                """,
                (team, map_key, side),
            ).fetchall()
            assert len(rows) == 4, (team, map_key, side)
            assert len({stamp for _, stamp, _ in rows}) == 4
            assert [sid for sid, _, _ in rows] == sorted(sid for sid, _, _ in rows)
            assert [ops for _, _, ops in rows] == list(FLAGSHIP_HABITS[(team, map_key, side)]["buys"])


def test_flagship_walk_forward_misses_only_on_a_change_of_look(demo_db):
    op_hits, util_hits = [], []
    for (team, map_key, side), habit in FLAGSHIP_HABITS.items():
        report = build_team_map_report(demo_db, team, map_key, side)
        op = report["validation"]["operatorWalkForward"]
        util = report["validation"]["utilityWalkForward"]
        # Four series: the first two only train, the last two are predicted.
        assert (op["evaluatedSeries"], util["evaluatedSeries"]) == (2, 2), (team, map_key, side)
        assert op["top2Hits"] == 2 - (habit.get("rotate") in (2, 3)), (team, map_key, side)
        assert util["top2Hits"] == 2 - (habit.get("reset") in (2, 3)), (team, map_key, side)
        for wf in (op, util):
            assert wf["top2Wilson"] == wilson_interval(wf["top2Hits"], 2).to_dict()
            assert 0.0 < wf["randomTop2Baseline"] < 1.0
        op_hits.append(op["top2Hits"])
        util_hits.append(util["top2Hits"])
    assert {1, 2} == set(op_hits) == set(util_hits)


def test_walk_forward_scores_each_series_from_earlier_series_only(demo_db):
    """Recompute the Scout/Dossier score by hand, training strictly on the series before each test."""
    with sqlite3.connect(demo_db) as conn:
        rows = conn.execute(
            """
            SELECT series_id, COALESCE(first_action_callout, freeze_callout) FROM sniper_rounds
            WHERE team_id = 'SYN-AUR' AND map = 'lotus' AND side = 'defender' AND weapon = 'operator'
            ORDER BY scheduled_start, series_id, round_num
            """
        ).fetchall()
    series = {}
    for sid, callout in rows:
        series.setdefault(sid, []).append(callout)
    ordered = list(series.values())
    hits = []
    for index in range(2, len(ordered)):
        prior = Counter(label for labels in ordered[:index] for label in labels)
        top2 = sorted(prior, key=lambda label: (-prior[label], label))[:2]
        hits.append(bool(set(ordered[index]) & set(top2)))
    report = build_team_map_report(demo_db, "SYN-AUR", "lotus", "defender")
    wf = report["validation"]["operatorWalkForward"]
    assert (wf["top2Hits"], wf["evaluatedSeries"]) == (sum(hits), len(hits)) == (1, 2)
    # The rotation in the third series is the miss; the fourth returns to a spot seen before.
    assert hits == [False, True]


def test_utility_walk_forward_lists_each_series_once(small_db):
    """A late cast recorded ahead of the opening casts must not enter a series into its own training set."""
    with sqlite3.connect(small_db) as conn:
        for day, series in enumerate(("S1", "S2", "S3"), 1):
            for t_round, callout in ((25.0, "Late"), (6.0, f"Spot{day}")):
                insert_cast(conn, series, series, f"2026-01-0{day}T00:00:00Z", 1, callout)
                conn.execute("UPDATE ability_casts SET t_round = ? WHERE id = last_insert_rowid()", (t_round,))
    wf = build_team_map_report(small_db, "A", "haven")["validation"]["utilityWalkForward"]
    # Three series that never repeat an opening spot: one test, no hit.
    assert (wf["evaluatedSeries"], wf["top2Hits"]) == (1, 0)


@pytest.mark.parametrize("team,map_key", [("SYN-AUR", "lotus"), ("SYN-KRN", "pearl")])
def test_showcase_maps_have_operator_wedges_on_both_sides(demo_db, team, map_key):
    maps = list_team_maps(demo_db, team)
    assert max(maps, key=lambda m: (m["games"], m["opRounds"]))["map"] == map_key
    for side in ("defender", "attacker"):
        spots = build_team_map_report(demo_db, team, map_key, side)["operatorSpots"]
        assert spots[0]["sightline"] is not None, side


def test_replay_op_flag_matches_the_recorded_buy(demo_db):
    with sqlite3.connect(demo_db) as conn:
        total, mismatched = conn.execute(
            """
            SELECT COUNT(*), SUM(p.has_operator != r.has_operator) FROM round_replays p
            JOIN rounds r USING (game_id, round_num, team_id)
            """
        ).fetchone()
    assert total > 0 and mismatched == 0


def test_flagship_scripting_leaves_other_squads_untouched(demo_db, tmp_path, monkeypatch):
    def other_rows(path):
        with sqlite3.connect(path) as conn:
            return [
                conn.execute(
                    f"SELECT {columns} FROM {table} WHERE team_id NOT IN ('SYN-AUR', 'SYN-KRN') ORDER BY id"
                ).fetchall()
                for table, columns in (
                    ("rounds", "series_id, map, round_num, team_id, won, avg_loadout, has_operator"),
                    ("sniper_rounds", "series_id, map, round_num, team_id, freeze_x, freeze_y"),
                    ("ability_casts", "series_id, map, round_num, team_id, ability, t_round, x, y, vx, vy"),
                )
            ]

    scripted = other_rows(demo_db)
    monkeypatch.setattr("engine.synthetic.FLAGSHIP_HABITS", {})
    unscripted_db = tmp_path / "unscripted.sqlite"
    build_synthetic_db(unscripted_db)
    assert other_rows(unscripted_db) == scripted


# ---------------- v1.0: series timeline behind the replay tags and the early-vs-recent read ----------------

BUNDLE_PATH = pathlib.Path(__file__).resolve().parent.parent / "web" / "src" / "data" / "synthetic-bundle.json"


def demo_map_sides(db):
    for team in list_teams(db):
        for row in list_team_maps(db, team["teamId"]):
            for side in ("defender", "attacker"):
                yield team["teamId"], row["map"], side


def test_series_timeline_is_chronological_and_adds_up_on_every_demo_map_side(demo_db):
    splittable = 0
    with sqlite3.connect(demo_db) as conn:
        for team, map_key, side in demo_map_sides(demo_db):
            report = build_team_map_report(demo_db, team, map_key, side)
            timeline = report["seriesTimeline"]
            recorded = conn.execute(
                "SELECT series_id, substr(MIN(scheduled_start), 1, 10), COUNT(*), SUM(has_operator) FROM rounds"
                " WHERE team_id = ? AND map = ? AND side = ?"
                " GROUP BY series_id ORDER BY MIN(scheduled_start), series_id",
                (team, map_key, side),
            ).fetchall()
            assert [(s["seriesId"], s["date"], s["rounds"], s["opRounds"]) for s in timeline] == recorded
            assert len(timeline) == report["sample"]["seriesCount"]
            perches, spots = Counter(), Counter()
            for series in timeline:
                for perch in series["perches"]:
                    perches[perch["callout"]] += perch["count"]
                assert sum(p["count"] for p in series["perches"]) <= series["sniperRounds"]
            for spot in report["operatorSpots"]:
                spots[spot["callout"]] += spot["count"]
            assert perches == spots, (team, map_key, side)
            splittable += len(timeline) >= 4
    assert splittable == 18


def test_series_timeline_orders_by_date_and_follows_the_clustering_pool(small_db):
    perch = nearest_callout("haven", 3100.0, -4684.0)[0]
    # The later series sorts first by id, so only the date can order them.
    weeks = (("Z", "2026-01-01T00:00:00Z"), ("M", "2026-01-08T00:00:00Z"))
    with sqlite3.connect(small_db) as conn:
        for series, stamp in weeks:
            weapons = ("operator", "outlaw", "outlaw") if series == "Z" else ("operator",)
            for rnd, weapon in enumerate(weapons, 1):
                insert_round(conn, series, rnd, "defender", 1, series=series, stamp=stamp,
                             has_op=int(weapon == "operator"))
                insert_sniper(conn, series, series, stamp, rnd, perch, weapon=weapon)
    timeline = build_team_map_report(small_db, "A", "haven")["seriesTimeline"]
    # Two Operator rounds: the perches pool every sniper buy.
    assert timeline == [
        {"seriesId": "Z", "date": "2026-01-01", "rounds": 3, "opRounds": 1, "sniperRounds": 3,
         "perches": [{"callout": perch, "count": 3}]},
        {"seriesId": "M", "date": "2026-01-08", "rounds": 1, "opRounds": 1, "sniperRounds": 1,
         "perches": [{"callout": perch, "count": 1}]},
    ]
    with sqlite3.connect(small_db) as conn:
        insert_round(conn, "M", 2, "defender", 1, series="M", stamp=weeks[1][1], has_op=1)
        insert_sniper(conn, "M", "M", weeks[1][1], 2, perch)
    timeline = build_team_map_report(small_db, "A", "haven")["seriesTimeline"]
    # A third Operator round: Outlaw buys leave the pool.
    assert [(s["sniperRounds"], s["perches"][0]["count"]) for s in timeline] == [(1, 1), (2, 2)]


def test_replay_labels_are_unique_on_every_demo_team_map_and_side(demo_db):
    """A label is series tag + round + opponent (web/src/lib/seriesTags.ts), so (tag, round) must not repeat."""
    bundle = json.loads(BUNDLE_PATH.read_text(encoding="utf-8"))["reports"]
    built = {f"{t}|{m}|{s}": build_team_map_report(demo_db, t, m, s) for t, m, s in demo_map_sides(demo_db)}
    assert set(built) == set(bundle) and len(bundle) == 54
    collisions = 0
    # `built` holds every stored replay (the live API); the bundle holds the public demo's trimmed list.
    for key, report in (*built.items(), *bundle.items()):
        tags = {s["seriesId"]: f"S{i}" for i, s in enumerate(report["seriesTimeline"], 1)}
        tagged = [(tags[r["seriesId"]], r["roundNum"]) for r in report["replays"]]
        assert len(set(tagged)) == len(tagged), key
        untagged = {(r["roundNum"], r["opponent"], r["hasOperator"]) for r in report["replays"]}
        collisions += len(untagged) < len(report["replays"])
    assert collisions > 0
    assert all(bundle[key]["seriesTimeline"] == report["seriesTimeline"] for key, report in built.items())


# ---------------- v1.3: matched chance denominator and Op-sync anchor honesty ----------------


def test_benchmark_chance_is_weighted_by_the_same_held_out_series_as_the_hits(small_db, monkeypatch):
    # Team A has one held-out series and Team B has three, so cohort and series weighting disagree.
    cohorts = {"A": (["x"], ["y"], ["x"]), "B": (list("abcd"), list("efgh"), ["a"], ["e"], ["z"])}
    with sqlite3.connect(small_db) as conn:
        for team, series in cohorts.items():
            for day, labels in enumerate(series, 1):
                for rnd, callout in enumerate(labels, 1):
                    insert_sniper(conn, f"{team}{day}", f"{team}{day}", f"2026-01-0{day}T00:00:00Z", rnd, callout,
                                  team=team)
    result = compute_league_benchmark(small_db)["operatorSpotRepeatability"]
    # Held-out hits: A3, B3 of {A3, B3, B4, B5}. Chance per series: A3 1.0 (two labels, both picked),
    # B3 and B4 1 - C(7,2)/C(8,2) = 0.25, B5 0.0 (a label never seen before).
    assert (result["teamMapCohorts"], result["evaluatedNextSeries"]) == (2, 4)
    assert result["top2Wilson"] == wilson_interval(2, 4).to_dict()
    assert result["avgRandomTop2Baseline"] == 0.375 == (1.0 + 0.25 + 0.25 + 0.0) / 4
    assert result["liftVsRandom"] == 0.125
    # Averaging the two cohorts equally would give 0.5833 and turn the lift negative.
    assert result["avgRandomTop2Baseline"] != round((1.0 + (0.25 + 0.25 + 0.0) / 3) / 2, 4)

    # Identical weights: when each held-out series' chance equals its own hit (1 or 0), the pooled
    # chance can only equal the pooled hit rate if both count the same series the same number of times.
    def chance_equals_hit(series, **kwargs):
        return [replace(f, chance_top2=float(f.hit("team"))) for f in walk_forward_blend(series, **kwargs)]

    monkeypatch.setattr("engine.analytics.walk_forward_blend", chance_equals_hit)
    proof = compute_league_benchmark(small_db)["operatorSpotRepeatability"]
    assert proof["avgRandomTop2Baseline"] == proof["top2Wilson"]["rate"] == 0.5
    assert proof["liftVsRandom"] == 0.0


def test_extract_series_records_how_each_sniper_anchor_was_timed(tmp_path, monkeypatch):
    feed, supplement = tmp_path / "feed", tmp_path / "supplement"
    monkeypatch.setattr("engine.ingest.open_zst_text", lambda path: path.open(encoding="utf-8"))
    snipers = ("caster", "shooter", "idle")

    def freeze():
        return {
            "type": "round-ended-freezetime",
            "includesFullState": True,
            "seriesState": {"games": [{
                "id": "g", "map": {"name": "haven"}, "segments": [{"sequenceNumber": 4}],
                "teams": [
                    {"id": "home", "side": "defender", "players": [
                        *({"id": pid, "inventory": {"items": [{"id": "operator"}]}} for pid in snipers),
                        {"id": "mate"},
                    ]},
                    {"id": "away", "side": "attacker", "players": [{"id": "enemy"}]},
                ],
            }]},
        }

    def cast(event_id, pid):
        return {"type": "player-used-ability", "id": event_id, "actor": {"id": pid}, "target": {"id": "dart"}}

    def combat(kind, pid):
        here = {"state": {"game": {"position": {"x": 1, "y": 1}}}}
        return {"type": kind, "actor": {"id": pid, **here}, "target": {"id": "enemy", **here}}

    def envelope(seconds, *events):
        return json.dumps({"occurredAt": f"2026-01-01T00:00:{seconds:02d}Z", "seriesId": "s", "events": events})

    feed.write_text("\n".join([
        envelope(0, freeze()),
        envelope(5, cast("own", "caster")),
        envelope(8, cast("mate", "mate")),
        envelope(9, combat("player-damaged-player", "shooter")),
        envelope(30, combat("player-killed-player", "shooter")),
        envelope(40, {"type": "team-won-round", "actor": {"id": "home"}}),
    ]), encoding="utf-8")
    supplement.write_text("\n".join(json.dumps({
        "grid_event_id": event_id, "in_grid": True,
        "interpolated": {"position": {"x": 0, "y": 0}, "view": {"x": 1, "y": 0}},
    }) for event_id in ("own", "mate")), encoding="utf-8")

    rows = {r[8]: r for r in extract_series(feed, supplement, {"g"}, "", set())["snipers"]}
    timed = {pid: (rows[pid][18], rows[pid][22], anchor_source(rows[pid][22])) for pid in snipers}
    assert timed == {
        "caster": (5.0, "ability:dart", "cast"),
        # The first kill replaces the earlier damage time: contact, though not the first shot.
        "shooter": (30.0, "kill", "contact"),
        "idle": (None, None, "fallback"),
    }
    assert anchor_source("damage") == anchor_source("death") == "contact"
    # Each sniper pairs with teammates' casts only. The 30s kill anchor is past 22s, so no opening-window pair;
    # the idle sniper's 12s fallback reaches both casts.
    paired = {pid: [u["t"] for u in json.loads(rows[pid][29])] for pid in snipers}
    assert paired == {"caster": [8.0], "shooter": [], "idle": [8.0, 5.0]}


def test_op_sync_reports_never_present_cast_or_fallback_anchors_as_contact(small_db):
    stamp = "2026-01-01T00:00:00Z"
    tell = {"agent": "sova", "ability": "recon-bolt", "callout": "Sync", "t": 6, "x": 0, "y": 0, "vx": 1, "vy": 0}
    anchors = (("kill", 9.0), ("damage", 10.0), ("ability:updraft", 8.0), (None, None))
    with sqlite3.connect(small_db) as conn:
        for rnd, (kind, t) in enumerate(anchors, 1):
            insert_round(conn, "G", rnd, "defender", 1, stamp=stamp, has_op=1)
            insert_sniper(conn, "S", "G", stamp, rnd, "Perch", paired=[tell])
            conn.execute("UPDATE sniper_rounds SET first_action_kind = ?, first_action_t = ? WHERE id = last_insert_rowid()",
                         (kind, t))
    report = build_team_map_report(small_db, "A", "haven")
    mix = {"contact": 2, "cast": 1, "fallback": 1}
    (spot,), (sync,) = report["operatorSpots"], report["pairedUtilitySyncs"]
    assert spot["anchors"] == sync["anchors"] == mix
    cards = {c["tag"]: c for c in report["counterCards"]}
    for tag in ("OPERATOR COUNTER", "OP + UTILITY SYNC"):
        assert cards[tag]["anchorMix"] == mix
        assert "2/4 contact-timed · 1 cast-timed · 1 fallback" in cards[tag]["evidence"]
        assert "first contact" not in cards[tag]["evidence"] and "±6.5s" not in cards[tag]["evidence"]
    # The 6s cast is within 6.5s of the 9s, 10s, 8s and 12s (fallback) anchors.
    assert compute_sync_anchor_mix(small_db) == {"pairings": 4, **mix, "openingWindowOnly": 0}


def test_demo_league_anchor_mixes_add_up_and_include_cast_timed_pairs(demo_db):
    cast_timed = 0
    for team, map_key, side in demo_map_sides(demo_db):
        report = build_team_map_report(demo_db, team, map_key, side)
        for spot in report["operatorSpots"]:
            assert sum(spot["anchors"].values()) == spot["count"]
        for sync in report["pairedUtilitySyncs"]:
            assert sum(sync["anchors"].values()) == sync["count"]
            cast_timed += sync["anchors"]["cast"]
    assert cast_timed > 0


# ---------------- v1.4: Empirical-Bayes blend and scored aim wedges ----------------

SNIPER_TOKENS_SQL = """
    SELECT team_id, map, side, series_id, scheduled_start, COALESCE(first_action_callout, freeze_callout)
    FROM sniper_rounds WHERE weapon = 'operator'
"""
UTILITY_TOKENS_SQL = """
    SELECT team_id, map, side, series_id, scheduled_start, ability || '@' || callout
    FROM ability_casts WHERE t_round <= 20.0
"""


def league_records(db_path, sql):
    """The corpus benchmark's input: one record per team, map-side and series."""
    with sqlite3.connect(db_path) as conn:
        return _collect_series((*row, 1) for row in conn.execute(sql))


def record(team, series, day, labels):
    cohort = (team, "haven", "defender")
    return SeriesLabels(datetime(2026, 1, day, tzinfo=UTC), cohort, cohort[1:], series, Counter(labels))


def test_prior_strength_matches_a_hand_computed_buhlmann_straub_case():
    def history(*series):
        h = CohortHistory()
        for labels in series:
            h.add(Counter(labels))
        return h

    a, b = history("AB", "AA"), history("BB", "AB")
    # Within: (0.5 + 0.5) / 2 = 0.5. Between: (1.0 − 0.5) / 4 = 0.125. K = 4 earlier picks for half the weight.
    assert buhlmann_straub_k([a, b], a.counts + b.counts) == pytest.approx(4.0)
    # Teams that differ from each other and never vary between series: use the team alone.
    c, d = history("AA", "AA"), history("BB", "BB")
    assert buhlmann_straub_k([c, d], c.counts + d.counts) == 0.0
    # Teams that cannot be told apart, and a team with nobody to compare with: use the league alone.
    e, f = history("AB", "AB"), history("AB", "AB")
    assert math.isinf(buhlmann_straub_k([e, f], e.counts + f.counts))
    assert math.isinf(buhlmann_straub_k([a], a.counts))


def test_blend_weighs_team_history_against_the_league_by_the_estimated_strength():
    series = [
        record("A", "A1", 1, "xy"), record("A", "A2", 2, "xx"),
        record("B", "B1", 1, "yy"), record("B", "B2", 2, "xy"),
        record("A", "A3", 3, "y"),
    ]
    (fold,) = walk_forward_blend(series)
    assert (fold.series_id, fold.prior_strength, fold.team_weight) == ("A3", pytest.approx(4.0), pytest.approx(0.5))
    # x scores 0.5 × 3/4 + 0.5 × 4/8 = 0.625 and y 0.375.
    assert fold.blend_picks == ("x", "y") and fold.team_picks == ("x", "y")
    assert fold.hit("blend") and fold.hit("team") and not fold.hit("blend", 1)


@pytest.mark.parametrize("sql", [SNIPER_TOKENS_SQL, UTILITY_TOKENS_SQL])
def test_blend_never_sees_the_future_or_a_series_starting_at_the_same_time(demo_db, sql):
    records = league_records(demo_db, sql)
    folds = walk_forward_blend(records)
    assert folds
    stamp = {(r.cohort, r.series_id): r.stamp for r in records}
    for fold in folds:
        key = (fold.cohort, fold.series_id)
        # Delete every other series that starts at or after this one: picks, K, weight and chance are unchanged.
        past = [r for r in records if r.stamp < stamp[key] or (r.cohort, r.series_id) == key]
        (again,) = [f for f in walk_forward_blend(past) if (f.cohort, f.series_id) == key]
        assert again == fold


def test_blend_holds_out_series_that_start_together():
    earlier = [record("A", "A1", 1, "x"), record("A", "A2", 2, "x"), record("B", "B1", 1, "y"), record("B", "B2", 2, "y")]
    # B3 starts with A3 and floods the league with a label nobody had shown.
    folds = walk_forward_blend([*earlier, record("A", "A3", 3, "z"), record("B", "B3", 3, "z" * 50)])
    for fold in folds:
        assert "z" not in fold.team_picks + fold.meta_picks + fold.blend_picks
    assert [f.series_id for f in folds] == ["A3", "B3"]


def test_every_walk_forward_column_scores_the_same_held_out_series(demo_db):
    benchmark = compute_league_benchmark(demo_db)
    for key in ("operatorSpotRepeatability", "openingUtilityRepeatability"):
        r = benchmark[key]
        n, blend = r["evaluatedNextSeries"], r["blend"]
        assert n > 0
        assert r["top2Wilson"]["n"] == r["mapMetaTop2Wilson"]["n"] == blend["top2Wilson"]["n"] == n
        for paired, other in (("pairedVsTeam", r["top2Wilson"]), ("pairedVsMapMeta", r["mapMetaTop2Wilson"])):
            assert blend["top2Wilson"]["k"] - other["k"] == blend[paired]["blendOnly"] - blend[paired]["otherOnly"]
    for team, map_key, side in FLAGSHIP_HABITS:
        validation = build_team_map_report(demo_db, team, map_key, side)["validation"]
        for wf in (validation["operatorWalkForward"], validation["utilityWalkForward"]):
            assert wf["evaluatedSeries"] == wf["top2Wilson"]["n"] == 2
            assert wf["mapMeta"]["top2Wilson"]["n"] == wf["blend"]["top2Wilson"]["n"] == 2


@pytest.mark.parametrize("sql,field", [(SNIPER_TOKENS_SQL, "operatorWalkForward"), (UTILITY_TOKENS_SQL, "utilityWalkForward")])
def test_report_scores_match_the_league_benchmark_series_for_series(demo_db, sql, field):
    folds = walk_forward_blend(league_records(demo_db, sql))
    for cohort in FLAGSHIP_HABITS:
        mine = [f for f in folds if f.cohort == cohort]
        wf = build_team_map_report(demo_db, *cohort)["validation"][field]
        assert (wf["evaluatedSeries"], wf["top2Hits"], wf["mapMeta"]["top2Hits"], wf["blend"]["top2Hits"]) == (
            len(mine), sum(f.hit("team") for f in mine), sum(f.hit("meta") for f in mine), sum(f.hit("blend") for f in mine)
        )


def test_wedge_entry_crosses_edges_and_arc_and_ignores_misses():
    # Apex (0.3, 0.2), looking down the map, ±10°, 0.3 × 1.25 = 0.375 long (mirrors executePlayback.test.ts).
    perch = {"u": 0.3, "v": 0.2, "sightline": {"du": 0.0, "dv": 0.3, "halfAngleDeg": 10}}
    tan = math.tan(math.radians(10))
    segment, t = _wedge_entry([(0.1, 0.5), (0.5, 0.5)], perch)
    assert segment == 0 and 0.1 + 0.4 * t == pytest.approx(0.3 - 0.3 * tan, abs=1e-6)
    segment, t = _wedge_entry([(0.1, 0.9), (0.3, 0.9), (0.3, 0.2)], perch)
    assert segment == 1 and 0.9 - 0.7 * t == pytest.approx(0.575, abs=1e-6)
    assert _wedge_entry([(0.3, 0.3), (0.6, 0.3)], perch) == (0, 0.0)
    for miss in ([(0.1, 0.1), (0.5, 0.1)], [(0.45, 0.2), (0.45, 0.45)], [(0.1, 0.6), (0.5, 0.6)]):
        assert _wedge_entry(miss, perch) is None
    assert _wedge_entry([(0.1, 0.5), (0.5, 0.5)], {"u": 0.3, "v": 0.2, "sightline": None}) is None
