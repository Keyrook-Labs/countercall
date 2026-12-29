"""Streaming GRID VALORANT + Ability Supplement extractor and tactical cache builder.

Reads directly from STL_DATA_DIR (never modifying or copying raw GRID data into git)
and builds a compact, per-team/per-map SQLite analytics index in COUNTERCALL_CACHE_DIR.
Handles every GRID data caveat documented in AGENTS.md:
  - Multiple feed sessions in a single file (resets on grid-started-feed)
  - Rolled-back/replayed maps (series-!started-game)
  - Invalid series filtering via meta/games.csv (session_valid == True)
  - Exact millisecond joins to val-ability-supplements/{seriesId}.jsonl.zst
"""

from __future__ import annotations

import csv
import json
import os
import pathlib
import sqlite3
import time
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import UTC, datetime
from typing import Iterator, Optional

try:
    from compression import zstd as _zstd_mod  # Python 3.14+ stdlib

    def open_zst_text(path: pathlib.Path):
        return _zstd_mod.open(path, "rt", encoding="utf-8")

except ImportError:  # pragma: no cover
    import zstandard as _zstandard  # type: ignore

    def open_zst_text(path: pathlib.Path):
        return _zstandard.open(path, "rt", encoding="utf-8")


from engine.maps import ability_category, infer_site_from_callout, nearest_callout

SNIPER_WEAPONS = frozenset({"operator", "outlaw", "marshal"})

# Op-sync pairing rule, around each sniper round's anchor time.
PAIR_WINDOW_S = 6.5
OPENING_CAST_S = 15.0
OPENING_ANCHOR_MAX_S = 22.0
# Anchor used when a sniper round records no kill, damage, death or own cast.
FALLBACK_ANCHOR_S = 12.0
ANCHOR_SOURCES = ("contact", "cast", "fallback")


def anchor_source(first_action_kind: Optional[str]) -> str:
    """How a sniper round's anchor time was observed: "contact", "cast" or "fallback".

    extract_series anchors on the sniper's first kill; without one, on their first damage dealt;
    without either, on their first ability cast or their death, whichever is recorded first. A kill
    replaces an earlier damage or cast anchor, so a contact time is not always the first shot.
    """
    if first_action_kind is None:
        return "fallback"
    return "cast" if first_action_kind.startswith("ability:") else "contact"


def pairs_with_anchor(cast_t: float, anchor_t: float) -> bool:
    """Whether a teammate cast counts as paired with a sniper round anchored at `anchor_t`."""
    return abs(cast_t - anchor_t) <= PAIR_WINDOW_S or (anchor_t <= OPENING_ANCHOR_MAX_S and cast_t <= OPENING_CAST_S)

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
    team_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    other_names TEXT,
    series_count INTEGER NOT NULL,
    events TEXT,
    circuit TEXT NOT NULL,
    first_seen TEXT,
    last_seen TEXT
);

CREATE TABLE IF NOT EXISTS series_index (
    series_id TEXT PRIMARY KEY,
    event TEXT NOT NULL,
    stage TEXT,
    scheduled_start TEXT NOT NULL,
    team1_id TEXT,
    team1_name TEXT,
    team2_id TEXT,
    team2_name TEXT,
    maps_count INTEGER NOT NULL,
    has_supplement INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
    game_id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL,
    map TEXT NOT NULL,
    patch TEXT,
    started_at TEXT,
    winner_team_id TEXT,
    team1_id TEXT NOT NULL,
    team1_name TEXT NOT NULL,
    team1_score INTEGER NOT NULL,
    team2_id TEXT NOT NULL,
    team2_name TEXT NOT NULL,
    team2_score INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    map TEXT NOT NULL,
    scheduled_start TEXT NOT NULL,
    round_num INTEGER NOT NULL,
    team_id TEXT NOT NULL,
    opponent_id TEXT NOT NULL,
    side TEXT NOT NULL,
    won INTEGER NOT NULL,
    avg_loadout REAL NOT NULL,
    team_money REAL NOT NULL,
    econ_tier TEXT NOT NULL,
    has_operator INTEGER NOT NULL,
    has_outlaw INTEGER NOT NULL,
    has_marshal INTEGER NOT NULL,
    plant_site TEXT,
    plant_time REAL,
    first_kill_team_id TEXT,
    first_kill_time REAL,
    first_kill_weapon TEXT
);

CREATE TABLE IF NOT EXISTS sniper_rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    map TEXT NOT NULL,
    scheduled_start TEXT NOT NULL,
    round_num INTEGER NOT NULL,
    team_id TEXT NOT NULL,
    opponent_id TEXT NOT NULL,
    side TEXT NOT NULL,
    player_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    agent TEXT NOT NULL,
    weapon TEXT NOT NULL,
    loadout_value INTEGER NOT NULL,
    money_left INTEGER NOT NULL,
    team_avg_loadout REAL NOT NULL,
    freeze_x REAL,
    freeze_y REAL,
    freeze_callout TEXT,
    first_action_t REAL,
    first_action_x REAL,
    first_action_y REAL,
    first_action_callout TEXT,
    first_action_kind TEXT,
    sniper_kills INTEGER NOT NULL,
    first_kill_by_sniper INTEGER NOT NULL,
    first_death_by_sniper INTEGER NOT NULL,
    died INTEGER NOT NULL,
    death_time REAL,
    round_won INTEGER NOT NULL,
    paired_utils_json TEXT
);

CREATE TABLE IF NOT EXISTS ability_casts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    map TEXT NOT NULL,
    scheduled_start TEXT NOT NULL,
    round_num INTEGER NOT NULL,
    team_id TEXT NOT NULL,
    side TEXT NOT NULL,
    player_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    agent TEXT NOT NULL,
    ability TEXT NOT NULL,
    category TEXT NOT NULL,
    slot TEXT,
    t_round REAL NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    z REAL NOT NULL,
    vx REAL NOT NULL,
    vy REAL NOT NULL,
    vz REAL NOT NULL,
    callout TEXT NOT NULL,
    super_region TEXT NOT NULL,
    quality TEXT,
    team_has_op INTEGER NOT NULL,
    round_won INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS round_replays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    map TEXT NOT NULL,
    round_num INTEGER NOT NULL,
    team_id TEXT NOT NULL,
    opponent_id TEXT NOT NULL,
    side TEXT NOT NULL,
    has_operator INTEGER NOT NULL,
    summary TEXT NOT NULL,
    events_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rounds_team_map ON rounds(team_id, map, side);
CREATE INDEX IF NOT EXISTS idx_sniper_team_map ON sniper_rounds(team_id, map, side);
CREATE INDEX IF NOT EXISTS idx_sniper_player ON sniper_rounds(player_id, map);
CREATE INDEX IF NOT EXISTS idx_casts_team_map ON ability_casts(team_id, map, side);
CREATE INDEX IF NOT EXISTS idx_casts_team_map_ab ON ability_casts(team_id, map, ability);
CREATE INDEX IF NOT EXISTS idx_replays_team_map ON round_replays(team_id, map, side);
"""


def _parse_ts(ts_str: str) -> float:
    return datetime.fromisoformat(ts_str.replace("Z", "+00:00")).timestamp()


def classify_econ(avg_loadout: float, round_num: int) -> str:
    if round_num in (1, 13):
        return "pistol"
    if avg_loadout >= 3900:
        return "full_buy"
    if avg_loadout >= 2300:
        return "half_force"
    return "eco"


def classify_circuit(events_str: str) -> str:
    low = (events_str or "").lower()
    if "vct americas" in low or "masters" in low:
        return "VCT"
    if "game changers" in low:
        return "Game Changers"
    return "Other"


def default_data_dir() -> pathlib.Path:
    env = os.environ.get("STL_DATA_DIR")
    if env:
        return pathlib.Path(env)
    # Check standard sibling or BAZZIL paths
    for candidate in (
        pathlib.Path("/Volumes/BAZZIL/dev-work/stl-grid-data"),
        pathlib.Path(__file__).resolve().parent.parent.parent / "stl-hackathon-2026-grid-starter",
    ):
        if candidate.exists():
            return candidate
    return pathlib.Path("../stl-hackathon-2026-grid-starter")


def default_cache_path() -> pathlib.Path:
    """Store derived SQLite cache on local APFS (gitignored .cache/) to avoid ExFAT corruption."""
    env = os.environ.get("COUNTERCALL_CACHE_DIR")
    if env:
        base = pathlib.Path(env)
    else:
        base = pathlib.Path(__file__).resolve().parent.parent / ".cache"
    base.mkdir(parents=True, exist_ok=True)
    return base / "countercall_grid.sqlite"


def _active_game(series_state: dict) -> Optional[dict]:
    games = series_state.get("games") or []
    for g in reversed(games):
        if g.get("started") and not g.get("finished"):
            return g
    return games[-1] if games else None


def extract_series(
    feed_path: pathlib.Path,
    supplement_path: Optional[pathlib.Path],
    valid_game_ids: set[str],
    scheduled_start: str,
    keep_replays_for_teams: set[str],
) -> dict:
    """Stream one VALORANT series + its ability supplement into structured records."""
    supp_by_event: dict[str, dict] = {}
    if supplement_path and supplement_path.exists():
        with open_zst_text(supplement_path) as sf:
            for line in sf:
                rec = json.loads(line)
                if rec.get("in_grid") and rec.get("grid_event_id") and rec.get("interpolated"):
                    supp_by_event[rec["grid_event_id"]] = rec

    completed_rounds: dict[tuple[str, int], tuple[bool, dict[str, list[tuple]]]] = {}

    # Per-round live accumulator (reset on round-ended-freezetime and finalized on team-won-round / game-ended-round)
    cur: Optional[dict] = None
    rolled_back_games: set[str] = set()

    def finalize_round(winner_team_id: Optional[str]):
        nonlocal cur
        if cur is None:
            return
        gid = cur["game_id"]
        if gid not in valid_game_ids or gid in rolled_back_games:
            cur = None
            return
        mkey = cur["map"]
        sid = cur["series_id"]
        rnum = cur["round_num"]
        teams = cur["teams"]  # dict team_id -> info
        if len(teams) != 2:
            cur = None
            return
        round_key = (gid, rnum)
        has_winner = winner_team_id in teams
        previous = completed_rounds.get(round_key)
        if previous and previous[0] and not has_winner:
            # A partial duplicate must not overwrite a round with an explicit winner.
            cur = None
            return
        rounds_out: list[tuple] = []
        sniper_out: list[tuple] = []
        casts_out: list[tuple] = []
        replays_out: list[tuple] = []
        tids = list(teams.keys())
        opp_of = {tids[0]: tids[1], tids[1]: tids[0]}

        # Use the same cast identity for paired utility and emitted rows.
        casts = {
            (c["player_id"], c["ability"], round(c["t_round"], 2)): c
            for c in cur["casts"]
        }
        team_casts: dict[str, list[dict]] = defaultdict(list)
        for c in casts.values():
            team_casts[c["team_id"]].append(c)

        for tid, tinfo in teams.items():
            won = 1 if (winner_team_id and tid == winner_team_id) else 0
            opp = opp_of[tid]
            has_op = 1 if tinfo["has_operator"] else 0
            has_out = 1 if tinfo["has_outlaw"] else 0
            has_mar = 1 if tinfo["has_marshal"] else 0
            rounds_out.append(
                (
                    sid,
                    gid,
                    mkey,
                    scheduled_start,
                    rnum,
                    tid,
                    opp,
                    tinfo["side"],
                    won,
                    round(tinfo["avg_loadout"], 1),
                    round(tinfo["total_money"], 1),
                    classify_econ(tinfo["avg_loadout"], rnum),
                    has_op,
                    has_out,
                    has_mar,
                    cur["plant_site"],
                    cur["plant_time"],
                    cur["first_kill_team_id"],
                    cur["first_kill_time"],
                    cur["first_kill_weapon"],
                )
            )

            # Finalize sniper records for this team
            for pid, sinfo in tinfo["snipers"].items():
                # Pair within ±6.5s, plus opening casts through 15s when the anchor is at or before 22s.
                # anchor_source(first_action_kind) records whether that anchor is a contact time.
                anchor_t = sinfo["first_action_t"] if sinfo["first_action_t"] is not None else FALLBACK_ANCHOR_S
                paired = []
                for c in team_casts.get(tid, []):
                    if c["player_id"] == pid:
                        continue
                    if pairs_with_anchor(c["t_round"], anchor_t):
                        paired.append(
                            {
                                "player": c["player_name"],
                                "agent": c["agent"],
                                "ability": c["ability"],
                                "category": c["category"],
                                "t": round(c["t_round"], 1),
                                "callout": c["callout"],
                                "x": round(c["x"], 1),
                                "y": round(c["y"], 1),
                                "vx": round(c["vx"], 3),
                                "vy": round(c["vy"], 3),
                            }
                        )
                # Keep top 5 closest-in-time paired utilities
                paired.sort(key=lambda u: abs(u["t"] - anchor_t))
                paired = paired[:5]

                sniper_out.append(
                    (
                        sid,
                        gid,
                        mkey,
                        scheduled_start,
                        rnum,
                        tid,
                        opp,
                        tinfo["side"],
                        pid,
                        sinfo["player_name"],
                        sinfo["agent"],
                        sinfo["weapon"],
                        sinfo["loadout_value"],
                        sinfo["money_left"],
                        round(tinfo["avg_loadout"], 1),
                        sinfo["freeze_x"],
                        sinfo["freeze_y"],
                        sinfo["freeze_callout"],
                        sinfo["first_action_t"],
                        sinfo["first_action_x"],
                        sinfo["first_action_y"],
                        sinfo["first_action_callout"],
                        sinfo["first_action_kind"],
                        sinfo["sniper_kills"],
                        1 if sinfo["first_kill_by_sniper"] else 0,
                        1 if sinfo["first_death_by_sniper"] else 0,
                        1 if sinfo["died"] else 0,
                        sinfo["death_time"],
                        won,
                        json.dumps(paired, separators=(",", ":")),
                    )
                )

            # Save rich 2D replay for notable rounds (Op rounds or featured teams, capped cleanly)
            if (has_op or has_out or tid in keep_replays_for_teams) and len(cur["replay_events"]) >= 3:
                if has_op or rnum in (1, 3, 5, 8, 13, 15, 19):
                    op_names = [s["player_name"] + " (" + s["weapon"] + ")" for s in tinfo["snipers"].values()]
                    summary = f"R{rnum} {tinfo['side'].upper()} · {'WIN' if won else 'LOSS'}"
                    if op_names:
                        summary += " · " + ", ".join(op_names)
                    if cur["plant_site"]:
                        summary += f" · Plant {cur['plant_site']}"
                    replays_out.append(
                        (
                            sid,
                            gid,
                            mkey,
                            rnum,
                            tid,
                            opp,
                            tinfo["side"],
                            has_op,
                            summary,
                            json.dumps(cur["replay_events"][:60], separators=(",", ":")),
                        )
                    )

        # Emit ability casts
        for c in casts.values():
            tid = c["team_id"]
            tinfo = teams.get(tid)
            if not tinfo:
                continue
            won = 1 if (winner_team_id and tid == winner_team_id) else 0
            casts_out.append(
                (
                    sid,
                    gid,
                    mkey,
                    scheduled_start,
                    rnum,
                    tid,
                    tinfo["side"],
                    c["player_id"],
                    c["player_name"],
                    c["agent"],
                    c["ability"],
                    c["category"],
                    c["slot"],
                    round(c["t_round"], 2),
                    round(c["x"], 1),
                    round(c["y"], 1),
                    round(c["z"], 1),
                    round(c["vx"], 4),
                    round(c["vy"], 4),
                    round(c["vz"], 4),
                    c["callout"],
                    c["super_region"],
                    c["quality"],
                    1 if tinfo["has_operator"] else 0,
                    won,
                )
            )

        # Replace the whole round so a replay cannot leave behind stale players or casts.
        completed_rounds[round_key] = (has_winner, {
            "rounds": rounds_out,
            "snipers": sniper_out,
            "casts": casts_out,
            "replays": replays_out,
        })
        cur = None

    with open_zst_text(feed_path) as f:
        for line in f:
            # Fast pre-filter: skip envelopes that contain none of the tracked tactical event types
            if (
                '"player-used-ability"' not in line
                and '"player-killed-player"' not in line
                and '"player-damaged-player"' not in line
                and '"round-ended-freezetime"' not in line
                and '"team-won-round"' not in line
                and '"game-ended-round"' not in line
                and '"player-completed-plantBomb"' not in line
                and '"series-!started-game"' not in line
                and '"grid-started-feed"' not in line
            ):
                continue
            env = json.loads(line)
            ts = _parse_ts(env["occurredAt"])
            sid = str(env["seriesId"])
            for ev in env["events"]:
                etype = ev["type"]
                if etype == "grid-started-feed":
                    cur = None
                elif etype == "series-!started-game":
                    tgt = ev.get("target") or {}
                    if tgt.get("id"):
                        rolled_back_games.add(str(tgt["id"]))
                    cur = None
                elif etype == "round-ended-freezetime" and ev.get("includesFullState"):
                    if cur is not None:
                        finalize_round(None)
                    ss = ev.get("seriesState") or {}
                    g = _active_game(ss)
                    if not g:
                        continue
                    gid = str(g["id"])
                    if gid not in valid_game_ids or gid in rolled_back_games:
                        continue
                    mkey = ((g.get("map") or {}).get("name") or "").lower()
                    segs = g.get("segments") or []
                    rnum = int(segs[-1].get("sequenceNumber", 0)) if segs else 0
                    teams_info: dict[str, dict] = {}
                    player_meta: dict[str, dict] = {}
                    freeze_positions: list[dict] = []

                    for tm in g.get("teams", []):
                        tid = str(tm["id"])
                        side = (tm.get("side") or "").lower()
                        players = tm.get("players") or []
                        loadouts = [int(p.get("loadoutValue") or 0) for p in players]
                        moneys = [int(p.get("money") or 0) for p in players]
                        snipers: dict[str, dict] = {}
                        has_op = False
                        has_out = False
                        has_mar = False

                        for p in players:
                            pid = str(p["id"])
                            pname = p.get("name") or pid
                            agent = ((p.get("character") or {}).get("name") or "unknown").lower()
                            pos = p.get("position") or {}
                            px = pos.get("x")
                            py = pos.get("y")
                            f_callout = nearest_callout(mkey, px, py)[0] if (px is not None and py is not None) else None
                            player_meta[pid] = {
                                "team_id": tid,
                                "side": side,
                                "name": pname,
                                "agent": agent,
                            }
                            if px is not None and py is not None:
                                freeze_positions.append(
                                    {
                                        "t": 0.0,
                                        "kind": "spawn",
                                        "teamId": tid,
                                        "side": side,
                                        "player": pname,
                                        "agent": agent,
                                        "x": round(px, 1),
                                        "y": round(py, 1),
                                    }
                                )

                            items = [
                                (it.get("id") or "").lower()
                                for it in ((p.get("inventory") or {}).get("items") or [])
                            ]
                            for w in ("operator", "outlaw", "marshal"):
                                if w in items:
                                    if w == "operator":
                                        has_op = True
                                    elif w == "outlaw":
                                        has_out = True
                                    elif w == "marshal":
                                        has_mar = True
                                    if pid not in snipers:
                                        snipers[pid] = {
                                            "player_name": pname,
                                            "agent": agent,
                                            "weapon": w,
                                            "loadout_value": int(p.get("loadoutValue") or 0),
                                            "money_left": int(p.get("money") or 0),
                                            "freeze_x": round(px, 1) if px is not None else None,
                                            "freeze_y": round(py, 1) if py is not None else None,
                                            "freeze_callout": f_callout,
                                            "first_action_t": None,
                                            "first_action_x": None,
                                            "first_action_y": None,
                                            "first_action_callout": None,
                                            "first_action_kind": None,
                                            "sniper_kills": 0,
                                            "first_kill_by_sniper": False,
                                            "first_death_by_sniper": False,
                                            "died": False,
                                            "death_time": None,
                                        }
                                    break

                        teams_info[tid] = {
                            "name": tm.get("name") or tid,
                            "side": side,
                            "avg_loadout": sum(loadouts) / max(1, len(loadouts)),
                            "total_money": sum(moneys),
                            "has_operator": has_op,
                            "has_outlaw": has_out,
                            "has_marshal": has_mar,
                            "snipers": snipers,
                        }

                    cur = {
                        "series_id": sid,
                        "game_id": gid,
                        "map": mkey,
                        "round_num": rnum,
                        "freeze_ts": ts,
                        "teams": teams_info,
                        "players": player_meta,
                        "casts": [],
                        "plant_site": None,
                        "plant_time": None,
                        "first_kill_team_id": None,
                        "first_kill_time": None,
                        "first_kill_weapon": None,
                        "replay_events": freeze_positions,
                    }

                elif cur is not None:
                    dt = max(0.0, ts - cur["freeze_ts"])
                    mkey = cur["map"]

                    if etype == "player-used-ability":
                        actor = ev.get("actor") or {}
                        pid = str(actor.get("id") or "")
                        pmeta = cur["players"].get(pid)
                        ab = ((ev.get("target") or {}).get("id") or "").lower()
                        srec = supp_by_event.get(ev.get("id"))
                        if pmeta and ab and srec and srec.get("interpolated"):
                            interp = srec["interpolated"]
                            pos = interp["position"]
                            view = interp["view"]
                            callout_lbl, super_reg = nearest_callout(mkey, pos["x"], pos["y"])
                            cat = ability_category(ab)
                            cast_obj = {
                                "team_id": pmeta["team_id"],
                                "player_id": pid,
                                "player_name": pmeta["name"],
                                "agent": pmeta["agent"],
                                "ability": ab,
                                "category": cat,
                                "slot": srec.get("slot"),
                                "t_round": dt,
                                "x": pos["x"],
                                "y": pos["y"],
                                "z": pos.get("z", 0.0),
                                "vx": view["x"],
                                "vy": view["y"],
                                "vz": view.get("z", 0.0),
                                "callout": callout_lbl,
                                "super_region": super_reg,
                                "quality": srec.get("quality"),
                            }
                            cur["casts"].append(cast_obj)
                            # Record sniper's first non-freeze position if they cast an ability early
                            sn = cur["teams"][pmeta["team_id"]]["snipers"].get(pid)
                            if sn and sn["first_action_t"] is None and dt >= 0.5:
                                sn["first_action_t"] = round(dt, 2)
                                sn["first_action_x"] = round(pos["x"], 1)
                                sn["first_action_y"] = round(pos["y"], 1)
                                sn["first_action_callout"] = callout_lbl
                                sn["first_action_kind"] = f"ability:{ab}"
                            cur["replay_events"].append(
                                {
                                    "t": round(dt, 1),
                                    "kind": "ability",
                                    "teamId": pmeta["team_id"],
                                    "side": pmeta["side"],
                                    "player": pmeta["name"],
                                    "agent": pmeta["agent"],
                                    "ability": ab,
                                    "category": cat,
                                    "x": round(pos["x"], 1),
                                    "y": round(pos["y"], 1),
                                    "vx": round(view["x"], 3),
                                    "vy": round(view["y"], 3),
                                    "callout": callout_lbl,
                                }
                            )

                    elif etype == "player-damaged-player":
                        # Capture sniper's exact combat position even on a non-fatal shot or early duel
                        actor = ev.get("actor") or {}
                        pid = str(actor.get("id") or "")
                        pmeta = cur["players"].get(pid)
                        if pmeta:
                            sn = cur["teams"][pmeta["team_id"]]["snipers"].get(pid)
                            if sn and (sn["first_action_t"] is None or (sn["first_action_kind"] or "").startswith("ability:")):
                                kpos = ((actor.get("state") or {}).get("game") or {}).get("position")
                                if kpos and kpos.get("x") is not None:
                                    sn["first_action_t"] = round(dt, 2)
                                    sn["first_action_x"] = round(kpos["x"], 1)
                                    sn["first_action_y"] = round(kpos["y"], 1)
                                    sn["first_action_callout"] = nearest_callout(mkey, kpos["x"], kpos["y"])[0]
                                    sn["first_action_kind"] = "damage"

                    elif etype == "player-killed-player":
                        actor = ev.get("actor") or {}
                        target = ev.get("target") or {}
                        kpid = str(actor.get("id") or "")
                        vpid = str(target.get("id") or "")
                        kmeta = cur["players"].get(kpid)
                        vmeta = cur["players"].get(vpid)
                        wk = ((actor.get("stateDelta") or {}).get("game") or {}).get("weaponKills") or {}
                        weapon = next(iter(wk.keys()), "unknown").lower()
                        kpos = ((actor.get("state") or {}).get("game") or {}).get("position")
                        vpos = ((target.get("state") or {}).get("game") or {}).get("position")

                        is_first_kill = cur["first_kill_team_id"] is None
                        if is_first_kill and kmeta:
                            cur["first_kill_team_id"] = kmeta["team_id"]
                            cur["first_kill_time"] = round(dt, 2)
                            cur["first_kill_weapon"] = weapon

                        if kmeta:
                            sn = cur["teams"][kmeta["team_id"]]["snipers"].get(kpid)
                            if sn:
                                if weapon in SNIPER_WEAPONS or weapon == "tour-de-force":
                                    sn["sniper_kills"] += 1
                                if is_first_kill:
                                    sn["first_kill_by_sniper"] = True
                                if kpos and kpos.get("x") is not None and (
                                    sn["first_action_kind"] not in ("kill", "death")
                                ):
                                    sn["first_action_t"] = round(dt, 2)
                                    sn["first_action_x"] = round(kpos["x"], 1)
                                    sn["first_action_y"] = round(kpos["y"], 1)
                                    sn["first_action_callout"] = nearest_callout(mkey, kpos["x"], kpos["y"])[0]
                                    sn["first_action_kind"] = "kill"

                        if vmeta:
                            vsn = cur["teams"][vmeta["team_id"]]["snipers"].get(vpid)
                            if vsn:
                                vsn["died"] = True
                                vsn["death_time"] = round(dt, 2)
                                if is_first_kill:
                                    vsn["first_death_by_sniper"] = True
                                if vpos and vpos.get("x") is not None and vsn["first_action_kind"] is None:
                                    vsn["first_action_t"] = round(dt, 2)
                                    vsn["first_action_x"] = round(vpos["x"], 1)
                                    vsn["first_action_y"] = round(vpos["y"], 1)
                                    vsn["first_action_callout"] = nearest_callout(mkey, vpos["x"], vpos["y"])[0]
                                    vsn["first_action_kind"] = "death"

                        if kmeta and vmeta and kpos and vpos:
                            cur["replay_events"].append(
                                {
                                    "t": round(dt, 1),
                                    "kind": "kill",
                                    "teamId": kmeta["team_id"],
                                    "side": kmeta["side"],
                                    "killer": kmeta["name"],
                                    "victim": vmeta["name"],
                                    "weapon": weapon,
                                    "firstKill": is_first_kill,
                                    "kx": round(kpos["x"], 1),
                                    "ky": round(kpos["y"], 1),
                                    "vx": round(vpos["x"], 1),
                                    "vy": round(vpos["y"], 1),
                                }
                            )

                    elif etype == "player-completed-plantBomb":
                        actor = ev.get("actor") or {}
                        pos = ((actor.get("state") or {}).get("game") or {}).get("position")
                        if pos and pos.get("x") is not None:
                            lbl, sr = nearest_callout(mkey, pos["x"], pos["y"])
                            site = infer_site_from_callout(sr) or lbl
                            cur["plant_site"] = site
                            cur["plant_time"] = round(dt, 2)
                            cur["replay_events"].append(
                                {
                                    "t": round(dt, 1),
                                    "kind": "plant",
                                    "site": site,
                                    "x": round(pos["x"], 1),
                                    "y": round(pos["y"], 1),
                                }
                            )

                    elif etype == "team-won-round":
                        winner_id = str((ev.get("actor") or {}).get("id") or "")
                        finalize_round(winner_id or None)

                    elif etype == "game-ended-round":
                        if cur is not None:
                            finalize_round(None)

    if cur is not None:
        finalize_round(None)

    result = {key: [] for key in ("rounds", "snipers", "casts", "replays")}
    for (gid, _), (_, records) in completed_rounds.items():
        if gid not in rolled_back_games:
            for key, rows in records.items():
                result[key].extend(rows)
    return result


def _extract_worker(task: tuple) -> tuple[str, dict]:
    sid, feed_str, supp_str, vg_list, sched, featured_list = task
    res = extract_series(
        feed_path=pathlib.Path(feed_str),
        supplement_path=pathlib.Path(supp_str) if supp_str else None,
        valid_game_ids=set(vg_list),
        scheduled_start=sched,
        keep_replays_for_teams=set(featured_list),
    )
    return sid, res


def build_cache(
    data_dir: Optional[pathlib.Path] = None,
    cache_path: Optional[pathlib.Path] = None,
    series_limit: Optional[int] = None,
    team_filter_ids: Optional[set[str]] = None,
    workers: Optional[int] = None,
    verbose: bool = True,
) -> dict:
    """Build or rebuild the SQLite analytics cache from local GRID VALORANT feeds."""
    t0 = time.time()
    ddir = pathlib.Path(data_dir) if data_dir else default_data_dir()
    cpath = pathlib.Path(cache_path) if cache_path else default_cache_path()
    cpath.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cpath.with_suffix(".sqlite.tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    conn = sqlite3.connect(str(tmp_path))
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA temp_store=MEMORY")
    conn.executescript(SCHEMA_SQL)

    # 1. Load meta/teams.csv (VALORANT only)
    teams_rows = [
        r for r in csv.DictReader(open(ddir / "meta/teams.csv", encoding="utf-8")) if r["title"] == "val"
    ]
    conn.executemany(
        "INSERT OR REPLACE INTO teams VALUES (?,?,?,?,?,?,?,?)",
        [
            (
                r["team_id"],
                r["name"],
                r["other_names"],
                int(r["series_count"] or 0),
                r["events"],
                classify_circuit(r["events"]),
                r["first_seen"],
                r["last_seen"],
            )
            for r in teams_rows
        ],
    )

    # 2. Load valid finished games from meta/games.csv
    games_rows = [
        r
        for r in csv.DictReader(open(ddir / "meta/games.csv", encoding="utf-8"))
        if r["title"] == "val" and r["session_valid"] == "True" and r["finished"] == "True"
    ]
    valid_games_by_series: dict[str, set[str]] = defaultdict(set)
    series_teams: dict[str, tuple[str, str, str, str]] = {}
    for g in games_rows:
        valid_games_by_series[g["series_id"]].add(g["game_id"])
        series_teams.setdefault(
            g["series_id"],
            (g["team1_id"], g["team1_name"], g["team2_id"], g["team2_name"]),
        )

    conn.executemany(
        "INSERT OR REPLACE INTO games VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        [
            (
                g["game_id"],
                g["series_id"],
                (g["map"] or "").lower(),
                g["patch"],
                g["started_at"],
                g["winner_team_id"],
                g["team1_id"],
                g["team1_name"],
                int(g["team1_score"] or 0),
                g["team2_id"],
                g["team2_name"],
                int(g["team2_score"] or 0),
            )
            for g in games_rows
        ],
    )

    # 3. Prepare series tasks from val/series.csv
    series_rows = list(csv.DictReader(open(ddir / "val/series.csv", encoding="utf-8")))
    if team_filter_ids:
        filtered = []
        for s in series_rows:
            st = series_teams.get(s["series_id"])
            if st and (st[0] in team_filter_ids or st[2] in team_filter_ids):
                filtered.append(s)
        series_rows = filtered
    if series_limit:
        series_rows = series_rows[:series_limit]

    featured_replays = ["79", "3429"]
    tasks: list[tuple] = []
    for s in series_rows:
        sid = s["series_id"]
        vg = valid_games_by_series.get(sid)
        if not vg:
            continue
        feed_path = ddir / s["file"]
        supp_rel = (s.get("ability_supplement") or "").strip()
        supp_path = (ddir / supp_rel) if supp_rel else None
        if not feed_path.exists():
            continue
        st = series_teams.get(sid, ("", "", "", ""))
        conn.execute(
            "INSERT OR REPLACE INTO series_index VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                sid,
                s["event"],
                s["stage"],
                s["scheduled_start"],
                st[0],
                st[1],
                st[2],
                st[3],
                len(vg),
                1 if (supp_path and supp_path.exists()) else 0,
            ),
        )
        tasks.append(
            (
                sid,
                str(feed_path),
                str(supp_path) if (supp_path and supp_path.exists()) else None,
                sorted(vg),
                s["scheduled_start"],
                featured_replays,
            )
        )

    total_rounds = 0
    total_snipers = 0
    total_casts = 0
    total_replays = 0
    processed_series = 0
    n_workers = workers if workers is not None else min(6, max(1, (os.cpu_count() or 4) - 1))

    def _insert(extracted: dict):
        nonlocal total_rounds, total_snipers, total_casts, total_replays, processed_series
        if extracted["rounds"]:
            conn.executemany(
                "INSERT INTO rounds (series_id, game_id, map, scheduled_start, round_num, team_id, opponent_id, side, won, avg_loadout, team_money, econ_tier, has_operator, has_outlaw, has_marshal, plant_site, plant_time, first_kill_team_id, first_kill_time, first_kill_weapon) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                extracted["rounds"],
            )
            total_rounds += len(extracted["rounds"])
        if extracted["snipers"]:
            conn.executemany(
                "INSERT INTO sniper_rounds (series_id, game_id, map, scheduled_start, round_num, team_id, opponent_id, side, player_id, player_name, agent, weapon, loadout_value, money_left, team_avg_loadout, freeze_x, freeze_y, freeze_callout, first_action_t, first_action_x, first_action_y, first_action_callout, first_action_kind, sniper_kills, first_kill_by_sniper, first_death_by_sniper, died, death_time, round_won, paired_utils_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                extracted["snipers"],
            )
            total_snipers += len(extracted["snipers"])
        if extracted["casts"]:
            conn.executemany(
                "INSERT INTO ability_casts (series_id, game_id, map, scheduled_start, round_num, team_id, side, player_id, player_name, agent, ability, category, slot, t_round, x, y, z, vx, vy, vz, callout, super_region, quality, team_has_op, round_won) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                extracted["casts"],
            )
            total_casts += len(extracted["casts"])
        if extracted["replays"]:
            conn.executemany(
                "INSERT INTO round_replays (series_id, game_id, map, round_num, team_id, opponent_id, side, has_operator, summary, events_json) VALUES (?,?,?,?,?,?,?,?,?,?)",
                extracted["replays"],
            )
            total_replays += len(extracted["replays"])
        processed_series += 1

    if n_workers <= 1 or len(tasks) <= 4:
        for idx, tk in enumerate(tasks, 1):
            _, extracted = _extract_worker(tk)
            _insert(extracted)
            if idx % 100 == 0:
                conn.commit()
                if verbose:
                    print(
                        f"[ingest] {idx}/{len(tasks)} series | rounds={total_rounds} snipers={total_snipers} casts={total_casts} ({time.time()-t0:.1f}s)",
                        flush=True,
                    )
    else:
        with ProcessPoolExecutor(max_workers=n_workers) as pool:
            futs = [pool.submit(_extract_worker, tk) for tk in tasks]
            for idx, fut in enumerate(as_completed(futs), 1):
                _, extracted = fut.result()
                _insert(extracted)
                if idx % 100 == 0 or idx == len(tasks):
                    conn.commit()
                    if verbose:
                        print(
                            f"[ingest] {idx}/{len(tasks)} series | rounds={total_rounds} snipers={total_snipers} casts={total_casts} ({time.time()-t0:.1f}s)",
                            flush=True,
                        )

    elapsed = round(time.time() - t0, 2)
    meta = {
        "mode": "real_grid",
        "built_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "series_processed": str(processed_series),
        "rounds_rows": str(total_rounds),
        "sniper_rows": str(total_snipers),
        "ability_casts": str(total_casts),
        "replays": str(total_replays),
        "build_seconds": str(elapsed),
    }
    conn.executemany("INSERT OR REPLACE INTO metadata VALUES (?,?)", list(meta.items()))
    conn.commit()
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    conn.execute("PRAGMA journal_mode=DELETE")
    chk = conn.execute("PRAGMA quick_check").fetchone()[0]
    conn.close()
    if chk != "ok":
        raise RuntimeError(f"SQLite integrity check failed: {chk}")
    tmp_path.replace(cpath)
    return {**meta, "cache_path": str(cpath)}


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Build CounterCall SQLite cache from local GRID VALORANT data.")
    parser.add_argument("--data-dir", type=str, default=None)
    parser.add_argument("--cache-path", type=str, default=None)
    parser.add_argument("--limit", type=int, default=None)
    args = parser.parse_args()
    summary = build_cache(
        data_dir=pathlib.Path(args.data_dir) if args.data_dir else None,
        cache_path=pathlib.Path(args.cache_path) if args.cache_path else None,
        series_limit=args.limit,
    )
    print(json.dumps(summary, indent=2))
