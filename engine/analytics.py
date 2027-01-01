"""Analytical query layer for CounterCall: Operator Profiler, Utility-to-Op Sync,
10-Second Counter-Cards, Cloud9 Matchup Comparison, and Walk-Forward Validation.
"""

from __future__ import annotations

import json
import math
import os
import sqlite3
from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache
from itertools import groupby
from typing import Any, Iterable, Optional, Sequence

from engine.ingest import ANCHOR_SOURCES, FALLBACK_ANCHOR_S, PAIR_WINDOW_S, anchor_source
from engine.maps import (
    PLACEABLE_ABILITIES,
    ability_category,
    ability_label,
    load_maps,
    nearest_callout,
    view_to_uv_delta,
    world_to_uv,
)
from engine.stats import (
    READABLE_BAR,
    READABLE_MIN_OPPORTUNITIES,
    READABLE_MIN_SERIES,
    BlendFold,
    HabitPool,
    SeriesLabels,
    SpatialCluster,
    SpatialPoint,
    cluster_spatial_points,
    confidence_tier,
    habit_predictability,
    is_readable,
    mean_resultant_length,
    median,
    newcombe_diff_interval,
    percentile,
    summarize_blend,
    walk_forward_blend,
    walk_forward_repeatability,
    wilson_interval,
)
from engine.synthetic import SYNTHETIC_OWN_SQUADS, SYNTHETIC_TEAMS

# Featured team IDs in GRID VALORANT dataset
CLOUD9_VCT_ID = "79"
CLOUD9_GC_ID = "3429"

#: Casts up to this many seconds into the round count as opening utility.
OPENING_UTILITY_S = 20.0

#: Habits listed per kind, most frequent first. A habit needs two rounds to be listed.
LEDGER_OP_HABITS = 5
LEDGER_CAST_HABITS = 10
_DEMO_TEAM_IDS = {team["team_id"] for team in SYNTHETIC_TEAMS}


def _team_summary(row: sqlite3.Row) -> dict:
    return {
        "teamId": row["team_id"],
        "name": row["name"],
        "circuit": row["circuit"],
        "isCloud9": row["team_id"] in (CLOUD9_VCT_ID, CLOUD9_GC_ID),
    }


def _anchor_mix(sources: Counter) -> dict:
    return {key: sources[key] for key in ANCHOR_SOURCES}


def anchor_text(mix: dict) -> str:
    """How many of a record's sniper rounds are timed on observed contact, e.g.
    "3/4 contact-timed · 1 cast-timed" (mirrors web/src/lib/anchors.ts)."""
    parts = [f"{mix['contact']}/{sum(mix.values())} contact-timed"]
    if mix["cast"]:
        parts.append(f"{mix['cast']} cast-timed")
    if mix["fallback"]:
        parts.append(f"{mix['fallback']} fallback")
    return " · ".join(parts)


def _sniper_callout(row: sqlite3.Row) -> Optional[str]:
    callout = row["first_action_callout"]
    return callout if callout is not None else row["freeze_callout"]


def _sniper_position(row: sqlite3.Row) -> tuple:
    if row["first_action_x"] is not None and row["first_action_y"] is not None:
        return row["first_action_x"], row["first_action_y"]
    return row["freeze_x"], row["freeze_y"]


SIGHTLINE_TOL_DEG = 20.0
SIGHTLINE_MIN_HALF_DEG = 5.0


def dominant_sightline(observations: Sequence[dict]) -> Optional[dict]:
    """Densest group of recorded aim directions from one Operator perch.

    Each observation is a world-space direction ``{"dx", "dy", "source", "seriesId"}``, where
    ``source`` is ``kill`` (Operator kill line, shooter to victim) or ``cast`` (the holder's view
    when casting an ability). The group is every direction within ±20° of the best-supported
    observed direction (inside one 2.5× Operator scope view), and the wedge spans the group's
    observed extremes (at least ±5° so it stays visible). Returns None unless two observations agree.
    """
    obs = sorted(
        (
            (math.atan2(o["dy"], o["dx"]), o["source"], str(o.get("seriesId") or ""))
            for o in observations
            if math.hypot(o["dx"], o["dy"]) > 1e-6
        ),
    )

    def offset(angle: float, origin: float) -> float:
        return (angle - origin + math.pi) % (2 * math.pi) - math.pi

    tol = math.radians(SIGHTLINE_TOL_DEG) + 1e-9
    best: Optional[tuple] = None
    for seed, _, _ in obs:
        members = [(offset(a, seed), source, sid) for a, source, sid in obs if abs(offset(a, seed)) <= tol]
        offsets = [m[0] for m in members]
        rank = (len(members), sum(m[1] == "kill" for m in members), min(offsets) - max(offsets))
        if best is None or rank > best[0]:
            best = (rank, seed, members)
    if best is None or len(best[2]) < 2:
        return None

    _, seed, members = best
    lo = min(m[0] for m in members)
    hi = max(m[0] for m in members)
    kills = sum(m[1] == "kill" for m in members)
    return {
        "heading": seed + (lo + hi) / 2,
        "halfAngleDeg": round(max(SIGHTLINE_MIN_HALF_DEG, math.degrees(hi - lo) / 2), 1),
        "n": len(members),
        "total": len(obs),
        "kills": kills,
        "casts": len(members) - kills,
        "seriesCount": len({m[2] for m in members}),
    }


def _perch_sightlines(
    map_key: str,
    spots: Sequence[dict],
    cast_rows: Sequence[sqlite3.Row],
    op_sniper_rows: Sequence[sqlite3.Row],
    replay_event_rows: Sequence[sqlite3.Row],
    team_id: str,
    phase_max_t: float,
) -> list[Optional[dict]]:
    """Recorded opening-phase aim per Operator perch, in the same order as ``spots``."""
    by_spot: list[list[dict]] = [[] for _ in spots]

    def assign(x: float, y: float, observation: dict) -> None:
        near = [
            (math.hypot(x - s["x"], y - s["y"]), i)
            for i, s in enumerate(spots)
            if math.hypot(x - s["x"], y - s["y"]) <= min(850.0, max(450.0, s["radiusCm"] + 150.0))
        ]
        if near:
            by_spot[min(near)[1]].append(observation)

    holders = {(s["game_id"], s["round_num"], s["player_id"]) for s in op_sniper_rows}
    for c in cast_rows:
        if (c["game_id"], c["round_num"], c["player_id"]) in holders:
            assign(c["x"], c["y"], {"dx": c["vx"], "dy": c["vy"], "source": "cast", "seriesId": c["series_id"]})

    for row in replay_event_rows:
        try:
            events = json.loads(row["events_json"])
        except json.JSONDecodeError:
            continue
        for e in events:
            if (
                e.get("kind") != "kill"
                or e.get("weapon") != "operator"
                or e.get("teamId") != team_id
                or e.get("t", 0.0) > phase_max_t
                or any(k not in e for k in ("kx", "ky", "vx", "vy"))
            ):
                continue
            dx, dy = e["vx"] - e["kx"], e["vy"] - e["ky"]
            if math.hypot(dx, dy) >= 100.0:
                assign(e["kx"], e["ky"], {"dx": dx, "dy": dy, "source": "kill", "seriesId": row["series_id"]})

    out: list[Optional[dict]] = []
    for observations in by_spot:
        line = dominant_sightline(observations)
        if line:
            heading = line.pop("heading")
            line["du"], line["dv"] = view_to_uv_delta(map_key, math.cos(heading), math.sin(heading), length_cm=1500.0)
        out.append(line)
    return out


def _series_timeline(
    round_rows: Sequence[sqlite3.Row],
    sniper_series_seq: dict[str, list[str]],
    sniper_points: Sequence[SpatialPoint],
    clusters: Sequence[SpatialCluster],
) -> list[dict]:
    """Per-series totals for one map-side, oldest first (`round_rows` arrive in scheduled order).

    Sniper rounds and perch counts follow the clustering pool: Operator only when the map-side has
    three or more Operator rounds, otherwise every sniper buy. Clusters sharing a callout are one perch.
    """
    rounds_by_series: dict[str, list[sqlite3.Row]] = {}
    for r in round_rows:
        rounds_by_series.setdefault(r["series_id"], []).append(r)
    perches: dict[str, Counter] = defaultdict(Counter)
    for cluster in clusters:
        for i in cluster.member_indices:
            perches[sniper_points[i].series_id][cluster.callout] += 1
    perch_order = list(dict.fromkeys(cluster.callout for cluster in clusters))
    return [
        {
            "seriesId": sid,
            "date": (rows[0]["scheduled_start"] or "")[:10],
            "rounds": len(rows),
            "opRounds": sum(r["has_operator"] for r in rows),
            "sniperRounds": len(sniper_series_seq.get(sid, [])),
            "perches": [{"callout": c, "count": perches[sid][c]} for c in perch_order if perches[sid][c]],
        }
        for sid, rows in rounds_by_series.items()
    ]


def _connect(db_path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def _collect_series(entries: Iterable[tuple]) -> list[SeriesLabels]:
    """Fold (team, map, side, series, scheduled_start, label, count) rows into one record per team
    series. A series with no readable start time cannot be placed in time, so it is left out."""
    stamps: dict[tuple, Optional[datetime]] = {}
    counts: dict[tuple, Counter] = defaultdict(Counter)
    for team_id, map_key, side, series_id, scheduled_start, label, n in entries:
        key = (team_id, map_key, side, series_id)
        if key not in stamps:
            stamps[key] = _parse_timestamp(scheduled_start)
        counts[key][label] += n
    return [
        SeriesLabels(stamps[key], key[:3], key[1:3], key[3], dict(labels))
        for key, labels in counts.items()
        if stamps[key] is not None
    ]


@lru_cache(maxsize=96)
def _league_series(
    db_path: str,
    signature: tuple,
    habit: str,
    map_key: str,
    side: str,
    cutoff_s: float,
    operator_only: bool,
) -> tuple[SeriesLabels, ...]:
    """Every team's series on one map-side, labelled the way a report labels its own team.

    `habit` is "sniper" (perch callouts) or "utility" (opening `ability@callout`). `signature`
    identifies the database file's contents, so a rebuilt cache is read again.
    """
    sides = ("defender", "attacker") if side == "both" else (side,)
    marks = ",".join("?" for _ in sides)
    # Naming the teams lets SQLite use the (team_id, map, side) index instead of scanning the table.
    where = f"team_id IN (SELECT team_id FROM teams) AND map = ? AND side IN ({marks})"
    with _connect(db_path) as conn:
        if habit == "sniper":
            rows = conn.execute(
                f"""
                SELECT team_id, series_id, scheduled_start, weapon, first_action_callout, freeze_callout
                FROM sniper_rounds WHERE {where}
                """,
                (map_key, *sides),
            )
            entries = [
                (r["team_id"], map_key, side, r["series_id"], r["scheduled_start"],
                 r["first_action_callout"] or r["freeze_callout"] or "Unknown", 1)
                for r in rows
                if not operator_only or r["weapon"] == "operator"
            ]
        else:
            rows = conn.execute(
                f"""
                SELECT team_id, series_id, scheduled_start, ability, callout, COUNT(*) AS n
                FROM ability_casts WHERE {where} AND t_round <= ?
                GROUP BY team_id, series_id, ability, callout
                """,
                (map_key, *sides, cutoff_s),
            )
            entries = [
                (r["team_id"], map_key, side, r["series_id"], r["scheduled_start"],
                 f"{r['ability']}@{r['callout']}", r["n"])
                for r in rows
            ]
    return tuple(_collect_series(entries))


def _walk_forward_result(folds: Sequence[BlendFold]) -> dict:
    """A map-side's walk-forward record: team history as the headline fields, with league map meta
    and the Empirical-Bayes blend scored on exactly the same held-out series."""
    s = summarize_blend(folds)
    n = s["evaluatedSeries"]
    team = s["team"]
    result = {
        "evaluatedSeries": n,
        "top1Hits": team["top1Hits"],
        "top2Hits": team["top2Hits"],
        "top1Rate": round(team["top1Hits"] / n, 4) if n else 0.0,
        "top2Rate": team["top2Rate"],
        "top2Wilson": team["top2Wilson"],
        "randomTop2Baseline": round(s["chance"], 4),
        "liftVsRandom": round(team["top2Hits"] / n - s["chance"], 4) if n else 0.0,
        "status": "VALIDATED" if n >= 3 else "LOW_SAMPLE" if n else "INSUFFICIENT_HISTORY",
    }
    if n:
        result["mapMeta"] = s["meta"]
        result["blend"] = {**s["blend"], "teamWeight": s["medianTeamWeight"]}
    return result


def _team_walk_forward(
    db_path: str,
    team_id: str,
    map_key: str,
    side: str,
    habit: str,
    series_events: Sequence[tuple[str, Sequence[str]]],
    stamps: dict[str, str],
    *,
    cutoff_s: float = OPENING_UTILITY_S,
    operator_only: bool = False,
) -> dict:
    """Score one team's map-side: its own labels as recorded by the report, against the league's."""
    own = tuple((sid, stamps[sid], tuple(labels)) for sid, labels in series_events)
    # Two earlier series are needed before anything can be scored, so shorter histories skip the league read.
    if len(own) <= 2:
        return _walk_forward_result([])
    stat = os.stat(db_path)
    signature = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
    return _walk_forward_result(
        _team_folds(db_path, signature, team_id, map_key, side, habit, cutoff_s, operator_only, own)
    )


@lru_cache(maxsize=256)
def _team_folds(
    db_path: str,
    signature: tuple,
    team_id: str,
    map_key: str,
    side: str,
    habit: str,
    cutoff_s: float,
    operator_only: bool,
    own: tuple,
) -> tuple[BlendFold, ...]:
    """The team's held-out series on one map-side. Cached: a report is re-read on every view change."""
    records = _collect_series(
        (team_id, map_key, side, sid, start, label, 1) for sid, start, labels in own for label in labels
    )
    league = _league_series(db_path, signature, habit, map_key, side, cutoff_s, operator_only)
    others = [s for s in league if s.cohort[0] != team_id]
    return tuple(walk_forward_blend(records + others, score=lambda cohort: cohort[0] == team_id))


def get_overview(db_path: str) -> dict:
    with _connect(db_path) as conn:
        meta = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM metadata").fetchall()}
        teams_cnt = conn.execute("SELECT COUNT(DISTINCT team_id) FROM rounds").fetchone()[0]
        maps_rows = conn.execute(
            "SELECT map, COUNT(DISTINCT game_id) as games FROM rounds GROUP BY map ORDER BY games DESC"
        ).fetchall()
    return {
        "mode": meta.get("mode", "unknown"),
        "builtAt": meta.get("built_at"),
        "seriesProcessed": int(meta.get("series_processed", 0)),
        "teamRounds": int(meta.get("rounds_rows", 0)),
        "sniperRounds": int(meta.get("sniper_rows", 0)),
        "abilityCasts": int(meta.get("ability_casts", 0)),
        "replaysStored": int(meta.get("replays", 0)),
        "teamsIndexed": teams_cnt,
        "maps": [{"map": r["map"], "games": r["games"]} for r in maps_rows],
    }


def list_teams(db_path: str, circuit: Optional[str] = None, search: Optional[str] = None) -> list[dict]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT
                t.team_id, t.name, t.circuit, t.series_count, t.events,
                COUNT(DISTINCT r.game_id) AS games_played,
                COUNT(*) AS team_rounds,
                SUM(r.has_operator) AS op_rounds,
                SUM(r.has_outlaw) AS outlaw_rounds,
                SUM(r.won) AS rounds_won
            FROM teams t
            JOIN rounds r ON r.team_id = t.team_id
            GROUP BY t.team_id
            ORDER BY
                CASE WHEN t.team_id IN ('79', '3429') THEN 0 ELSE 1 END,
                games_played DESC,
                t.name ASC
            """
        ).fetchall()

    out = []
    q = (search or "").strip().lower()
    for r in rows:
        if circuit and circuit != "ALL" and r["circuit"].lower() != circuit.lower():
            continue
        if q and q not in r["name"].lower():
            continue
        tr = int(r["team_rounds"] or 0)
        opr = int(r["op_rounds"] or 0)
        out.append(
            {
                "teamId": r["team_id"],
                "name": r["name"],
                "circuit": r["circuit"],
                "seriesCount": r["series_count"],
                "gamesPlayed": r["games_played"],
                "teamRounds": tr,
                "opRounds": opr,
                "outlawRounds": int(r["outlaw_rounds"] or 0),
                "opRate": round(opr / tr, 4) if tr else 0.0,
                "roundWinRate": round((r["rounds_won"] or 0) / tr, 4) if tr else 0.0,
                "isCloud9": r["team_id"] in (CLOUD9_VCT_ID, CLOUD9_GC_ID),
                "isOwnSquad": r["team_id"] in (CLOUD9_VCT_ID, CLOUD9_GC_ID, *SYNTHETIC_OWN_SQUADS),
            }
        )
    return out


def list_team_maps(db_path: str, team_id: str) -> list[dict]:
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT
                map,
                COUNT(DISTINCT game_id) AS games,
                COUNT(DISTINCT series_id) AS series_count,
                COUNT(*) AS rounds,
                SUM(won) AS rounds_won,
                SUM(has_operator) AS op_rounds,
                SUM(CASE WHEN side='defender' THEN has_operator ELSE 0 END) AS def_op_rounds,
                SUM(CASE WHEN side='attacker' THEN has_operator ELSE 0 END) AS atk_op_rounds
            FROM rounds
            WHERE team_id = ?
            GROUP BY map
            ORDER BY games DESC, rounds DESC
            """,
            (team_id,),
        ).fetchall()
    return [
        {
            "map": r["map"],
            "games": r["games"],
            "seriesCount": r["series_count"],
            "rounds": r["rounds"],
            "roundWinRate": round((r["rounds_won"] or 0) / max(1, r["rounds"]), 4),
            "opRounds": int(r["op_rounds"] or 0),
            "defOpRounds": int(r["def_op_rounds"] or 0),
            "atkOpRounds": int(r["atk_op_rounds"] or 0),
        }
        for r in rows
    ]


# ---------------- Habit ledger: the counts behind the Self-Scout audit ----------------


def _is_habit_ability(ability: str) -> bool:
    return ability in PLACEABLE_ABILITIES or ability_category(ability) != "mobility"


def _habit_series(conn: sqlite3.Connection, kind: str, map_key: str, sides: Sequence[str], cutoff_s: float) -> list[tuple]:
    """(team_id, series_id, scheduled_start, opportunities, {habit: rounds}) for every team series on a map-side.

    Operator habits (`kind` "op") are callouts, out of the team's Operator rounds. Cast habits ("cast") are
    (ability, callout) pairs thrown within `cutoff_s`, out of all the team's rounds. A round counts once.
    Movement abilities are not utility habits, unless they are placed (a Chamber anchor).
    """
    marks = ",".join("?" for _ in sides)
    where = f"team_id IN (SELECT team_id FROM teams) AND map = ? AND side IN ({marks})"
    hits: dict[tuple, dict] = defaultdict(dict)
    if kind == "op":
        totals = conn.execute(
            f"""
            SELECT team_id, series_id, MIN(scheduled_start), COUNT(DISTINCT game_id || ':' || round_num)
            FROM sniper_rounds WHERE {where} AND weapon = 'operator'
            GROUP BY team_id, series_id ORDER BY team_id, series_id
            """,
            (map_key, *sides),
        ).fetchall()
        for team, series, callout, n in conn.execute(
            f"""
            SELECT team_id, series_id, COALESCE(first_action_callout, freeze_callout) AS habit,
                   COUNT(DISTINCT game_id || ':' || round_num)
            FROM sniper_rounds WHERE {where} AND weapon = 'operator' AND habit IS NOT NULL
            GROUP BY team_id, series_id, habit ORDER BY team_id, series_id, habit
            """,
            (map_key, *sides),
        ):
            hits[(team, series)][callout] = n
    else:
        totals = conn.execute(
            f"""
            SELECT team_id, series_id, MIN(scheduled_start), COUNT(*) FROM rounds WHERE {where}
            GROUP BY team_id, series_id ORDER BY team_id, series_id
            """,
            (map_key, *sides),
        ).fetchall()
        for team, series, ability, callout, n in conn.execute(
            f"""
            SELECT team_id, series_id, ability, callout, COUNT(DISTINCT game_id || ':' || round_num)
            FROM ability_casts WHERE {where} AND t_round <= ?
            GROUP BY team_id, series_id, ability, callout ORDER BY team_id, series_id, ability, callout
            """,
            (map_key, *sides, cutoff_s),
        ):
            if _is_habit_ability(ability):
                hits[(team, series)][(ability, callout)] = n
    return [(team, series, start, n, hits.get((team, series), {})) for team, series, start, n in totals]


@lru_cache(maxsize=96)
def _league_habits(
    db_path: str, signature: tuple, kind: str, map_key: str, side: str, cutoff_s: float
) -> tuple[tuple[tuple, ...], HabitPool]:
    """Every team series on one map-side and the league statistics pooled over them. Read-only once built."""
    sides = ("defender", "attacker") if side == "both" else (side,)
    with _connect(db_path) as conn:
        rows = tuple(_habit_series(conn, kind, map_key, sides, cutoff_s))
    pool = HabitPool()
    for team, _, _, n, hits in rows:
        pool.add(team, n, hits)
    return rows, pool


def _db_signature(db_path: str) -> tuple:
    """Identifies a database file's contents, so caches are dropped when it is rebuilt."""
    stat = os.stat(db_path)
    return stat.st_ino, stat.st_mtime_ns, stat.st_size


def _common_round_numbers(rounds: set) -> list[int]:
    """Up to two round numbers the habit showed on at least twice."""
    counts = Counter(number for _, number in rounds)
    top = sorted((kv for kv in counts.items() if kv[1] >= 2), key=lambda kv: (-kv[1], kv[0]))[:2]
    return sorted(number for number, _ in top)


def _timing(times: Sequence[float]) -> dict:
    if not times:
        return {"medianT": None, "p25T": None, "p75T": None}
    return {
        "medianT": round(median(times), 1),
        "p25T": round(percentile(times, 25), 1),
        "p75T": round(percentile(times, 75), 1),
    }


def _habit_rounds(
    rows: Sequence[sqlite3.Row], time_column: str, series_tags: dict, replay_ids: dict
) -> list[dict]:
    """Choose up to three timed rounds, favoring playable clips and coverage across recent series."""
    is_op = time_column == "first_action_t"
    candidates: dict[tuple, dict] = {}
    for row in rows:
        anchor = row[time_column]
        if anchor is None or not math.isfinite(anchor) or anchor < 0:
            continue
        sid, gid, number = row["series_id"], row["game_id"], row["round_num"]
        tag = series_tags.get(sid)
        if tag is None:
            continue
        key = (sid, gid, number)
        kind = anchor_source(row["first_action_kind"]) if is_op else "cast"
        if kind == "fallback":
            continue
        link = {
            "seriesId": sid,
            "gameId": gid,
            "seriesTag": f"S{tag}",
            "roundNumber": number,
            "anchorSec": float(anchor),
            "anchorKind": kind,
            "replayId": replay_ids.get(key),
        }
        prior = candidates.get(key)
        if prior is None or (kind != "contact", anchor) < (prior["anchorKind"] != "contact", prior["anchorSec"]):
            candidates[key] = link

    # Take one round per series before filling remaining slots from that same pool.
    ranked = sorted(candidates.values(), key=lambda link: (
        -series_tags[link["seriesId"]], link["anchorKind"] != "contact",
        link["roundNumber"], link["gameId"],
    ))
    out = []
    seen = set()
    for playable in (True, False):
        pool = [link for link in ranked if (link["replayId"] is not None) == playable]
        first, rest = [], []
        for link in pool:
            (rest if link["seriesId"] in seen else first).append(link)
            seen.add(link["seriesId"])
        out.extend(first + rest)
    return out[:3]


def _cast_vector(map_key: str, casts: Sequence[sqlite3.Row]) -> dict:
    x, y, vx, vy = (sum(c[column] for c in casts) / len(casts) for column in ("x", "y", "vx", "vy"))
    u, v = world_to_uv(map_key, x, y)
    du, dv = view_to_uv_delta(map_key, vx, vy, length_cm=1500.0)
    return {"u": u, "v": v, "du": du, "dv": dv}


def _habit_ledger(
    db_path: str,
    team_id: str,
    map_key: str,
    side: str,
    phase_max_t: float,
    sniper_rows: Sequence[sqlite3.Row],
    cast_rows: Sequence[sqlite3.Row],
    replay_event_rows: Sequence[sqlite3.Row],
    series_timeline: Sequence[dict],
) -> dict:
    """Per-habit counts for one team map-side: how often, in which series, against which league rate.

    engine/selfscout.py turns these counts into the Self-Scout audit; the arithmetic is repeatable in the
    browser because everything that needs the league database is worked out here.
    """
    cutoff_s = min(OPENING_UTILITY_S, phase_max_t)
    signature = _db_signature(db_path)
    op_rows = [s for s in sniper_rows if s["weapon"] == "operator"]
    opening = [c for c in cast_rows if c["t_round"] <= cutoff_s]
    holder_rounds = {(s["game_id"], s["round_num"], s["player_id"]) for s in op_rows}
    series_tags = {s["seriesId"]: i for i, s in enumerate(series_timeline, 1)}
    replay_ids = {}
    opening_by_cast: dict[tuple, list] = defaultdict(list)
    for c in opening:
        key = (c["game_id"], c["round_num"], c["ability"], c["callout"], c["player_name"], round(c["t_round"], 1))
        opening_by_cast[key].append(c)
    paired_casts: dict[tuple[str, str], dict[str, dict]] = defaultdict(lambda: defaultdict(dict))
    for s in op_rows:
        perch = _sniper_callout(s)
        if perch is None:
            continue
        try:
            pairs = json.loads(s["paired_utils_json"] or "[]")
        except json.JSONDecodeError:
            continue
        for cast in pairs:
            ability, callout = cast["ability"], cast["callout"]
            key = (s["game_id"], s["round_num"], ability, callout, cast.get("player"), cast["t"])
            for c in opening_by_cast.get(key, []):
                paired_casts[(ability, callout)][perch][c["id"]] = c

    kill_lines: dict[str, list] = defaultdict(list)
    for row in replay_event_rows:
        try:
            events = json.loads(row["events_json"])
        except json.JSONDecodeError:
            continue
        if events:
            replay_ids.setdefault((row["series_id"], row["game_id"], row["round_num"]), row["id"])
        for e in events:
            if (
                e.get("kind") == "kill"
                and e.get("weapon") == "operator"
                and e.get("teamId") == team_id
                and e.get("t", 0.0) <= phase_max_t
                and all(k in e for k in ("kx", "ky", "vx", "vy"))
            ):
                dx, dy = e["vx"] - e["kx"], e["vy"] - e["ky"]
                if math.hypot(dx, dy) >= 100.0:
                    kill_lines[nearest_callout(map_key, e["kx"], e["ky"])[0]].append(
                        {"dx": dx, "dy": dy, "source": "kill", "seriesId": row["series_id"]}
                    )

    ledger: dict[str, Any] = {"habits": []}
    for kind, limit in (("op", LEDGER_OP_HABITS), ("cast", LEDGER_CAST_HABITS)):
        rows, pool = _league_habits(db_path, signature, kind, map_key, side, cutoff_s)
        own = sorted((r for r in rows if r[0] == team_id), key=lambda r: (r[2] or "", r[1]))
        opportunities = sum(r[3] for r in own)
        ledger[f"{kind}Opportunities"] = opportunities
        ledger[f"{kind}Series"] = len(own)
        totals: Counter = Counter()
        for r in own:
            totals.update(r[4])
        listed = sorted((kv for kv in totals.items() if kv[1] >= 2), key=lambda kv: (-kv[1], kv[0]))[:limit]
        for habit, rounds in listed:
            present = [habit in r[4] for r in own]
            first = present.index(True)
            entry: dict[str, Any] = {
                "kind": kind,
                "rounds": rounds,
                "seriesSeen": sum(present),
                "laterSeries": len(present) - first - 1,
                "laterRepeats": sum(present[first + 1 :]),
                "leagueRounds": pool.hits[habit],
                "leagueOpportunities": pool.total,
                "priorStrength": pool.strength(habit),
            }
            if kind == "op":
                mine = [s for s in op_rows if _sniper_callout(s) == habit]
                at_rounds = {(s["game_id"], s["round_num"]) for s in mine}
                views = [
                    {"dx": c["vx"], "dy": c["vy"], "source": "cast", "seriesId": c["series_id"]}
                    for c in cast_rows
                    if c["callout"] == habit and (c["game_id"], c["round_num"], c["player_id"]) in holder_rounds
                ]
                observations = views + kill_lines.get(habit, [])
                coherence, aims = mean_resultant_length((o["dx"], o["dy"]) for o in observations)
                positions = [(x, y) for s in mine for x, y in [_sniper_position(s)] if x is not None and y is not None]
                if positions:
                    x, y = (sum(axis) / len(positions) for axis in zip(*positions))
                    entry["u"], entry["v"] = world_to_uv(map_key, x, y)
                if line := dominant_sightline(observations):
                    heading = line.pop("heading")
                    line["du"], line["dv"] = view_to_uv_delta(map_key, math.cos(heading), math.sin(heading), length_cm=1500.0)
                    entry["sightline"] = line
                times = [float(s["first_action_t"]) for s in mine if s["first_action_t"] is not None]
                entry.update(callout=habit, agent=None, ability=None, abilityLabel=None, category=None, isPlaceable=False)
            else:
                ability, callout = habit
                mine = [c for c in opening if c["ability"] == ability and c["callout"] == callout]
                at_rounds = {(c["game_id"], c["round_num"]) for c in mine}
                coherence, aims = mean_resultant_length((c["vx"], c["vy"]) for c in mine)
                first_cast: dict[tuple, float] = {}
                for c in mine:
                    key = (c["game_id"], c["round_num"])
                    first_cast[key] = min(float(c["t_round"]), first_cast.get(key, math.inf))
                times = list(first_cast.values())
                pairings = {}
                for perch, matched in paired_casts.get(habit, {}).items():
                    casts = list(matched.values())
                    pairings[perch] = {
                        **_cast_vector(map_key, casts),
                        "rounds": len({(c["game_id"], c["round_num"]) for c in casts}),
                        "evidenceRounds": _habit_rounds(casts, "t_round", series_tags, replay_ids),
                    }
                entry.update(
                    callout=callout,
                    agent=mine[0]["agent"],
                    ability=ability,
                    abilityLabel=ability_label(ability),
                    category=ability_category(ability),
                    isPlaceable=ability in PLACEABLE_ABILITIES,
                    pairedOpenings=pairings,
                    **_cast_vector(map_key, mine),
                )
            # Coherence needs two directions: one direction always reads as 1.
            entry.update(aimCoherence=coherence if aims >= 2 else None, aimN=aims, **_timing(times))
            entry["roundNums"] = _common_round_numbers(at_rounds)
            entry["evidenceRounds"] = _habit_rounds(
                mine, "first_action_t" if kind == "op" else "t_round", series_tags, replay_ids
            )
            ledger["habits"].append(entry)
    return ledger


def compute_habit_validation(db_path: str, bar: float = READABLE_BAR) -> dict:
    """Held-out check of the READABLE flag over every team map-side.

    Each habit is scored and flagged from the team's strictly earlier series (the league statistics too),
    then compared with what the team did in its next series. `bar` is varied only by the benchmark's
    sensitivity check. The Brier scores compare the blended score with the team's own share and the league
    rate alone as forecasts of each next-series round.
    """
    with _connect(db_path) as conn:
        keys = [tuple(r) for r in conn.execute("SELECT DISTINCT map, side FROM rounds ORDER BY map, side")]
        series = {
            (kind, map_key, side): _habit_series(conn, kind, map_key, (side,), OPENING_UTILITY_S)
            for kind in ("op", "cast")
            for map_key, side in keys
        }

    def summarize(tally: dict) -> dict:
        out = {}
        for name, flag in (("flagged", True), ("rest", False)):
            cases, came_back, rounds, opportunities = tally[flag]
            out[name] = {
                "cases": cases,
                "cameBack": came_back,
                "cameBackCI": wilson_interval(came_back, cases).to_dict(),
                "nextRate": round(rounds / opportunities, 4) if opportunities else 0.0,
            }
        return out

    result: dict[str, Any] = {"bar": round(bar, 4)}
    pooled = {True: [0, 0, 0, 0], False: [0, 0, 0, 0]}
    for name, kind in (("operator", "op"), ("utility", "cast")):
        tally = {True: [0, 0, 0, 0], False: [0, 0, 0, 0]}
        errors = {"score": 0.0, "teamShare": 0.0, "leagueRate": 0.0}
        forecasts = 0
        for map_key, side in keys:
            rows = [(_parse_timestamp(r[2]), *r) for r in series[(kind, map_key, side)]]
            rows = sorted((r for r in rows if r[0] is not None), key=lambda r: (r[0], r[1], r[2]))
            pool = HabitPool()
            history: dict[str, list] = defaultdict(list)
            # Series that start together are all judged before any of them is learned.
            for _, batch_rows in groupby(rows, key=lambda r: r[0]):
                batch = list(batch_rows)
                for _, team, _, _, next_opportunities, actual in batch:
                    prior = history[team]
                    n = sum(size for size, _ in prior)
                    if len(prior) < READABLE_MIN_SERIES or n < READABLE_MIN_OPPORTUNITIES:
                        continue
                    totals: Counter = Counter()
                    seen: Counter = Counter()
                    for _, hits in prior:
                        totals.update(hits)
                        seen.update(hits.keys())
                    for habit, rounds in totals.items():
                        if rounds < 2:
                            continue
                        score, _, league = habit_predictability(rounds, n, pool.hits[habit], pool.total, pool.strength(habit))
                        flag = is_readable(rounds, n, seen[habit], score, bar)
                        shown = actual.get(habit, 0)
                        for counts in (tally[flag], pooled[flag]):
                            counts[0] += 1
                            counts[1] += shown > 0
                            counts[2] += shown
                            counts[3] += next_opportunities
                        for key, p in (("score", score), ("teamShare", rounds / n), ("leagueRate", league)):
                            errors[key] += shown * (1 - p) ** 2 + (next_opportunities - shown) * p**2
                        forecasts += next_opportunities
                for _, team, _, _, next_opportunities, actual in batch:
                    pool.add(team, next_opportunities, actual)
                    history[team].append((next_opportunities, actual))
        result[name] = {
            **summarize(tally),
            "brier": {k: round(v / forecasts, 5) if forecasts else 0.0 for k, v in errors.items()},
        }
    result["all"] = summarize(pooled)
    return result


@lru_cache(maxsize=8)
def _cached_habit_validation(db_path: str, signature: tuple) -> dict:
    return compute_habit_validation(db_path)


def habit_validation(db_path: str) -> dict:
    """`compute_habit_validation`, computed once per database build."""
    return _cached_habit_validation(db_path, _db_signature(db_path))


def _build_counter_recommendations(
    team_name: str,
    map_key: str,
    side: str,
    op_summary: dict,
    op_spots: list[dict],
    paired_syncs: list[dict],
    utility_spots: list[dict],
    op_validation: dict,
    util_validation: dict,
) -> list[dict]:
    """Generate concrete, evidence-backed 10-second coach counter-calls."""
    cards: list[dict] = []

    # Card 1: Primary Operator / Sniper Counter-Call
    op_n = op_summary["operatorRounds"]
    total_r = op_summary["totalRounds"]
    if op_n >= 2 and op_spots:
        top_spot = op_spots[0]
        primary_holder = next(iter(top_spot["holders"]), None)
        holder_txt = (
            f"{primary_holder['player']} ({primary_holder['agent'].title()})"
            if primary_holder
            else team_name
        )
        fk_rate = op_summary["sniperFirstKillCI"]["rate"]
        op_wr = op_summary["opRoundWinCI"]["rate"]
        t_win = f"{top_spot['p25T']:.0f}–{top_spot['p75T']:.0f}s"
        if side == "defender":
            action = (
                f"Smoke/flash off {top_spot['callout']} before {max(2.0, top_spot['medianT'] - 3.0):.0f}s "
                f"or default away when {team_name} avg loadout ≥ ${op_summary['medianTeamLoadoutOnOp']:.0f}."
            )
            ps = next((sync for sync in paired_syncs if sync["linkedOpCallout"] == top_spot["callout"]), None)
            if ps:
                action += f" Watch {ps['agent'].title()} {ps['abilityLabel']} from {ps['callout']} (~{ps['medianT']:.0f}s) setting up the peek."
        else:
            action = (
                f"Deny {holder_txt}'s attack Op line from {top_spot['callout']} ({t_win}); "
                f"avoid dry-peeking long lanes — force close-range re-clear with flash/jump-spot."
            )

        cards.append(
            {
                "priority": 1,
                "tag": "OPERATOR COUNTER",
                "severity": "HIGH" if op_summary["opRateCI"]["rate"] >= 0.18 or fk_rate >= 0.25 else "MEDIUM",
                "headline": f"{holder_txt} shows at {top_spot['callout']}; Operator bought on {op_n}/{total_r} {side} rounds",
                "action": action,
                "evidence": (
                    f"n={top_spot['count']} sniper rounds across {top_spot['seriesCount']} series · "
                    f"Op round WR {op_wr*100:.0f}% (95% CI {op_summary['opRoundWinCI']['low']*100:.0f}–{op_summary['opRoundWinCI']['high']*100:.0f}%) · "
                    f"Median timing {top_spot['medianT']:.1f}s ({anchor_text(top_spot['anchors'])})"
                ),
                "anchorMix": top_spot["anchors"],
                "confidence": confidence_tier(op_n),
                "repeatability": (
                    f"Walk-forward next-series top-2 hit: {op_validation['top2Hits']}/{op_validation['evaluatedSeries']} ({op_validation['top2Rate']*100:.0f}%)"
                    if op_validation["evaluatedSeries"] > 0
                    else "Insufficient prior series for walk-forward test"
                ),
                "focusCallout": top_spot["callout"],
                "focusUv": [top_spot["u"], top_spot["v"]],
            }
        )
    else:
        cards.append(
            {
                "priority": 1,
                "tag": "OPERATOR WATCH",
                "severity": "LOW",
                "headline": f"Low Operator frequency on {map_key.title()} {side} ({op_n}/{total_r} rounds)",
                "action": f"Expect rifle-heavy defaults rather than dedicated Operator holds; still respect Outlaw force buys ({op_summary['outlawRounds']} rounds).",
                "evidence": f"n={total_r} {side} rounds analyzed · Operator rate {op_summary['opRateCI']['rate']*100:.1f}%",
                "confidence": confidence_tier(total_r),
                "repeatability": "Low-Op baseline",
                "focusCallout": None,
                "focusUv": None,
            }
        )

    # Card 2: Utility-to-Op Sync or Opening Protocol Counter
    if paired_syncs:
        ps = paired_syncs[0]
        cards.append(
            {
                "priority": 2,
                "tag": "OP + UTILITY SYNC",
                "severity": "HIGH" if ps["count"] >= 4 else "MEDIUM",
                "headline": f"{ps['agent'].title()} {ps['abilityLabel']} pairs with sniper rounds from {ps['callout']} (~{ps['medianT']:.0f}s)",
                "action": (
                    f"Treat early {ps['abilityLabel']} from {ps['callout']} at {ps['medianT']:.0f}s as a live tell for an active sniper lane — "
                    f"counter-utility or bait shot before committing entry."
                ),
                "evidence": (
                    f"Paired on n={ps['count']} sniper rounds ({ps['shareOfOpRounds']*100:.0f}% of Op rounds) · "
                    f"{anchor_text(ps['anchors'])}"
                ),
                "anchorMix": ps["anchors"],
                "confidence": confidence_tier(ps["count"]),
                "repeatability": f"Aim ray direction recorded at cast origin ({ps['category']})",
                "focusCallout": ps["callout"],
                "focusUv": [ps["u"], ps["v"]],
            }
        )
    elif utility_spots:
        u0 = utility_spots[0]
        cards.append(
            {
                "priority": 2,
                "tag": "OPENING UTILITY TELL",
                "severity": "HIGH" if u0["count"] >= 8 else "MEDIUM",
                "headline": f"Opening {u0['agent'].title()} {u0['abilityLabel']} cast from {u0['callout']} at {u0['medianT']:.1f}s",
                "action": (
                    f"Expect early {u0['category']} pressure originating from {u0['callout']} ({u0['p25T']:.0f}–{u0['p75T']:.0f}s); "
                    f"pre-aim anti-flash or counter-reclear immediately after cast."
                ),
                "evidence": (
                    f"n={u0['count']} casts across {u0['seriesCount']} series · "
                    f"Aim coherence {u0['aimCoherence']*100:.0f}% (cast origin & aim ray from GRID supplement)"
                ),
                "confidence": confidence_tier(u0["count"]),
                "repeatability": (
                    f"Walk-forward next-series top-2 hit: {util_validation['top2Hits']}/{util_validation['evaluatedSeries']} ({util_validation['top2Rate']*100:.0f}%)"
                    if util_validation["evaluatedSeries"] > 0
                    else "Single-series observation"
                ),
                "focusCallout": u0["callout"],
                "focusUv": [u0["u"], u0["v"]],
            }
        )

    # Card 3: Placeable Trap / Early Opening Utility Clear Priority
    placeables = [u for u in utility_spots if u["isPlaceable"]]
    if placeables:
        p0 = placeables[0]
        win_ci = p0["roundWinCI"]
        cards.append(
            {
                "priority": 3,
                "tag": "CLEAR FIRST (SETUP)",
                "severity": "MEDIUM",
                "headline": f"Clear {p0['agent'].title()} {p0['abilityLabel']} setup at {p0['callout']} ({win_ci['n']} rounds)",
                "action": (
                    f"Send drone/dog/shock-clear through {p0['callout']} before scaling; "
                    f"caster sets up here around {p0['medianT']:.1f}s across {p0['seriesCount']} distinct series."
                ),
                "evidence": (
                    f"n={win_ci['n']} rounds across {p0['seriesCount']} series · "
                    f"Round WR {win_ci['rate']*100:.0f}% (95% CI {win_ci['low']*100:.0f}–{win_ci['high']*100:.0f}%)"
                ),
                "confidence": confidence_tier(win_ci["n"]),
                "repeatability": f"Directional coherence {p0['aimCoherence']*100:.0f}%",
                "focusCallout": p0["callout"],
                "focusUv": [p0["u"], p0["v"]],
            }
        )
    elif len(utility_spots) >= 2:
        u1 = utility_spots[1]
        win_ci = u1["roundWinCI"]
        cards.append(
            {
                "priority": 3,
                "tag": "SECONDARY HABIT",
                "severity": "MEDIUM",
                "headline": f"Secondary {u1['agent'].title()} {u1['abilityLabel']} setup from {u1['callout']} (~{u1['medianT']:.1f}s)",
                "action": f"Punish predictable {u1['category']} timing at {u1['callout']} with fast mid-round counter-aggression once cooldowns expire.",
                "evidence": (
                    f"n={win_ci['n']} rounds across {u1['seriesCount']} series · "
                    f"Round WR {win_ci['rate']*100:.0f}% (95% CI {win_ci['low']*100:.0f}–{win_ci['high']*100:.0f}%)"
                ),
                "confidence": confidence_tier(win_ci["n"]),
                "repeatability": f"Aim coherence {u1['aimCoherence']*100:.0f}%",
                "focusCallout": u1["callout"],
                "focusUv": [u1["u"], u1["v"]],
            }
        )

    return cards


def build_team_map_report(
    db_path: str,
    team_id: str,
    map_key: str,
    side: str = "defender",
    phase_max_t: float = 35.0,
    *,
    replay_limit: int = 12,
) -> dict:
    """Summarize a team's sniper positions, utility casts, and round tendencies."""
    mkey = map_key.lower()
    side_l = side.lower()
    if side_l not in ("defender", "attacker", "both"):
        side_l = "defender"
    side_filter = ("defender", "attacker") if side_l == "both" else (side_l,)
    placeholders = ",".join("?" for _ in side_filter)

    with _connect(db_path) as conn:
        trow = conn.execute("SELECT * FROM teams WHERE team_id = ?", (team_id,)).fetchone()
        if not trow:
            raise ValueError(f"Unknown team_id: {team_id}")

        all_round_rows = conn.execute(
            """
            SELECT * FROM rounds
            WHERE team_id = ? AND map = ?
            ORDER BY scheduled_start, series_id, game_id, round_num, id
            """,
            (team_id, mkey),
        ).fetchall()

        all_sniper_rows = conn.execute(
            """
            SELECT * FROM sniper_rounds
            WHERE team_id = ? AND map = ?
            ORDER BY scheduled_start, series_id, game_id, round_num, id
            """,
            (team_id, mkey),
        ).fetchall()

        cast_rows = conn.execute(
            f"""
            SELECT * FROM ability_casts
            WHERE team_id = ? AND map = ? AND side IN ({placeholders}) AND t_round <= ?
            ORDER BY scheduled_start ASC, series_id ASC, round_num ASC
            """,
            (team_id, mkey, *side_filter, phase_max_t),
        ).fetchall()

        replay_event_rows = conn.execute(
            f"""
            SELECT id, series_id, game_id, round_num, opponent_id, side, has_operator, summary, events_json
            FROM round_replays
            WHERE team_id = ? AND map = ? AND side IN ({placeholders})
            ORDER BY series_id, game_id, round_num, id
            """,
            (team_id, mkey, *side_filter),
        ).fetchall()

        # Map opponent IDs to names for replay titles
        team_names = {r["team_id"]: r["name"] for r in conn.execute("SELECT team_id, name FROM teams").fetchall()}

    round_by_key = {(r["game_id"], r["round_num"]): r for r in all_round_rows}
    survived_op_rounds = {
        (s["game_id"], s["round_num"])
        for s in all_sniper_rows
        if s["weapon"] == "operator" and not s["died"]
    }
    enriched_rounds = []
    for r in all_round_rows:
        prev_key = (r["game_id"], r["round_num"] - 1)
        prev = round_by_key.get(prev_key) if r["round_num"] not in (1, 13, 25) else None
        prev_won = prev["won"] if prev is not None else None
        prev_op_survived = prev is not None and prev_key in survived_op_rounds
        enriched_rounds.append((r, prev_won, prev_op_survived))
    enriched_rounds = [entry for entry in enriched_rounds if entry[0]["side"] in side_filter]
    round_rows = [r for r, _, _ in enriched_rounds]
    sniper_rows = [s for s in all_sniper_rows if s["side"] in side_filter]

    total_rounds = len(round_rows)
    distinct_games = len({r["game_id"] for r in round_rows})
    distinct_series = len({r["series_id"] for r in round_rows})
    wins = sum(r["won"] for r in round_rows)
    op_round_rows = [r for r in round_rows if r["has_operator"]]
    outlaw_round_rows = [r for r in round_rows if r["has_outlaw"]]
    marshal_round_rows = [r for r in round_rows if r["has_marshal"]]
    full_buy_rounds = [r for r in round_rows if r["econ_tier"] == "full_buy"]
    full_buy_op = [r for r in full_buy_rounds if r["has_operator"]]

    # Economy threshold when buying Operator
    op_only_snipers = [s for s in sniper_rows if s["weapon"] == "operator"]
    op_team_loadouts = [float(s["team_avg_loadout"]) for s in op_only_snipers]
    op_money_left = [int(s["money_left"]) for s in op_only_snipers]

    # Operator win rate & first-kill impact
    op_wins = sum(r["won"] for r in op_round_rows)
    non_op_full_buy = [r for r in full_buy_rounds if not r["has_operator"]]
    non_op_fb_wins = sum(r["won"] for r in non_op_full_buy)
    sniper_fks = sum(s["first_kill_by_sniper"] for s in op_only_snipers)
    sniper_fds = sum(s["first_death_by_sniper"] for s in op_only_snipers)
    sniper_kills_total = sum(s["sniper_kills"] for s in op_only_snipers)
    sniper_survived = sum(1 - s["died"] for s in op_only_snipers)

    # Breakdown by holder (player + agent + weapon)
    holder_acc: dict[tuple[str, str, str], dict] = defaultdict(
        lambda: {"rounds": 0, "wins": 0, "kills": 0, "fks": 0, "fds": 0, "died": 0, "times": [], "callouts": Counter()}
    )
    for s in sniper_rows:
        key = (s["player_name"], s["agent"], s["weapon"])
        h = holder_acc[key]
        h["rounds"] += 1
        h["wins"] += s["round_won"]
        h["kills"] += s["sniper_kills"]
        h["fks"] += s["first_kill_by_sniper"]
        h["fds"] += s["first_death_by_sniper"]
        h["died"] += s["died"]
        if s["first_action_t"] is not None:
            h["times"].append(float(s["first_action_t"]))
        c_lbl = s["first_action_callout"] or s["freeze_callout"]
        if c_lbl:
            h["callouts"][c_lbl] += 1

    holders = []
    for (pname, agent, weapon), h in sorted(
        holder_acc.items(), key=lambda kv: (0 if kv[0][2] == "operator" else 1, -kv[1]["rounds"])
    ):
        rn = h["rounds"]
        top_c = h["callouts"].most_common(2)
        holders.append(
            {
                "player": pname,
                "agent": agent,
                "weapon": weapon,
                "rounds": rn,
                "roundWinCI": wilson_interval(h["wins"], rn).to_dict(),
                "killsPerRound": round(h["kills"] / rn, 2),
                "firstKillRate": round(h["fks"] / rn, 3),
                "firstDeathRate": round(h["fds"] / rn, 3),
                "survivalRate": round((rn - h["died"]) / rn, 3),
                "medianFirstContactT": round(median(h["times"]), 1) if h["times"] else None,
                "topCallouts": [{"callout": c, "count": cnt} for c, cnt in top_c],
            }
        )

    # Spatial clustering of Sniper engagement / holding spots (using first_action or freeze fallback)
    sniper_points: list[SpatialPoint] = []
    point_anchors: list[str] = []
    sniper_series_seq: dict[str, list[str]] = defaultdict(list)
    sniper_series_order: list[str] = []
    wf_sniper_series_seq: dict[str, list[str]] = defaultdict(list)
    wf_sniper_series_order: list[str] = []
    spot_holders: dict[str, Counter] = defaultdict(Counter)
    for s in sniper_rows:
        if callout := _sniper_callout(s):
            spot_holders[callout][(s["player_name"], s["agent"])] += 1

    for s in sniper_rows:
        clbl = s["first_action_callout"] or s["freeze_callout"] or "Unknown"
        sid = s["series_id"]
        if s["weapon"] == "operator":
            if sid not in wf_sniper_series_seq:
                wf_sniper_series_order.append(sid)
            wf_sniper_series_seq[sid].append(clbl)
        if s["weapon"] != "operator" and len(op_only_snipers) >= 3:
            continue  # Focus spatial clusters on Operator when enough Op rounds exist
        px, py = _sniper_position(s)
        pt = s["first_action_t"] if s["first_action_t"] is not None else 5.0
        if sid not in sniper_series_seq:
            sniper_series_order.append(sid)
        sniper_series_seq[sid].append(clbl)
        if px is not None and py is not None:
            sniper_points.append(
                SpatialPoint(x=float(px), y=float(py), t=float(pt), series_id=sid, round_num=s["round_num"])
            )
            point_anchors.append(anchor_source(s["first_action_kind"]))

    raw_op_clusters = cluster_spatial_points(
        sniper_points,
        radius_cm=850.0,
        min_count=1 if len(sniper_points) < 4 else 2,
        max_clusters=5,
        callout_fn=lambda x, y: nearest_callout(mkey, x, y)[0],
    )
    op_spots = []
    for cl in raw_op_clusters:
        u, v = world_to_uv(mkey, cl.x, cl.y)
        op_spots.append(
            {
                "callout": cl.callout,
                "x": cl.x,
                "y": cl.y,
                "u": u,
                "v": v,
                "radiusCm": cl.radius,
                "count": cl.count,
                "share": round(cl.count / max(1, len(sniper_points)), 3),
                "seriesCount": cl.series_count,
                "medianT": cl.median_t,
                "p25T": cl.p25_t,
                "p75T": cl.p75_t,
                "anchors": _anchor_mix(Counter(point_anchors[i] for i in cl.member_indices)),
                "holders": [
                    {"player": player, "agent": agent, "count": count}
                    for (player, agent), count in spot_holders[cl.callout].most_common(3)
                ],
            }
        )

    sightlines = _perch_sightlines(
        mkey, op_spots, cast_rows, op_only_snipers, replay_event_rows, team_id, phase_max_t
    )
    for spot, sightline in zip(op_spots, sightlines):
        spot["sightline"] = sightline

    series_timeline = _series_timeline(round_rows, sniper_series_seq, sniper_points, raw_op_clusters)

    # Group utility paired with sniper contact by agent, ability, and cast callout.
    sync_acc: dict[tuple[str, str, str], dict] = defaultdict(
        lambda: {"count": 0, "times": [], "xs": [], "ys": [], "vxs": [], "vys": [],
                 "category": "other", "op_callouts": Counter(), "op_positions": {}, "anchors": Counter(),
                 "rounds": set(), "series": set()}
    )
    op_sample = {(s["game_id"], s["round_num"]) for s in op_only_snipers}
    sync_rows = op_only_snipers if len(op_sample) >= 3 else sniper_rows
    sync_series = list(dict.fromkeys(s["series_id"] for s in sync_rows))
    for s in sync_rows:
        try:
            paired = json.loads(s["paired_utils_json"] or "[]")
        except json.JSONDecodeError:
            paired = []
        round_key = (s["game_id"], s["round_num"])
        for p in paired:
            key = (p["agent"], p["ability"], p["callout"])
            acc = sync_acc[key]
            if round_key in acc["rounds"]:
                continue
            acc["rounds"].add(round_key)
            acc["series"].add(s["series_id"])
            acc["count"] += 1
            acc["anchors"][anchor_source(s["first_action_kind"])] += 1
            acc["times"].append(float(p["t"]))
            acc["xs"].append(float(p["x"]))
            acc["ys"].append(float(p["y"]))
            acc["vxs"].append(float(p["vx"]))
            acc["vys"].append(float(p["vy"]))
            acc["category"] = p.get("category") or ability_category(p["ability"])
            if callout := _sniper_callout(s):
                acc["op_callouts"][callout] += 1
                px, py = _sniper_position(s)
                if px is not None and py is not None:
                    acc["op_positions"].setdefault(callout, (px, py))

    denom_op = max(1, len({(s["game_id"], s["round_num"]) for s in sync_rows}))
    paired_syncs = []
    op_uv_by_callout = {}
    for spot in op_spots:
        op_uv_by_callout.setdefault(spot["callout"], [spot["u"], spot["v"]])
    for (agent, ab, callout_lbl), acc in sorted(sync_acc.items(), key=lambda kv: -kv[1]["count"])[:6]:
        if acc["count"] < 2 and denom_op >= 4:
            continue
        mx = sum(acc["xs"]) / len(acc["xs"])
        my = sum(acc["ys"]) / len(acc["ys"])
        mvx = sum(acc["vxs"]) / len(acc["vxs"])
        mvy = sum(acc["vys"]) / len(acc["vys"])
        u, v = world_to_uv(mkey, mx, my)
        du, dv = view_to_uv_delta(mkey, mvx, mvy, length_cm=1500.0)
        top_callouts = acc["op_callouts"].most_common(1)
        linked_callout = top_callouts[0][0] if top_callouts else None
        linked_uv = op_uv_by_callout.get(linked_callout)
        if linked_uv is None and linked_callout in acc["op_positions"]:
            linked_uv = list(world_to_uv(mkey, *acc["op_positions"][linked_callout]))
        first_series = next(i for i, sid in enumerate(sync_series) if sid in acc["series"])
        paired_syncs.append(
            {
                "agent": agent,
                "ability": ab,
                "abilityLabel": ability_label(ab),
                "category": acc["category"],
                "callout": callout_lbl,
                "count": acc["count"],
                "shareOfOpRounds": round(acc["count"] / denom_op, 3),
                "medianT": round(median(acc["times"]), 1),
                "u": u,
                "v": v,
                "du": du,
                "dv": dv,
                "linkedOpCallout": linked_callout,
                "linkedOpUv": linked_uv,
                "anchors": _anchor_mix(acc["anchors"]),
                "sampleRounds": denom_op,
                "sampleWeapon": "operator" if len(op_sample) >= 3 else "sniper",
                "laterRepeats": len(acc["series"]) - 1,
                "laterSeries": len(sync_series) - first_series - 1,
            }
        )

    # Cluster utility cast origins and aim rays.
    casts_by_ab: dict[tuple[str, str], list[sqlite3.Row]] = defaultdict(list)
    util_series_seq: dict[str, list[str]] = defaultdict(list)
    util_series_order: list[str] = []
    category_counts = Counter()

    for c in cast_rows:
        casts_by_ab[(c["agent"], c["ability"])].append(c)
        category_counts[c["category"]] += 1
        if c["t_round"] <= OPENING_UTILITY_S:
            # Listed once, when its first opening cast appears: a repeated series would be scored against itself.
            sid = c["series_id"]
            if sid not in util_series_seq:
                util_series_order.append(sid)
            util_series_seq[sid].append(f"{c['ability']}@{c['callout']}")

    utility_spots = []
    for (agent, ab), rows in sorted(casts_by_ab.items(), key=lambda kv: -len(kv[1])):
        if len(rows) < 2:
            continue
        pts = [
            SpatialPoint(
                x=float(r["x"]),
                y=float(r["y"]),
                vx=float(r["vx"]),
                vy=float(r["vy"]),
                t=float(r["t_round"]),
                series_id=r["series_id"],
                round_num=r["round_num"],
            )
            for r in rows
        ]
        clusters = cluster_spatial_points(
            pts,
            radius_cm=600.0,
            min_count=2,
            max_clusters=2,
            callout_fn=lambda x, y: nearest_callout(mkey, x, y)[0],
        )
        for cl in clusters:
            u, v = world_to_uv(mkey, cl.x, cl.y)
            du, dv = view_to_uv_delta(mkey, cl.aim_vx, cl.aim_vy, length_cm=1500.0)
            cluster_rounds = {
                (r["game_id"], r["round_num"]): r
                for r in (rows[i] for i in cl.member_indices)
            }
            wr_k = sum(r["round_won"] for r in cluster_rounds.values())
            wr_n = len(cluster_rounds)
            op_pair_cnt = sum(r["team_has_op"] for r in cluster_rounds.values())
            utility_spots.append(
                {
                    "agent": agent,
                    "ability": ab,
                    "abilityLabel": ability_label(ab),
                    "category": ability_category(ab),
                    "isPlaceable": ab in PLACEABLE_ABILITIES,
                    "callout": cl.callout,
                    "x": cl.x,
                    "y": cl.y,
                    "u": u,
                    "v": v,
                    "du": du,
                    "dv": dv,
                    "radiusCm": cl.radius,
                    "aimCoherence": cl.aim_coherence,
                    "count": cl.count,
                    "seriesCount": cl.series_count,
                    "medianT": cl.median_t,
                    "p25T": cl.p25_t,
                    "p75T": cl.p75_t,
                    "roundWinRate": round(wr_k / wr_n, 3),
                    "roundWinCI": wilson_interval(wr_k, wr_n).to_dict(),
                    "opPairedCount": op_pair_cnt,
                }
            )
    utility_spots.sort(key=lambda s: (-s["count"], s["medianT"]))
    utility_spots = utility_spots[:18]

    # Walk-forward temporal repeatability validation (out-of-sample next-series check).
    # Always uses the fixed Operator-only population (operator_only=True, matching SNIPER_TOKENS_SQL
    # and engine/benchmark.py) so adding future Operator rounds never retroactively flips the filter.
    op_validation = _team_walk_forward(
        db_path, team_id, mkey, side_l, "sniper",
        [(sid, wf_sniper_series_seq[sid]) for sid in wf_sniper_series_order],
        {s["series_id"]: s["scheduled_start"] for s in sniper_rows if s["weapon"] == "operator"},
        operator_only=True,
    )
    util_validation = _team_walk_forward(
        db_path, team_id, mkey, side_l, "utility",
        [(sid, util_series_seq[sid]) for sid in util_series_order],
        {c["series_id"]: c["scheduled_start"] for c in cast_rows},
        cutoff_s=min(OPENING_UTILITY_S, phase_max_t),
    )

    op_summary = {
        "totalRounds": total_rounds,
        "operatorRounds": len(op_round_rows),
        "outlawRounds": len(outlaw_round_rows),
        "marshalRounds": len(marshal_round_rows),
        "fullBuyRounds": len(full_buy_rounds),
        "opOnFullBuyRate": round(len(full_buy_op) / max(1, len(full_buy_rounds)), 4),
        "opRateCI": wilson_interval(len(op_round_rows), total_rounds).to_dict(),
        "opRoundWinCI": wilson_interval(op_wins, len(op_round_rows)).to_dict(),
        "nonOpFullBuyWinCI": wilson_interval(non_op_fb_wins, len(non_op_full_buy)).to_dict(),
        "sniperFirstKillCI": wilson_interval(sniper_fks, len(op_only_snipers)).to_dict(),
        "sniperFirstDeathCI": wilson_interval(sniper_fds, len(op_only_snipers)).to_dict(),
        "sniperKillsPerOpRound": round(sniper_kills_total / max(1, len(op_only_snipers)), 2),
        "sniperSurvivalRate": round(sniper_survived / max(1, len(op_only_snipers)), 3),
        "medianTeamLoadoutOnOp": round(median(op_team_loadouts), 0) if op_team_loadouts else 0,
        "p25TeamLoadoutOnOp": round(percentile(op_team_loadouts, 25), 0) if op_team_loadouts else 0,
        "medianMoneyLeftOnOp": round(median(op_money_left), 0) if op_money_left else 0,
        "holders": holders,
    }

    counter_cards = _build_counter_recommendations(
        team_name=trow["name"],
        map_key=mkey,
        side=side_l,
        op_summary=op_summary,
        op_spots=op_spots,
        paired_syncs=paired_syncs,
        utility_spots=utility_spots,
        op_validation=op_validation,
        util_validation=util_validation,
    )

    # Site plant distribution (when attacking or defending against plants)
    plant_counts = Counter(r["plant_site"] for r in round_rows if r["plant_site"])
    plant_times = [float(r["plant_time"]) for r in round_rows if r["plant_time"] is not None]

    sniper_by_round_key: dict[tuple[str, int], list[sqlite3.Row]] = defaultdict(list)
    for s in sniper_rows:
        sniper_by_round_key[(s["game_id"], int(s["round_num"]))].append(s)

    casts_by_round_key: dict[tuple[str, int], list[sqlite3.Row]] = defaultdict(list)
    for c in cast_rows:
        if float(c["t_round"]) <= OPENING_UTILITY_S:
            casts_by_round_key[(c["game_id"], int(c["round_num"]))].append(c)

    def _summarize_bucket(label: str, subset: list[sqlite3.Row]) -> dict:
        n = len(subset)
        w = sum(int(r["won"]) for r in subset)
        ops = sum(int(r["has_operator"]) for r in subset)
        outs = sum(int(r["has_outlaw"]) for r in subset)
        fk_us = sum(1 for r in subset if r["first_kill_team_id"] == team_id)
        fk_ts = [float(r["first_kill_time"]) for r in subset if r["first_kill_time"] is not None]
        p_sites = Counter(r["plant_site"] for r in subset if r["plant_site"])
        op_callouts = Counter()
        early_utils = Counter()
        for r in subset:
            rk = (r["game_id"], int(r["round_num"]))
            for s in sniper_by_round_key.get(rk, []):
                if s["weapon"] == "operator":
                    cl = s["first_action_callout"] or s["freeze_callout"]
                    if cl:
                        op_callouts[cl] += 1
            seen_u = set()
            for c in casts_by_round_key.get(rk, []):
                tok = f"{c['agent'].title()} {ability_label(c['ability'])} @ {c['callout']}"
                if tok not in seen_u:
                    seen_u.add(tok)
                    early_utils[tok] += 1
        return {
            "key": label,
            "rounds": n,
            "seriesCount": len({r["series_id"] for r in subset}),
            "confidence": confidence_tier(n),
            "winCI": wilson_interval(w, n).to_dict(),
            "opProbCI": wilson_interval(ops, n).to_dict(),
            "outlawProbCI": wilson_interval(outs, n).to_dict(),
            "firstKillCI": wilson_interval(fk_us, n).to_dict(),
            "medianFirstKillT": round(median(fk_ts), 1) if fk_ts else None,
            "topOpCallouts": [{"callout": k, "count": v} for k, v in op_callouts.most_common(3)],
            "topOpeningTells": [{"tell": k, "count": v} for k, v in early_utils.most_common(3)],
            "plantSites": dict(p_sites),
        }

    timeout_buckets = {
        "all": _summarize_bucket("all", round_rows),
        **{
            tier: _summarize_bucket(tier, [r for r in round_rows if r["econ_tier"] == tier])
            for tier in ("full_buy", "half_force", "eco", "pistol")
        },
        "post_loss": _summarize_bucket("post_loss", [r for r, pw, _ in enriched_rounds if pw == 0]),
        "post_win": _summarize_bucket("post_win", [r for r, pw, _ in enriched_rounds if pw == 1]),
        "op_saved_prev": _summarize_bucket("op_saved_prev", [r for r, _, saved in enriched_rounds if saved]),
        "late_clutch": _summarize_bucket(
            "late_clutch",
            [r for r in round_rows if 9 <= r["round_num"] <= 12 or r["round_num"] >= 20],
        ),
    }

    habit_ledger = _habit_ledger(
        db_path, team_id, mkey, side_l, phase_max_t, sniper_rows, cast_rows, replay_event_rows, series_timeline
    )
    # Keep the regular replay sample and add the clips cited by the habit ledger.
    replay_rows = sorted(replay_event_rows, key=lambda rr: (-rr["has_operator"], -rr["id"]))[:replay_limit]
    included = {rr["id"] for rr in replay_rows}
    evidence_ids = {
        link["replayId"]
        for habit in habit_ledger["habits"]
        for observation in (habit, *habit.get("pairedOpenings", {}).values())
        for link in observation["evidenceRounds"]
        if link["replayId"] is not None
    }
    additional = evidence_ids - included
    evidence_rows = [rr for rr in replay_event_rows if rr["id"] in additional]
    # Prepare compact 2D replays with UV pre-computed for instant Canvas/SVG playback
    replays = []
    for rr in (*replay_rows, *evidence_rows):
        evs_raw = json.loads(rr["events_json"])
        evs_uv = []
        for e in evs_raw:
            item = dict(e)
            if "x" in e and "y" in e:
                u, v = world_to_uv(mkey, e["x"], e["y"])
                item["u"], item["v"] = u, v
            if "vx" in e and "vy" in e and e.get("kind") == "ability":
                du, dv = view_to_uv_delta(mkey, e["vx"], e["vy"], length_cm=1400.0)
                item["du"], item["dv"] = du, dv
            if "kx" in e and "ky" in e:
                item["ku"], item["kv"] = world_to_uv(mkey, e["kx"], e["ky"])
            if "vx" in e and "vy" in e and e.get("kind") == "kill":
                item["vu"], item["vv"] = world_to_uv(mkey, e["vx"], e["vy"])
            evs_uv.append(item)
        replays.append(
            {
                "id": rr["id"],
                "seriesId": rr["series_id"],
                "gameId": rr["game_id"],
                "roundNum": rr["round_num"],
                "opponent": team_names.get(rr["opponent_id"], rr["opponent_id"]),
                "side": rr["side"],
                "hasOperator": bool(rr["has_operator"]),
                "summary": rr["summary"],
                "events": evs_uv,
            }
        )

    map_meta = load_maps().get(mkey, {"name": mkey.title(), "key": mkey, "callouts": []})

    return {
        "team": _team_summary(trow),
        "map": {
            "key": mkey,
            "name": map_meta.get("name", mkey.title()),
            "callouts": map_meta.get("callouts", []),
        },
        "side": side_l,
        "phaseMaxT": phase_max_t,
        "sample": {
            "seriesCount": distinct_series,
            "gamesCount": distinct_games,
            "roundsCount": total_rounds,
            "roundWinCI": wilson_interval(wins, total_rounds).to_dict(),
            "confidenceTier": confidence_tier(total_rounds),
            "abilityCastsAnalyzed": len(cast_rows),
        },
        "counterCards": counter_cards,
        "operatorProfile": op_summary,
        "operatorSpots": op_spots,
        "seriesTimeline": series_timeline,
        "pairedUtilitySyncs": paired_syncs,
        "utilitySpots": utility_spots,
        "utilityCategoryMix": dict(category_counts),
        "plantProfile": {
            "sites": dict(plant_counts),
            "medianPlantTime": round(median(plant_times), 1) if plant_times else None,
        },
        "timeoutBuckets": timeout_buckets,
        "habitLedger": habit_ledger,
        "validation": {
            "operatorWalkForward": op_validation,
            "utilityWalkForward": util_validation,
            "spatialHonestyNote": (
                "Synthetic Cast Origin & Aim Ray at cast time; landing spots are never fabricated."
                if team_id in _DEMO_TEAM_IDS
                else "GRID ability supplements provide Cast Origin & Aim Ray at cast time; landing spots are never fabricated."
            ),
        },
        "replays": replays[:len(replay_rows)],
        "evidenceReplays": replays[len(replay_rows):],
    }


def compare_matchup(
    db_path: str,
    our_team_id: str,
    opponent_team_id: str,
    map_key: str,
    our_side: str = "attacker",
) -> dict:
    """Head-to-head matchup: Our side (e.g., Cloud9 Attack) vs Opponent side (e.g., G2 Defense)."""
    opp_side = "defender" if our_side == "attacker" else "attacker"
    ours = build_team_map_report(db_path, our_team_id, map_key, side=our_side)
    opp = build_team_map_report(db_path, opponent_team_id, map_key, side=opp_side)

    # Identify direct callout collisions: where our opening utility/sniper meets their sniper/setup
    opp_callouts = {s["callout"]: s for s in opp["operatorSpots"]}
    our_util_callouts = {u["callout"]: u for u in ours["utilitySpots"]}
    collisions = []
    for callout, osp in opp_callouts.items():
        if callout in our_util_callouts:
            u = our_util_callouts[callout]
            collisions.append(
                {
                    "callout": callout,
                    "opponentThreat": f"Operator spot ({osp['count']} rounds, ~{osp['medianT']}s)",
                    "ourExistingTool": f"{u['agent'].title()} {u['abilityLabel']} ({u['count']} casts, ~{u['medianT']}s)",
                    "timingDeltaSec": round(u["medianT"] - osp["medianT"], 1),
                    "verdict": "CONTESTED_EARLY" if u["medianT"] <= osp["medianT"] + 2.0 else "LATE_RESPONSE",
                }
            )

    return {
        "map": map_key.lower(),
        "ourSide": our_side,
        "opponentSide": opp_side,
        "ours": {
            "team": ours["team"],
            "sample": ours["sample"],
            "opRate": ours["operatorProfile"]["opRateCI"],
            "topUtilitySpots": ours["utilitySpots"][:5],
        },
        "opponent": {
            "team": opp["team"],
            "sample": opp["sample"],
            "opRate": opp["operatorProfile"]["opRateCI"],
            "topOperatorSpots": opp["operatorSpots"][:4],
            "pairedUtilitySyncs": opp["pairedUtilitySyncs"][:4],
        },
        "counterCards": opp["counterCards"],
        "calloutCollisions": collisions,
    }


def _parse_timestamp(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        stamp = datetime.fromisoformat(value)
    except ValueError:
        return None
    return stamp.replace(tzinfo=UTC) if stamp.tzinfo is None else stamp.astimezone(UTC)


def build_map_pool(db_path: str, team_id: str, vs_team_id: Optional[str] = None) -> dict:
    """Compare teams' map results and side tendencies across their played schedules."""
    team_ids = (team_id,) if vs_team_id is None else (team_id, vs_team_id)
    placeholders = ",".join("?" for _ in team_ids)
    with _connect(db_path) as conn:
        teams = {
            row["team_id"]: _team_summary(row)
            for row in conn.execute(
                f"SELECT team_id, name, circuit FROM teams WHERE team_id IN ({placeholders})", team_ids
            )
        }
        for tid in team_ids:
            if tid not in teams:
                raise ValueError(f"Unknown team_id: {tid}")

        first, last, series = conn.execute(
            """
            SELECT MIN(scheduled_start), MAX(scheduled_start), COUNT(*)
            FROM series_index WHERE team1_id = ? OR team2_id = ?
            """,
            (team_id, team_id),
        ).fetchone()
        games = conn.execute(
            """
            SELECT g.map, COUNT(*) AS games, COUNT(DISTINCT g.series_id) AS series,
                   MAX(COALESCE(NULLIF(g.started_at, ''), s.scheduled_start)) AS last_played,
                   GROUP_CONCAT(DISTINCT NULLIF(g.patch, '')) AS patches,
                   COUNT(NULLIF(g.winner_team_id, '')) AS decided_games,
                   SUM(CASE WHEN g.winner_team_id = ? THEN 1 ELSE 0 END) AS wins
            FROM games g LEFT JOIN series_index s ON s.series_id = g.series_id
            WHERE g.team1_id = ? OR g.team2_id = ?
            GROUP BY g.map ORDER BY games DESC, g.map
            """,
            (team_id, team_id, team_id),
        ).fetchall()
        sides = {
            (r["team_id"], r["map"], r["side"]): r
            for r in conn.execute(
                f"""
                SELECT team_id, map, side, COUNT(*) AS rounds, SUM(won) AS wins,
                       SUM(has_operator) AS op_rounds,
                       SUM(econ_tier = 'full_buy') AS full_buys,
                       SUM(CASE WHEN econ_tier = 'full_buy' THEN has_operator ELSE 0 END) AS op_full_buys
                FROM rounds WHERE team_id IN ({placeholders})
                GROUP BY team_id, map, side
                """,
                team_ids,
            )
        }
        opponent_games = (
            dict(conn.execute(
                """
                SELECT map, COUNT(*) FROM games WHERE team1_id = ? OR team2_id = ? GROUP BY map
                """,
                (vs_team_id, vs_team_id),
            ))
            if vs_team_id is not None else {}
        )
        holders = {}
        for r in conn.execute(
            """
            SELECT map, side, player_name, agent, COUNT(*) AS rounds FROM sniper_rounds
            WHERE team_id = ? AND weapon = 'operator'
            GROUP BY map, side, player_name, agent
            ORDER BY rounds DESC, player_name, agent
            """,
            (team_id,),
        ):
            holders.setdefault((r["map"], r["side"]), {
                "player": r["player_name"], "agent": r["agent"], "rounds": r["rounds"],
            })

        callout_rows = conn.execute(
            """
            SELECT map, side, series_id, scheduled_start,
                   COALESCE(first_action_callout, freeze_callout) AS callout, COUNT(*) AS count
            FROM sniper_rounds
            WHERE team_id = ? AND weapon = 'operator' AND NULLIF(callout, '') IS NOT NULL
            GROUP BY map, side, scheduled_start, series_id, callout
            ORDER BY scheduled_start, series_id, callout
            """,
            (team_id,),
        ).fetchall()

    side_labels = defaultdict(lambda: defaultdict(list))
    callout_series = defaultdict(lambda: defaultdict(set))
    for r in callout_rows:
        key = (r["map"], r["side"])
        side_labels[key][r["series_id"]].extend([r["callout"]] * r["count"])
        callout_series[key][r["callout"]].add(r["series_id"])

    def summarize_side(map_key: str, side: str) -> dict:
        key = (map_key, side)
        row = sides.get((team_id, map_key, side))
        n = row["rounds"] if row else 0
        counts = Counter(label for labels in side_labels[key].values() for label in labels)
        top_callout = None
        walk_forward = None
        if counts:
            label = min(counts, key=lambda label: (-counts[label], label))
            top_callout = {"callout": label, "count": counts[label], "seriesCount": len(callout_series[key][label])}
            wf = walk_forward_repeatability(list(side_labels[key].items()))
            walk_forward = {k: wf[k] for k in ("top2Hits", "evaluatedSeries", "top2Rate")}
        return {
            "rounds": n,
            "roundWinCI": wilson_interval(row["wins"] if row else 0, n).to_dict(),
            "opRateCI": wilson_interval(row["op_rounds"] if row else 0, n).to_dict(),
            "opOnFullBuyRate": round(row["op_full_buys"] / row["full_buys"], 4) if row and row["full_buys"] else 0.0,
            "topHolder": holders.get(key),
            "topOpCallout": top_callout,
            "opWalkForward": walk_forward,
            "confidence": confidence_tier(n),
        }

    side_names = ("defender", "attacker")

    def map_round_totals(tid: str, map_key: str) -> tuple[int, int]:
        rows = [sides[(tid, map_key, side)] for side in side_names if (tid, map_key, side) in sides]
        return sum(r["wins"] for r in rows), sum(r["rounds"] for r in rows)

    latest = _parse_timestamp(last)
    maps = []
    for g in games:
        map_key = g["map"]
        played = _parse_timestamp(g["last_played"])
        comparison = None
        if vs_team_id is not None:
            wins, rounds = map_round_totals(team_id, map_key)
            vs_wins, vs_rounds = map_round_totals(vs_team_id, map_key)
            diff = newcombe_diff_interval(wins, rounds, vs_wins, vs_rounds)
            if min(g["games"], opponent_games.get(map_key, 0)) < 3:
                signal = "THIN_SAMPLE"
            elif diff["low"] > 0:
                signal = "FAVOURED"
            elif diff["high"] < 0:
                signal = "UNFAVOURED"
            else:
                signal = "NO_SIGNAL"
            comparison = {
                "ourGames": g["games"],
                "ourRoundWinCI": wilson_interval(wins, rounds).to_dict(),
                "vsGames": opponent_games.get(map_key, 0),
                "vsRoundWinCI": wilson_interval(vs_wins, vs_rounds).to_dict(),
                "roundWinDiffCI": diff,
                "signal": signal,
            }
        maps.append({
            "map": map_key,
            "games": g["games"],
            "series": g["series"],
            "lastPlayed": g["last_played"],
            "patches": sorted(g["patches"].split(",")) if g["patches"] else [],
            "mapWinCI": wilson_interval(g["wins"], g["decided_games"]).to_dict(),
            "sides": {side: summarize_side(map_key, side) for side in side_names},
            "vs": comparison,
            "stale": bool(latest and played and latest - played > timedelta(days=120)),
        })
    return {
        "team": teams[team_id],
        "vsTeam": teams.get(vs_team_id),
        "seriesWindow": {"first": first, "last": last, "series": series},
        "maps": maps,
        "honesty": "Maps played, not veto picks. GRID draft actions are not ingested.",
    }


def benchmark_series(db_path: str) -> dict[str, list[SeriesLabels]]:
    """The corpus walk-forward's inputs: each team series' Operator spots and opening utility."""
    with _connect(db_path) as conn:
        op_rows = conn.execute(
            """
            SELECT team_id, map, side, series_id, scheduled_start,
                   COALESCE(first_action_callout, freeze_callout) AS callout
            FROM sniper_rounds
            WHERE weapon = 'operator' AND COALESCE(first_action_callout, freeze_callout) IS NOT NULL
            ORDER BY team_id, map, side, scheduled_start ASC, series_id ASC
            """
        ).fetchall()

        util_rows = conn.execute(
            """
            SELECT team_id, map, side, series_id, scheduled_start,
                   ability || '@' || callout AS token
            FROM ability_casts
            WHERE t_round <= ?
            ORDER BY team_id, map, side, scheduled_start ASC, series_id ASC
            """,
            (OPENING_UTILITY_S,),
        ).fetchall()

    return {
        habit: _collect_series(
            (r["team_id"], r["map"], r["side"], r["series_id"], r["scheduled_start"], r[column], 1) for r in rows
        )
        for habit, rows, column in (("operator", op_rows, "callout"), ("utility", util_rows, "token"))
    }


def compute_league_benchmark(db_path: str) -> dict:
    """Evaluate next-series predictions of team history, map meta and their blend across team cohorts."""
    series = benchmark_series(db_path)
    with _connect(db_path) as conn:
        map_rows = conn.execute(
            """
            SELECT map, COUNT(*) AS rounds, SUM(has_operator) AS op_rounds
            FROM rounds
            GROUP BY map
            ORDER BY rounds DESC, map ASC
            """
        ).fetchall()

    def _agg_wf(records: list[SeriesLabels]) -> dict:
        folds = walk_forward_blend(records)
        summary = summarize_blend(folds)
        n = summary["evaluatedSeries"]
        team, meta, blend = summary["team"], summary["meta"], summary["blend"]
        # Each held-out series counts once in the chance baseline, exactly as it does in every hit rate.
        chance = summary["chance"]

        def rate(method: dict) -> float:
            return method["top2Hits"] / n if n else 0.0

        def lift(method: dict, baseline: float) -> float:
            return round(rate(method) - baseline, 4) if n else 0.0

        return {
            "teamMapCohorts": len({f.cohort for f in folds}),
            "evaluatedNextSeries": n,
            "top1Wilson": wilson_interval(team["top1Hits"], n).to_dict(),
            "top2Wilson": team["top2Wilson"],
            "avgRandomTop2Baseline": round(chance, 4),
            "liftVsRandom": lift(team, chance),
            "mapMetaTop2Baseline": round(rate(meta), 4),
            "liftVsMapMeta": lift(team, rate(meta)),
            "mapMetaTop2Wilson": meta["top2Wilson"],
            "blend": {
                "top1Wilson": wilson_interval(blend["top1Hits"], n).to_dict(),
                "top2Wilson": blend["top2Wilson"],
                "liftVsRandom": lift(blend, chance),
                "liftVsTeam": lift(blend, rate(team)),
                "liftVsMapMeta": lift(blend, rate(meta)),
                "medianTeamWeight": summary["medianTeamWeight"],
                "medianPriorStrength": summary["medianPriorStrength"],
                "pairedVsTeam": summary["pairedVsTeam"],
                "pairedVsMapMeta": summary["pairedVsMapMeta"],
            },
        }

    return {
        "operatorSpotRepeatability": _agg_wf(series["operator"]),
        "openingUtilityRepeatability": _agg_wf(series["utility"]),
        "habitValidation": habit_validation(db_path),
        "mapMeta": [
            {
                "map": r["map"],
                "rounds": r["rounds"],
                "opRounds": r["op_rounds"],
                "opRateCI": wilson_interval(r["op_rounds"], r["rounds"]).to_dict(),
            }
            for r in map_rows
        ],
    }


def compute_sync_anchor_mix(db_path: str) -> dict:
    """Corpus-wide count of Op-sync pairings (one teammate cast with one sniper round) by how that
    round was timed, and how many pair only through the opening window (more than PAIR_WINDOW_S out)."""
    casts: Counter = Counter()
    opening_only = 0
    with _connect(db_path) as conn:
        for row in conn.execute("SELECT first_action_t, first_action_kind, paired_utils_json FROM sniper_rounds"):
            anchor_t = row["first_action_t"] if row["first_action_t"] is not None else FALLBACK_ANCHOR_S
            for cast in json.loads(row["paired_utils_json"] or "[]"):
                casts[anchor_source(row["first_action_kind"])] += 1
                opening_only += abs(cast["t"] - anchor_t) > PAIR_WINDOW_S
    total = sum(casts.values())
    return {"pairings": total, **_anchor_mix(casts), "openingWindowOnly": opening_only}


def _js_round(x: float) -> int:
    """JavaScript's Math.round (halves round up) for the non-negative values the evaluator prints."""
    lower = math.floor(x)
    return lower + (x - lower >= 0.5)


def _js_fixed(x: float, places: int) -> str:
    """JavaScript's Number.prototype.toFixed: rounds the exact binary value, ties upward."""
    return str(Decimal(x).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def _js_number(x: float) -> str:
    """A number as JavaScript prints it in a template string (12.0 reads "12")."""
    return str(int(x)) if float(x).is_integer() else repr(float(x))


def _cap(text: str) -> str:
    return text[:1].upper() + text[1:]


def _length(x: float, y: float) -> float:
    """sqrt of the sum of squares. Unlike hypot, IEEE 754 fixes its last bit, so Python and TypeScript
    agree on which of two equally near route segments is closer."""
    return math.sqrt(x * x + y * y)


def _point_to_segment_dist_t(
    px: float, py: float, ax: float, ay: float, bx: float, by: float
) -> tuple[float, float]:
    dx, dy = bx - ax, by - ay
    seg_len2 = dx * dx + dy * dy
    if seg_len2 <= 1e-12:
        return _length(px - ax, py - ay), 0.0
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg_len2))
    return _length(px - (ax + t * dx), py - (ay + t * dy)), t


def _point_to_segment_dist(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    return _point_to_segment_dist_t(px, py, ax, ay, bx, by)[0]


def _closest_route_segment_t(
    px: float, py: float, poly: Sequence[tuple[float, float]]
) -> tuple[float, int, float]:
    best_d = float("inf")
    best_i = 0
    best_t = 0.0
    for i, (a, b) in enumerate(zip(poly, poly[1:])):
        d, t = _point_to_segment_dist_t(px, py, *a, *b)
        if d < best_d:
            best_d, best_i, best_t = d, i, t
    return best_d, best_i, best_t


def _closest_route_segment(
    px: float, py: float, poly: Sequence[tuple[float, float]]
) -> tuple[float, int]:
    d, i, _ = _closest_route_segment_t(px, py, poly)
    return d, i


def _route_arrival_sec(
    poly: Sequence[tuple[float, float]], seg_index: int, seg_t: float, execute_pace_sec: float
) -> float:
    """Linear arrival time along the polyline at (seg_index, seg_t), in seconds."""
    lengths = [_length(b[0] - a[0], b[1] - a[1]) for a, b in zip(poly, poly[1:])]
    # Match JavaScript's left-to-right additions (Python's sum may compensate floats).
    total = before = 0.0
    for i, length in enumerate(lengths):
        total += length
        if i < seg_index:
            before += length
    if total <= 1e-9:
        return execute_pace_sec
    along = before + max(0.0, min(1.0, seg_t)) * (lengths[seg_index] if seg_index < len(lengths) else 0.0)
    return execute_pace_sec * (along / total)


def _ray_hits_polyline(
    ox: float,
    oy: float,
    du: float,
    dv: float,
    poly: Sequence[tuple[float, float]],
    hit_tol_uv: float = 0.085,
) -> bool:
    """Check whether a cast aim ray (origin + UV delta) sweeps near a planned execute polyline."""
    if abs(du) + abs(dv) < 1e-5:
        return False
    for step in (0.25, 0.5, 0.75, 1.0, 1.25):
        rx = ox + du * step
        ry = oy + dv * step
        if _closest_route_segment(rx, ry, poly)[0] <= hit_tol_uv:
            return True
    return False


SAFETY_FLOOR = 5
#: An Op perch adds a distance penalty when the route passes within this share of the map width.
OP_ZONE_RADIUS_UV = 0.145
#: Aim wedges extend 1.25× the recorded 1500 cm direction vector (web/src/lib/sightline.ts).
SIGHTLINE_REACH = 1.25
SMOKE_RADIUS_UV = 0.042
COUNTER_LIMIT = 2
_COUNTER_DURATION = {"smoke": 12, "flash": 2}
_WEDGE_EPS = 1e-9
_EXECUTE_HONESTY_NOTE = (
    "Heuristic exposure against historical Operator perches and recorded aim wedges, placeable setups, and "
    "utility cast origins/aim rays. It does not predict round outcomes."
)


def _wedge_entry(poly: Sequence[tuple[float, float]], spot: dict) -> Optional[tuple[int, float]]:
    """First (segment index, fraction along it) at which the route enters a perch's recorded aim wedge.

    The wedge is the sector drawn on the map: apex at the perch, ±halfAngleDeg around the recorded
    direction, SIGHTLINE_REACH times its vector long. The half angle is at most 20°, so the sector is
    convex and each segment can be clipped against its two edges and its arc.
    Same arithmetic as web/src/lib/sightline.ts:wedgeEntry.
    """
    line = spot.get("sightline")
    if not line:
        return None
    du, dv = line["du"], line["dv"]
    norm = math.sqrt(du * du + dv * dv)
    reach = norm * SIGHTLINE_REACH
    if reach < 1e-5:
        return None
    hx, hy = du / norm, dv / norm
    half = (line["halfAngleDeg"] * math.pi) / 180
    # Same fixed-order small-angle series as sightline.ts for wedges up to 20°.
    h2 = half * half
    c = 1 + h2 * (-1 / 2 + h2 * (1 / 24 + h2 * (-1 / 720 + h2 * (1 / 40320 + h2 * (-1 / 3628800 + h2 / 479001600)))))
    sn = half * (1 + h2 * (-1 / 6 + h2 * (1 / 120 + h2 * (-1 / 5040 + h2 * (1 / 362880 + h2 * (-1 / 39916800 + h2 / 6227020800))))))
    # Edge directions (heading turned by ∓half), then their inward normals.
    lx, ly = hx * c + hy * sn, hy * c - hx * sn
    rx, ry = hx * c - hy * sn, hy * c + hx * sn
    normals = ((-ly, lx), (ry, -rx))
    ox, oy = spot["u"], spot["v"]
    limit = (reach + _WEDGE_EPS) * (reach + _WEDGE_EPS)
    for index, ((ax, ay), (bx, by)) in enumerate(zip(poly, poly[1:])):
        dx, dy = bx - ax, by - ay
        fx, fy = ax - ox, ay - oy
        t0, t1 = 0.0, 1.0
        for nx, ny in normals:
            at_start = nx * fx + ny * fy + _WEDGE_EPS
            slope = nx * dx + ny * dy
            if abs(slope) < 1e-12:
                if at_start < 0:
                    t1 = -1.0
            elif slope > 0:
                t0 = max(t0, -at_start / slope)
            else:
                t1 = min(t1, -at_start / slope)
        a = dx * dx + dy * dy
        b = 2 * (fx * dx + fy * dy)
        cc = fx * fx + fy * fy - limit
        if a < 1e-18:
            if cc > 0:
                continue
        else:
            disc = b * b - 4 * a * cc
            if disc < 0:
                continue
            root = math.sqrt(disc)
            t0 = max(t0, (-b - root) / (2 * a))
            t1 = min(t1, (-b + root) / (2 * a))
        if t0 <= t1:
            return index, t0
    return None


def _sightline_hazard(
    idx: int, op: dict, entry: tuple[int, float], dist: float, in_window: bool, arrival_t: float, pace: float
) -> dict:
    """The itemised penalty for a route that walks into a perch's recorded aim."""
    line = op["sightline"]
    strong = line["n"] >= 3
    base = 10 if strong else 6
    pen = base if in_window else (base * 7) // 10
    ci = wilson_interval(line["n"], line["total"]).to_dict()
    low, high = _js_round(ci["low"] * 100), _js_round(ci["high"] * 100)
    kills, casts = line["kills"], line["casts"]
    where = (
        "on top of its perch zone"
        if dist <= OP_ZONE_RADIUS_UV
        else f"{_js_fixed(dist * 100, 1)}% map-width from the perch, outside the {_js_fixed(OP_ZONE_RADIUS_UV * 100, 1)}% zone"
    )
    return {
        "kind": "OP_SIGHTLINE",
        "severity": "HIGH" if strong else "MEDIUM",
        "callout": op["callout"],
        "title": f"Aim wedge crossing: OP #{idx} at {op['callout']} ({line['n']}/{line['total']} recorded aims)",
        "detail": (
            f"Sightline wedge crossing, +{pen} exposure: route enters the recorded ±{_js_number(line['halfAngleDeg'])}° "
            f"aim wedge ({line['n']}/{line['total']} recorded aims, 95% CI {low}–{high}%: "
            f"{kills} Op kill {'line' if kills == 1 else 'lines'}, {casts} cast {'view' if casts == 1 else 'views'}, "
            f"{line['seriesCount']} series), {where}. "
            f"Op window {_js_round(op['p25T'])}–{_js_round(op['p75T'])}s vs your T+{_js_round(arrival_t)}s crossing ({_js_round(pace)}s execute pace)."
        ),
        "counterAction": (
            f"Smoke off the {op['callout']} aim line before T+{_js_round(max(2.0, arrival_t - 3.0))}s, "
            "or flash before you cross it."
        ),
        "u": op["u"],
        "v": op["v"],
        "distanceUv": float(_js_fixed(dist, 4)),
        "segmentIndex": entry[0],
        "penalty": pen,
    }


def _validate_counters(counters: Sequence[dict], perch_count: int) -> None:
    if len(counters) > COUNTER_LIMIT:
        raise ValueError("Provide at most 2 counter-utility placements.")
    keys = set()
    for counter in counters:
        kind, index = counter.get("kind"), counter.get("perchIndex")
        u, v, start = (counter.get(key) for key in ("u", "v", "startSec"))
        if (kind not in ("smoke", "flash") or type(index) is not int or not 0 <= index < perch_count
            or not all(type(n) in (int, float) and 0 <= n <= limit for n, limit in ((u, 1), (v, 1), (start, 95)))):
            raise ValueError("Invalid counter-utility placement.")
        key = kind, index
        if key in keys:
            raise ValueError("Place each counter kind at most once per perch.")
        keys.add(key)


def _counter_time(seconds: float) -> float:
    return _js_round(seconds * 1000) / 1000


def _route_contact(poly: Sequence[tuple[float, float]], contact: tuple[int, float], pace: float):
    segment, t = contact
    ax, ay = poly[segment]
    bx, by = poly[segment + 1]
    return (ax + (bx - ax) * t, ay + (by - ay) * t), _route_arrival_sec(poly, segment, t, pace)


def _smoke_blocks_line(origin: tuple[float, float], crossing: tuple[float, float], smoke: tuple[float, float]) -> bool:
    """Mirror sightline.ts:smokeBlocksLine, including tangent and endpoint handling."""
    dx, dy = crossing[0] - origin[0], crossing[1] - origin[1]
    length2 = dx * dx + dy * dy
    if length2 <= 1e-12:
        return False
    sx, sy = smoke[0] - origin[0], smoke[1] - origin[1]
    t = (sx * dx + sy * dy) / length2
    ex, ey = sx - t * dx, sy - t * dy
    return 0 < t < 1 and ex * ex + ey * ey <= SMOKE_RADIUS_UV * SMOKE_RADIUS_UV + 1e-12


def _read_counter(counter: dict, origin: tuple[float, float], crossing, zone) -> dict:
    start = _counter_time(counter["startSec"])
    line = crossing or zone
    return {
        **counter,
        "startSec": start,
        "endSec": _counter_time(start + _COUNTER_DURATION[counter["kind"]]),
        "crossingSec": _counter_time(crossing[1]) if crossing else None,
        "zoneArrivalSec": _counter_time(zone[1]) if zone else None,
        "blocksLine": bool(counter["kind"] == "smoke" and line and _smoke_blocks_line(origin, line[0], (counter["u"], counter["v"]))),
        "wedgeCredit": 0,
        "zoneCredit": 0,
    }


def _apply_counter(hazard: dict, smoke: Optional[int], flash: Optional[int], reads: dict[int, dict]) -> None:
    wedge = hazard["kind"] == "OP_SIGHTLINE"
    for i in (smoke, flash):
        if i is None:
            continue
        read = reads[i]
        arrival = read["crossingSec" if wedge else "zoneArrivalSec"]
        if arrival is None or not read["startSec"] <= arrival <= read["endSec"]:
            continue
        is_smoke = read["kind"] == "smoke"
        if (is_smoke and read["blocksLine"]) or (not is_smoke and wedge):
            raw = hazard["penalty"]
            hazard.update(rawPenalty=raw, penalty=0 if is_smoke and wedge else raw / 2, counterIndex=i)
            return


def safety_formula(total_penalty: float) -> str:
    """The route score as hand-checkable arithmetic (mirrors web/src/api.ts:safetyFormula)."""
    if 100 - total_penalty < SAFETY_FLOOR:
        return f"max({SAFETY_FLOOR}, 100 − {_js_number(total_penalty)}) = {SAFETY_FLOOR} (floor {SAFETY_FLOOR})"
    return f"100 − {_js_number(total_penalty)} = {_js_number(100 - total_penalty)}"


def evaluate_execute_plan(
    report: dict,
    waypoints_uv: Sequence[tuple[float, float]],
    execute_pace_sec: float = 18.0,
    counter_utilities: Sequence[dict] = (),
) -> dict:
    """Stress-test a planned execute polyline (in normalized UV [0..1]) against an opponent's
    historical Operator anchors and aim wedges, Op+Utility sync tells, placeable traps, and opening cast rays.

    Returns a transparent 0-100 route safety score, itemized hazards, and pre-clear checklist.
    """
    pts = [(float(u), float(v)) for u, v in waypoints_uv]
    if len(pts) < 2:
        raise ValueError("Provide at least 2 waypoints (u, v) to evaluate an execute route.")
    spots = report.get("operatorSpots", [])
    _validate_counters(counter_utilities, len(spots))

    if report.get("sample", {}).get("roundsCount", 0) < 3:
        return {
            "safetyScore": None,
            "exposureIndex": None,
            "verdict": "INSUFFICIENT_DATA",
            "verdictLabel": "Insufficient data for route scoring",
            "executePaceSec": execute_pace_sec,
            "waypointsCount": len(pts),
            "hazardsCount": 0,
            "totalHazardsFound": 0,
            "hazards": [],
            "preClearChecklist": [],
            "penaltyFormula": "Insufficient sample (n < 3)",
            "honestyNote": _EXECUTE_HONESTY_NOTE,
        }

    hazards: list[dict] = []
    reads: dict[int, dict] = {}

    # 1. Operator perches: passing close to one, and walking into its recorded aim, are scored separately
    for idx, op in enumerate(spots, 1):
        dist, segment_index, seg_t = _closest_route_segment_t(op["u"], op["v"], pts)
        perch_arrival_t = _route_arrival_sec(pts, segment_index, seg_t, execute_pace_sec)
        entry = _wedge_entry(pts, op)
        perch_counters = [(i, counter) for i, counter in enumerate(counter_utilities) if counter["perchIndex"] == idx - 1]
        counter_ids = {}
        if perch_counters:
            crossing = _route_contact(pts, entry, execute_pace_sec) if entry else None
            zone = _route_contact(pts, (segment_index, seg_t), execute_pace_sec) if dist <= OP_ZONE_RADIUS_UV else None
            for i, counter in perch_counters:
                reads[i] = _read_counter(counter, (op["u"], op["v"]), crossing, zone)
                counter_ids[counter["kind"]] = i
        before = len(hazards)
        time_overlap = abs(op["medianT"] - perch_arrival_t) <= 18.0 or perch_arrival_t <= op["p75T"] + 5.0
        if dist <= OP_ZONE_RADIUS_UV:
            sev = "CRITICAL" if (dist <= 0.095 and op["count"] >= 3) else "HIGH"
            base = 24 if sev == "CRITICAL" else 15
            pen = base if time_overlap else (base * 7) // 10
            hazards.append(
                {
                    "kind": "OPERATOR_ZONE",
                    "severity": sev,
                    "callout": op["callout"],
                    "title": f"OP #{idx} anchor at {op['callout']} ({op['count']} rounds, {op['seriesCount']} series)",
                    "detail": (
                        f"Route passes within {_js_fixed(dist * 100, 1)}% map-width of this historical sniper anchor "
                        f"(window {_js_round(op['p25T'])}–{_js_round(op['p75T'])}s vs your T+{_js_round(perch_arrival_t)}s arrival, {_js_round(execute_pace_sec)}s pace)."
                    ),
                    "counterAction": (
                        f"Smoke or flash off {op['callout']} before T+{_js_round(max(2.0, perch_arrival_t - 3.0))}s, "
                        "or jump-spot to bait the first shot."
                    ),
                    "u": op["u"],
                    "v": op["v"],
                    "distanceUv": float(_js_fixed(dist, 4)),
                    "segmentIndex": segment_index,
                    "penalty": pen,
                }
            )
        if entry:
            wedge_arrival_t = _route_arrival_sec(pts, entry[0], entry[1], execute_pace_sec)
            wedge_overlap = abs(op["medianT"] - wedge_arrival_t) <= 18.0 or wedge_arrival_t <= op["p75T"] + 5.0
            hazards.append(_sightline_hazard(idx, op, entry, dist, wedge_overlap, wedge_arrival_t, execute_pace_sec))
        if counter_ids:
            for hazard in hazards[before:]:
                _apply_counter(hazard, counter_ids.get("smoke"), counter_ids.get("flash"), reads)

    # 2. Op-Synced Teammate Utility tells aiming into or originating on the corridor
    for ps in report.get("pairedUtilitySyncs", []):
        origin_dist, segment_index = _closest_route_segment(ps["u"], ps["v"], pts)
        ray_hit = _ray_hits_polyline(ps["u"], ps["v"], ps["du"], ps["dv"], pts, hit_tol_uv=0.085)
        if origin_dist <= 0.11 or ray_hit:
            pen = 11 if ps["count"] >= 3 else 7
            hazards.append(
                {
                    "kind": "OP_SYNC_UTILITY",
                    "severity": "HIGH" if ps["count"] >= 3 else "MEDIUM",
                    "callout": ps["callout"],
                    "title": f"Op-synced {_cap(ps['agent'])} {ps['abilityLabel']} from {ps['callout']} (~{_js_round(ps['medianT'])}s)",
                    "detail": (
                        f"Paired on {ps['count']} Op rounds ({_js_round(ps['shareOfOpRounds'] * 100)}%); "
                        f"{'cast aim ray sweeps across your lane' if ray_hit else 'cast originates directly along your corridor'}."
                    ),
                    "counterAction": (
                        f"Expect this {ps['category']} cue at ~{_js_round(ps['medianT'])}s. "
                        "Pause 2s or counter-flash before scaling."
                    ),
                    "u": ps["u"],
                    "v": ps["v"],
                    "distanceUv": float(_js_fixed(origin_dist, 4)),
                    "segmentIndex": segment_index,
                    "penalty": pen,
                }
            )

    # 3. Placeable trap setups & opening utility aim rays along the path
    seen_util_keys: set[tuple[str, str]] = set()
    for u in report.get("utilitySpots", []):
        ukey = (u["ability"], u["callout"])
        if ukey in seen_util_keys:
            continue
        origin_dist, segment_index = _closest_route_segment(u["u"], u["v"], pts)
        ray_hit = _ray_hits_polyline(u["u"], u["v"], u["du"], u["dv"], pts, hit_tol_uv=0.075)
        if u["isPlaceable"] and origin_dist <= 0.125:
            seen_util_keys.add(ukey)
            pen = 12 if u["count"] >= 5 else 8
            hazards.append(
                {
                    "kind": "PLACEABLE_SETUP",
                    "severity": "HIGH" if u["count"] >= 5 else "MEDIUM",
                    "callout": u["callout"],
                    "title": f"Placeable {_cap(u['agent'])} {u['abilityLabel']} setup at {u['callout']} (n={u['count']})",
                    "detail": f"Recurring trap anchor across {u['seriesCount']} series (median cast {_js_fixed(u['medianT'], 1)}s).",
                    "counterAction": f"Lead with drone/dog/recon or shock-clear {u['callout']} before entry commits.",
                    "u": u["u"],
                    "v": u["v"],
                    "distanceUv": float(_js_fixed(origin_dist, 4)),
                    "segmentIndex": segment_index,
                    "penalty": pen,
                }
            )
        elif (not u["isPlaceable"]) and ray_hit and u["count"] >= 4 and abs(u["medianT"] - execute_pace_sec) <= 15.0:
            seen_util_keys.add(ukey)
            pen = 6
            hazards.append(
                {
                    "kind": "UTILITY_RAY",
                    "severity": "MEDIUM",
                    "callout": u["callout"],
                    "title": f"{_cap(u['agent'])} {u['abilityLabel']} aim ray from {u['callout']} (~{_js_round(u['medianT'])}s)",
                    "detail": f"n={u['count']} casts ({u['seriesCount']} series, {_js_round(u['aimCoherence'] * 100)}% aim coherence) aimed across your route window.",
                    "counterAction": f"Respect anti-flash / smoke timing around {_js_round(u['medianT'])}s or shift execute pace by ±6s.",
                    "u": u["u"],
                    "v": u["v"],
                    "distanceUv": float(_js_fixed(origin_dist, 4)),
                    "segmentIndex": segment_index,
                    "penalty": pen,
                }
            )

    hazards.sort(key=lambda h: (-h.get("rawPenalty", h["penalty"]), h["distanceUv"], h["callout"], h["title"]))
    total_hazards = len(hazards)
    hazards = hazards[:8]

    total_penalty = sum(h["penalty"] for h in hazards)
    raw_penalty = sum(h.get("rawPenalty", h["penalty"]) for h in hazards)
    for hazard in hazards:
        if "counterIndex" in hazard:
            key = "wedgeCredit" if hazard["kind"] == "OP_SIGHTLINE" else "zoneCredit"
            reads[hazard["counterIndex"]][key] = hazard["rawPenalty"] - hazard["penalty"]
    safety_score = max(SAFETY_FLOOR, min(100, 100 - total_penalty))
    if safety_score >= 75:
        verdict = "GREEN_LOW_EXPOSURE"
        verdict_label = "Low historical exposure"
    elif safety_score >= 45:
        verdict = "AMBER_CONTESTED"
        verdict_label = "Contested lane — bring counter-utility"
    else:
        verdict = "RED_HIGH_EXPOSURE"
        verdict_label = "High historical Op & setup exposure"

    return {
        "safetyScore": safety_score,
        "exposureIndex": 100 - safety_score,
        "verdict": verdict,
        "verdictLabel": verdict_label,
        "executePaceSec": execute_pace_sec,
        "waypointsCount": len(pts),
        "hazardsCount": len(hazards),
        "totalHazardsFound": total_hazards,
        "penaltyFormula": safety_formula(total_penalty),
        "hazards": hazards,
        "preClearChecklist": [h["counterAction"] for h in hazards if h["penalty"] > 0][:4],
        "honestyNote": _EXECUTE_HONESTY_NOTE,
        **({"mitigation": {
            "rawPenalty": raw_penalty,
            "credit": raw_penalty - total_penalty,
            "finalPenalty": total_penalty,
            "counters": [reads[i] for i in range(len(reads))],
        }} if reads else {}),
    }


# ---------------- Budget-bounded counter optimizer (mirrors web/src/lib/counterWhiteboard.ts) ----------------

#: Reference purchase costs per placed counter-utility (counterWhiteboard.ts:COUNTER_COST_CREDITS).
COUNTER_COST_CREDITS = {"smoke": 200, "flash": 250}
DEFAULT_COUNTER_BUDGET = 450


def plan_counter(
    report: dict, pts: Sequence[tuple[float, float]], pace: float, kind: str, perch_index: int
) -> Optional[dict]:
    """Anchor a Smoke or Flash on a perch's exact scored contact. Same arithmetic as counterWhiteboard.ts:planCounter.

    A smoke sits halfway between the perch and its first wedge crossing (or closest approach inside the
    perch zone) and lands 3 s before it; a flash sits on the crossing and pops 1 s before it.
    """
    op = report["operatorSpots"][perch_index]
    dist, segment, seg_t = _closest_route_segment_t(op["u"], op["v"], pts)
    entry = _wedge_entry(pts, op)
    crossing = _route_contact(pts, entry, pace) if entry else None
    zone = _route_contact(pts, (segment, seg_t), pace) if dist <= OP_ZONE_RADIUS_UV else None
    contact = crossing or (zone if kind == "smoke" else None)
    if not contact:
        return None
    (cu, cv), sec = contact
    u, v = ((op["u"] + cu) / 2, (op["v"] + cv) / 2) if kind == "smoke" else (cu, cv)
    start = _counter_time(max(0.0, sec - (3 if kind == "smoke" else 1)))
    return {"kind": kind, "perchIndex": perch_index, "u": u, "v": v, "startSec": start}


def _route_safety(result: dict) -> float:
    score = result.get("safetyScore")
    return score if score is not None else max(SAFETY_FLOOR, 100 - (result.get("exposureIndex") or 0))


def counter_economy(counters: Sequence[dict], baseline_safety: float, mitigated_safety: float) -> dict:
    """Credits spent and safety bought per 100 cr (counterWhiteboard.ts:computeCounterEconomy)."""
    smokes = sum(1 for c in counters if c["kind"] == "smoke")
    flashes = sum(1 for c in counters if c["kind"] == "flash")
    total = smokes * COUNTER_COST_CREDITS["smoke"] + flashes * COUNTER_COST_CREDITS["flash"]
    delta = mitigated_safety - baseline_safety
    per_100 = None if total == 0 else (float(_js_fixed(delta * 100 / total, 1)) or 0)
    return {
        "smokeCount": smokes,
        "flashCount": flashes,
        "totalCostCredits": total,
        "safetyDelta": delta,
        "safetyPer100Cr": per_100,
    }


def optimize_counter_plan(
    report: dict,
    waypoints_uv: Sequence[tuple[float, float]],
    execute_pace_sec: float = 18.0,
    budget_credits: int = DEFAULT_COUNTER_BUDGET,
) -> Optional[dict]:
    """Best 1- or 2-piece counter plan within `budget_credits`, or None when nothing affordable raises safety.

    Exhaustive over every perch × {smoke, flash} anchored by `plan_counter`, scored with the golden-pinned
    `evaluate_execute_plan`. A pair is kept only if it removes strictly more penalty than either piece alone,
    and a plan is kept only if it strictly raises the displayed safety score: on a floored route a piece can
    remove penalty that the score never shows, and the optimizer must not sell credits for "+0 safety".
    Ties break on remaining penalty, then lowest spend. Same result as counterWhiteboard.ts:optimizeCounterPlan.
    """
    pts = [(float(u), float(v)) for u, v in waypoints_uv]
    if len(pts) < 2 or budget_credits < min(COUNTER_COST_CREDITS.values()):
        return None
    baseline = evaluate_execute_plan(report, pts, execute_pace_sec, [])
    if baseline["verdict"] == "INSUFFICIENT_DATA":
        return None
    baseline_safety = _route_safety(baseline)
    baseline_penalty = sum(h["penalty"] for h in baseline["hazards"])

    def final_penalty(result: dict) -> float:
        return result["mitigation"]["finalPenalty"] if "mitigation" in result else baseline_penalty

    singles: list[dict] = []
    for index in range(len(report.get("operatorSpots", []))):
        for kind in ("smoke", "flash"):
            cost = COUNTER_COST_CREDITS[kind]
            if cost > budget_credits:
                continue
            placement = plan_counter(report, pts, execute_pace_sec, kind, index)
            if placement is None:
                continue
            scored = evaluate_execute_plan(report, pts, execute_pace_sec, [placement])
            if scored.get("mitigation", {}).get("credit", 0) <= 0:
                continue
            singles.append({"placement": placement, "cost": cost, "finalPenalty": final_penalty(scored), "result": scored})
    if not singles:
        return None

    plans: list[dict] = []

    def push_plan(counters: list[dict], result: dict) -> None:
        mitigated = _route_safety(result)
        if result.get("mitigation", {}).get("credit", 0) <= 0 or mitigated <= baseline_safety:
            return
        economy = counter_economy(counters, baseline_safety, mitigated)
        if economy["totalCostCredits"] > budget_credits:
            return
        plans.append({
            "counters": counters,
            "baselineSafety": baseline_safety,
            "mitigatedSafety": mitigated,
            "safetyGain": float(_js_fixed(mitigated - baseline_safety, 1)),
            "economy": economy,
            "result": result,
            "budgetCredits": budget_credits,
            "_finalPenalty": final_penalty(result),
        })

    for single in singles:
        push_plan([single["placement"]], single["result"])
    if COUNTER_LIMIT >= 2:
        for i, a in enumerate(singles):
            for b in singles[i + 1:]:
                pa, pb = a["placement"], b["placement"]
                if (pa["perchIndex"], pa["kind"]) == (pb["perchIndex"], pb["kind"]) or a["cost"] + b["cost"] > budget_credits:
                    continue
                scored = evaluate_execute_plan(report, pts, execute_pace_sec, [pa, pb])
                if final_penalty(scored) < min(a["finalPenalty"], b["finalPenalty"]):
                    push_plan([pa, pb], scored)

    if not plans:
        return None
    best = min(plans, key=lambda p: (
        -p["mitigatedSafety"],
        p["_finalPenalty"],
        p["economy"]["totalCostCredits"],
        -p["economy"]["safetyPer100Cr"],
        len(p["counters"]),
    ))
    return {k: v for k, v in best.items() if k != "_finalPenalty"}
