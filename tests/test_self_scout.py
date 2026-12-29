"""Self-Scout contract, forward-only validation and public bundle provenance."""

import json
import re
import sqlite3
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from engine import api
from engine.analytics import build_team_map_report, compute_habit_validation
from engine.export_demo import FORBIDDEN_REAL_TOKENS, export_static_demo_bundle
from engine.selfscout import READABLE_FLAG, matchup_delta, self_scout_audit
from engine.stats import HabitPool, buhlmann_straub_k, habit_predictability, is_readable, mean_resultant_length
from engine.synthetic import SERIES_CALENDAR, SYNTHETIC_OWN_SQUADS, SYNTHETIC_TEAMS, build_synthetic_db

ROOT = Path(__file__).resolve().parents[1]
BUNDLE_PATH = ROOT / "web/src/data/synthetic-bundle.json"
FIXTURE = json.loads(Path(__file__).with_name("golden_self_scout.json").read_text())


@pytest.fixture(scope="module")
def demo(tmp_path_factory):
    path = tmp_path_factory.mktemp("self_scout") / "demo.sqlite"
    build_synthetic_db(path)
    return str(path)


@pytest.mark.parametrize("case", FIXTURE, ids=[case["name"] for case in FIXTURE])
def test_self_scout_and_matchup_golden(demo, case):
    def load(key):
        return build_team_map_report(demo, *key.split("|"))

    ours = load(case["own"])
    if case["empty"]:
        ours["sample"].update(roundsCount=0, seriesCount=0)
        ours["operatorProfile"].update(operatorRounds=0, totalRounds=0)
        ours.update(habitLedger=None, validation={})

    assert self_scout_audit(ours) == case["audit"]
    assert matchup_delta(ours, load(case["opponent"]), load(case["sameSide"]) if case["sameSide"] else None) == case["matchup"]


def test_featured_watch_round_uses_recorded_contact_and_exact_loaded_clip(demo):
    report = build_team_map_report(demo, "SYN-GC", "lotus", "defender", replay_limit=0)
    habit = next(h for h in self_scout_audit(report)["habits"] if h["id"] == "op|C Bend")
    featured = habit["evidenceRounds"][0]
    assert (featured["seriesTag"], featured["roundNumber"], featured["anchorKind"]) == ("S4", 4, "contact")
    assert featured["anchorSec"] == 10.4
    assert featured["seekSec"] == 8.4
    assert len(habit["evidenceRounds"]) == len({r["seriesId"] for r in habit["evidenceRounds"]}) == 3
    replay = next(r for r in report["evidenceReplays"] if r["id"] == featured["replayId"])
    assert replay["gameId"] == featured["gameId"]
    assert replay["seriesId"] == featured["seriesId"]
    assert replay["roundNum"] == featured["roundNumber"]
    assert any(e["t"] == featured["anchorSec"] and e.get("weapon") == "operator" and e.get("teamId") == "SYN-GC"
               for e in replay["events"])
    with sqlite3.connect(demo) as conn:
        assert conn.execute(
            """SELECT first_action_t FROM sniper_rounds
               WHERE team_id = 'SYN-GC' AND game_id = ? AND round_num = ? AND weapon = 'operator'
                 AND first_action_callout = 'C Bend'""",
            (featured["gameId"], featured["roundNumber"]),
        ).fetchone() == (featured["anchorSec"],)


def test_evidence_survives_unavailable_replay_and_clamps_early_anchor(demo):
    report = build_team_map_report(demo, "SYN-GC", "lotus", "defender")
    entry = next(h for h in report["habitLedger"]["habits"] if h["ability"] == "rendezvous" and h["callout"] == "C Bend")
    first = entry["evidenceRounds"][0]
    first["anchorSec"] = 1.25
    replay = next(r for r in report["replays"] + report["evidenceReplays"] if r["id"] == first["replayId"])
    # The same series and round can occur in a different game. A stale ID must never cross-link it.
    replay["gameId"] = "synthetic-other-game"
    habit = next(h for h in self_scout_audit(report)["habits"] if h["id"] == "cast|rendezvous|C Bend")
    assert habit["evidenceRounds"][0] == {**first, "seekSec": 0, "replayId": None}
    assert habit["evidenceRounds"][1]["replayId"] is not None


def test_opponent_opening_evidence_is_from_rounds_paired_with_the_leading_perch(demo):
    ours = build_team_map_report(demo, "SYN-GC", "lotus", "defender")
    theirs = build_team_map_report(demo, "SYN-AUR", "lotus", "attacker")
    paired = matchup_delta(ours, theirs)["pairedOpening"]
    habit = paired["habit"]
    assert habit["id"] == "cast|dark-cover|A Main"
    assert (paired["ci"]["k"], paired["ci"]["n"]) == (3, 5)
    assert len(habit["evidenceRounds"]) == 3
    with sqlite3.connect(demo) as conn:
        for evidence in habit["evidenceRounds"]:
            (raw,) = conn.execute(
                """SELECT paired_utils_json FROM sniper_rounds WHERE team_id = 'SYN-AUR' AND weapon = 'operator'
                   AND game_id = ? AND round_num = ? AND first_action_callout = 'A Root'""",
                (evidence["gameId"], evidence["roundNumber"]),
            ).fetchone()
            assert any(
                (cast["ability"], cast["callout"], cast["t"]) == ("dark-cover", "A Main", evidence["anchorSec"])
                for cast in json.loads(raw)
            )


@pytest.mark.parametrize("team, map_key", [("SYN-GC", "lotus"), ("SYN-C9", "haven")])
def test_own_profile_is_delivered_by_normal_api(demo, monkeypatch, team, map_key):
    monkeypatch.setattr(api, "resolve_db_path", lambda: demo)
    client = TestClient(api.app)
    teams = client.get("/api/teams").json()["teams"]
    assert {t["teamId"] for t in teams if t["isOwnSquad"]} == set(SYNTHETIC_OWN_SQUADS)
    response = client.get("/api/report", params={"team_id": team, "map": map_key, "side": "defender"})
    assert response.status_code == 200
    report = response.json()
    audit = self_scout_audit(report)
    assert audit["rounds"] > 0
    assert audit["habits"]
    assert any(h["flag"] == READABLE_FLAG for h in audit["habits"])
    for habit in audit["habits"]:
        assert habit["ci"]["k"] == habit["rounds"] <= habit["opportunities"] == habit["ci"]["n"]
        assert 0 <= habit["ci"]["low"] <= habit["ci"]["rate"] <= habit["ci"]["high"] <= 1
        assert habit["laterRepeats"] <= habit["laterSeries"] < habit["seriesTotal"]
        assert habit["adjustment"]
        assert (habit["aimCoherence"] is None) == (habit["aimN"] < 2)
    assert all(sync["count"] <= sync["sampleRounds"] for sync in report["pairedUtilitySyncs"])


def test_ledger_reconciles_with_distinct_rounds_and_opening_cutoff(demo):
    report = build_team_map_report(demo, "SYN-GC", "lotus", "defender", 5)
    ledger = report["habitLedger"]
    assert ledger["castOpportunities"] == report["sample"]["roundsCount"]
    with sqlite3.connect(demo) as conn:
        for habit in ledger["habits"]:
            if habit["kind"] == "op":
                sql = """
                    SELECT COUNT(DISTINCT game_id || ':' || round_num) FROM sniper_rounds
                    WHERE team_id='SYN-GC' AND map='lotus' AND side='defender' AND weapon='operator'
                    AND COALESCE(first_action_callout, freeze_callout)=?
                """
                params = (habit["callout"],)
            else:
                sql = """
                    SELECT COUNT(DISTINCT game_id || ':' || round_num) FROM ability_casts
                    WHERE team_id='SYN-GC' AND map='lotus' AND side='defender' AND t_round <= 5
                    AND callout=? AND ability=?
                """
                params = (habit["callout"], habit["ability"])
                assert habit["p75T"] <= 5
            assert conn.execute(sql, params).fetchone()[0] == habit["rounds"]


@pytest.mark.parametrize(
    "rounds,n,series,score,expected",
    [(2, 4, 2, 1/3, True), (3, 3, 3, 1, False), (4, 4, 1, 1, False),
     (2, 9, 3, 0.7, False), (3, 6, 2, 0.32, False)],
)
def test_readability_requires_sample_cross_series_and_both_thresholds(rounds, n, series, score, expected):
    assert is_readable(rounds, n, series, score) is expected


def test_coherence_ignores_zero_vectors_and_normalizes_length():
    assert mean_resultant_length([(0, 0), (10, 0), (-1, 0)]) == (0, 2)
    assert mean_resultant_length([(0, 0)]) == (None, 0)
    assert mean_resultant_length([(0, 2), (0, 1)]) == (1, 2)


def test_running_habit_strength_matches_batch_buhlmann_straub():
    from engine.stats import CohortHistory

    pool = HabitPool()
    history = {}
    for team, observed, n in [("a", 6, 8), ("a", 7, 9), ("b", 1, 8), ("b", 0, 9)]:
        pool.add(team, n, {"habit": observed})
        prior = history.setdefault((team, "lotus", "defender"), CohortHistory())
        prior.add({"habit": observed, "other": n - observed})
    strength = pool.strength("habit")
    assert strength is not None
    assert strength == pytest.approx(buhlmann_straub_k(list(history.values()), {"habit": 14, "other": 20}))
    score, weight, league = habit_predictability(13, 17, 14, 34, strength)
    assert 14 / 34 == league < score < 13 / 17
    assert 0 < weight < 1
    assert habit_predictability(13, 17, 14, 34, None) == (league, 0.0, league)


def test_habit_validation_excludes_tied_start_times(tmp_path):
    path = tmp_path / "ties.sqlite"
    build_synthetic_db(path)
    assert compute_habit_validation(str(path))["all"]["flagged"]["cases"] > 0
    with sqlite3.connect(path) as conn:
        for table in ("rounds", "sniper_rounds", "ability_casts"):
            conn.execute(f"UPDATE {table} SET scheduled_start='2026-01-01T00:00:00Z'")
    result = compute_habit_validation(str(path))
    for key in ("flagged", "rest"):
        assert result["all"][key]["cases"] == 0


def test_public_bundle_exactly_matches_fresh_synthetic_export(tmp_path, monkeypatch):
    # A public export must not resolve a configured live feed or cache.
    monkeypatch.setenv("STL_DATA_DIR", str(tmp_path / "unavailable-grid"))
    monkeypatch.setenv("COUNTERCALL_CACHE_DIR", str(tmp_path / "unavailable-cache"))
    fresh = tmp_path / "bundle.json"
    export_static_demo_bundle(fresh)
    assert fresh.read_bytes() == BUNDLE_PATH.read_bytes()
    assert not (tmp_path / "unavailable-cache").exists()


def test_public_artifacts_only_contain_fictional_identity_records():
    teams = {t["team_id"]: t["name"] for t in SYNTHETIC_TEAMS}
    players = {p[1] for t in SYNTHETIC_TEAMS for p in t["roster"]}
    series = {str(900001 + i) for i in range(len(SERIES_CALENDAR))}
    games = {f"SYN-G-{i}" for i in range(1, 1 + sum(len(maps) for _, _, maps in SERIES_CALENDAR))}
    supplied_games = set()
    bundle = json.loads(BUNDLE_PATH.read_text())
    assert {t["teamId"]: t["name"] for t in bundle["teams"]} == teams

    def check(node):
        if isinstance(node, list):
            for child in node:
                check(child)
        elif isinstance(node, dict):
            if "teamId" in node:
                assert node["teamId"] in teams
                if "name" in node:
                    assert node["name"] == teams[node["teamId"]]
            if "seriesId" in node:
                assert node["seriesId"] in series
            if "gameId" in node:
                assert node["gameId"] in games
                supplied_games.add(node["gameId"])
            if isinstance(node.get("opponent"), str):
                assert node["opponent"] in teams.values()
            for key in {"player", "killer", "victim"} & node.keys():
                assert node[key] in players
            for child in node.values():
                check(child)

    check(bundle)
    docs = ROOT / "docs"
    assets = set(docs.glob("assets/*"))
    html = (docs / "index.html").read_text()
    assert {docs / asset for asset in re.findall(r'\./(assets/[^"]+)', html)} == assets
    public = ROOT / "web/public"
    published = {path.relative_to(public) for path in public.rglob("*") if path.is_file()}
    assert {p.relative_to(docs) for p in docs.rglob("*") if p.is_file()} == published | {
        Path("index.html"), *(p.relative_to(docs) for p in assets)
    }
    assert {p.suffix for p in assets} == {".js", ".css"}
    assert all((docs / p).read_bytes() == (public / p).read_bytes() for p in published)
    for p in [docs / "index.html", *assets]:
        payload = p.read_text().lower()
        assert all(token.lower() not in payload for token in FORBIDDEN_REAL_TOKENS)
    js = next(p for p in assets if p.suffix == ".js").read_text()
    assert set(re.findall(r'"(?:player|killer|victim)":"([^"]+)"', js)) == players
    assert set(re.findall(r'"seriesId":"([^"]+)"', js)) == series
    assert set(re.findall(r'"gameId":"([^"]+)"', js)) == supplied_games
    assert set(re.findall(r'"teamId":"([^"]+)"', js)) == set(teams)


def test_git_index_has_no_grid_feed_or_cache():
    paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    assert not [
        path for path in paths if (
            Path(path).suffix.lower() in {".zst", ".jsonl", ".parquet", ".sqlite", ".duckdb"}
            or Path(path).name.lower() == "series.csv"
            or any(part.lower() in {"meta", "stl-hackathon-2026-grid-starter"} for part in Path(path).parts)
        )
    ]
