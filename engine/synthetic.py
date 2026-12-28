"""100% synthetic VALORANT tactical league generator for public 0-login demo & tests.

Contains ZERO GRID data, ZERO real team/player/series IDs, and ZERO real match statistics.
Uses official map callout geometry from engine/data/maps.json to generate realistic,
deterministic tactical patterns (Operator anchors, Utility-to-Op syncs, opening setups,
multi-series drift, and 2D round replays) so judges can test the entire UI & API in 10 seconds
without installing or cloning GRID data.
"""

from __future__ import annotations

import json
import math
import pathlib
import random
import sqlite3
from datetime import UTC, datetime, timedelta

from engine.ingest import SCHEMA_SQL, classify_econ
from engine.maps import ability_category, infer_site_from_callout, load_maps, nearest_callout

SYNTHETIC_TEAMS = [
    {
        "team_id": "SYN-C9",
        "name": "Stratos Blue (Demo)",
        "circuit": "VCT",
        "roster": [
            ("SYN-P1", "Vex", "jett", True),
            ("SYN-P2", "Kova", "omen", False),
            ("SYN-P3", "Riven", "sova", False),
            ("SYN-P4", "Tali", "cypher", False),
            ("SYN-P5", "Miro", "breach", False),
        ],
    },
    {
        "team_id": "SYN-GC",
        "name": "Stratos Nova GC (Demo)",
        "circuit": "Game Changers",
        "roster": [
            ("SYN-G1", "Lyra", "chamber", True),
            ("SYN-G2", "Sora", "astra", False),
            ("SYN-G3", "Nyx", "fade", False),
            ("SYN-G4", "Cael", "killjoy", False),
            ("SYN-G5", "Juno", "kayo", False),
        ],
    },
    {
        "team_id": "SYN-VPR",
        "name": "Apex Meridian (Demo)",
        "circuit": "VCT",
        "roster": [
            ("SYN-M1", "Quillfen", "jett", True),
            ("SYN-M2", "Dune", "omen", False),
            ("SYN-M3", "Flint", "sova", False),
            ("SYN-M4", "Warden", "cypher", False),
            ("SYN-M5", "Pulse", "breach", False),
        ],
    },
    {
        "team_id": "SYN-KRN",
        "name": "Helios Five (Demo)",
        "circuit": "VCT",
        "roster": [
            ("SYN-H1", "Zeph", "yoru", True),
            ("SYN-H2", "Brambleix", "viper", False),
            ("SYN-H3", "Lark", "skye", False),
            ("SYN-H4", "Rook", "killjoy", False),
            ("SYN-H5", "Drift", "tejo", False),
        ],
    },
    {
        "team_id": "SYN-AUR",
        "name": "Aurora Red GC (Demo)",
        "circuit": "Game Changers",
        "roster": [
            ("SYN-A1", "Valk", "jett", True),
            ("SYN-A2", "MIST", "omen", False),
            ("SYN-A3", "Echo", "sova", False),
            ("SYN-A4", "Kite", "cypher", False),
            ("SYN-A5", "Bram", "breach", False),
        ],
    },
]

AGENT_ABILITIES = {
    "jett": [("tailwind", "ABILITY_1"), ("cloudburst", "ABILITY_2")],
    "chamber": [("rendezvous", "ABILITY_1"), ("trademark", "ABILITY_2")],
    "yoru": [("gatecrash", "ABILITY_1"), ("blindside", "ABILITY_2")],
    "omen": [("dark-cover", "ABILITY_1"), ("paranoia", "ABILITY_2")],
    "astra": [("nebula", "ABILITY_1"), ("gravity-well", "ABILITY_2")],
    "viper": [("toxic-screen", "ABILITY_1"), ("poison-cloud", "ABILITY_2")],
    "sova": [("recon-bolt", "ABILITY_1"), ("owl-drone", "ABILITY_2")],
    "fade": [("haunt", "ABILITY_1"), ("prowler", "ABILITY_2")],
    "skye": [("guiding-light", "ABILITY_1"), ("trailblazer", "ABILITY_2")],
    "cypher": [("trapwire", "ABILITY_1"), ("spycam", "ABILITY_2")],
    "killjoy": [("turret", "ABILITY_1"), ("alarmbot", "ABILITY_2")],
    "breach": [("flashpoint", "ABILITY_1"), ("fault-line", "ABILITY_2")],
    "kayo": [("zero-point", "ABILITY_1"), ("flash-drive", "ABILITY_2")],
    "tejo": [("guided-salvo", "ABILITY_1"), ("stealth-drone", "ABILITY_2")],
}

DEMO_MAPS = ["haven", "lotus", "ascent", "pearl", "split", "bind"]


def build_synthetic_db(db_path: pathlib.Path, seed: int = 20260112) -> dict:
    """Create a deterministic, self-contained synthetic SQLite database."""
    rng = random.Random(seed)
    maps = load_maps()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if db_path.exists():
        db_path.unlink()

    conn = sqlite3.connect(str(db_path))
    conn.executescript(SCHEMA_SQL)

    base_dt = datetime(2026, 2, 1, 18, 0, 0)

    # Insert teams
    for t in SYNTHETIC_TEAMS:
        conn.execute(
            "INSERT INTO teams VALUES (?,?,?,?,?,?,?,?)",
            (
                t["team_id"],
                t["name"],
                "",
                12,
                f"Synthetic League {t['circuit']} 2026",
                t["circuit"],
                "2026-02-01T18:00:00Z",
                "2026-08-15T18:00:00Z",
            ),
        )

    # Pick signature tactical anchors per (team, map, side) from real map callouts
    anchors: dict[tuple[str, str, str], dict] = {}
    for t in SYNTHETIC_TEAMS:
        for mkey in DEMO_MAPS:
            callouts = maps[mkey]["callouts"]
            site_callouts = [c for c in callouts if c["superRegion"] in ("A", "B", "C", "Mid")]
            if len(site_callouts) < 6:
                site_callouts = callouts
            for side in ("defender", "attacker"):
                picks = rng.sample(site_callouts, min(5, len(site_callouts)))
                anchors[(t["team_id"], mkey, side)] = {
                    "op_primary": picks[0],
                    "op_secondary": picks[1],
                    "sync_util": picks[2],
                    "trap_spot": picks[3],
                    "alt_util": picks[4 % len(picks)],
                    "op_bias": rng.uniform(0.24, 0.42) if side == "defender" else rng.uniform(0.08, 0.18),
                }

    matchups = [
        (0, 2), (0, 3), (2, 3), (0, 2), (0, 3), (2, 3),
        (1, 4), (1, 4), (1, 4), (1, 4),
    ]

    rounds_rows = []
    sniper_rows = []
    casts_rows = []
    replays_rows = []
    series_counter = 900001
    game_counter = 1

    for m_idx, (i1, i2) in enumerate(matchups):
        t1 = SYNTHETIC_TEAMS[i1]
        t2 = SYNTHETIC_TEAMS[i2]
        sid = str(series_counter + m_idx)
        sched = (base_dt + timedelta(days=m_idx * 9)).isoformat() + "Z"
        series_maps = [DEMO_MAPS[(m_idx * 2) % len(DEMO_MAPS)], DEMO_MAPS[(m_idx * 2 + 1) % len(DEMO_MAPS)]]

        conn.execute(
            "INSERT INTO series_index VALUES (?,?,?,?,?,?,?,?,?,?)",
            (sid, f"Synthetic {t1['circuit']} 2026", "Playoffs", sched, t1["team_id"], t1["name"], t2["team_id"], t2["name"], len(series_maps), 1),
        )

        for g_idx, mkey in enumerate(series_maps, 1):
            gid = f"SYN-G-{game_counter}"
            game_counter += 1
            callouts = maps[mkey]["callouts"]
            site_spots = [c for c in callouts if c["region"].lower() == "site"] or callouts[:2]
            t1_score = 0
            t2_score = 0

            for rnum in range(1, 23):
                t1_side = "defender" if rnum <= 12 else "attacker"
                t2_side = "attacker" if t1_side == "defender" else "defender"
                sides = [(t1, t2, t1_side), (t2, t1, t2_side)]

                winner_tid = t1["team_id"] if rng.random() < 0.52 else t2["team_id"]
                if winner_tid == t1["team_id"]:
                    t1_score += 1
                else:
                    t2_score += 1

                plant_c = rng.choice(site_spots) if rng.random() < 0.65 else None
                plant_site = infer_site_from_callout(plant_c["superRegion"]) if plant_c else None
                plant_time = round(rng.uniform(34.0, 68.0), 1) if plant_c else None

                replay_events = []

                for tm, opp, side in sides:
                    tid = tm["team_id"]
                    anc = anchors[(tid, mkey, side)]
                    if rnum in (1, 13):
                        avg_loadout = 800.0
                    elif rnum in (2, 14):
                        avg_loadout = rng.uniform(2500, 3400)
                    else:
                        avg_loadout = rng.uniform(3600, 4950)

                    is_full = avg_loadout >= 3900
                    has_op = 1 if (is_full and rng.random() < anc["op_bias"]) else 0
                    has_outlaw = 1 if (not has_op and rnum in (2, 5, 14, 17) and rng.random() < 0.25) else 0
                    won = 1 if tid == winner_tid else 0

                    # Generate teammate utility casts first so Op-sync can pair with them
                    team_round_casts = []
                    op_spot_c = anc["op_primary"] if rng.random() < 0.72 else anc["op_secondary"]
                    op_t = round(rng.uniform(6.5, 14.5), 1)

                    for pid, pname, agent, is_awper in tm["roster"]:
                        ab_list = AGENT_ABILITIES.get(agent, [("recon-bolt", "ABILITY_1")])
                        ab_id, slot = ab_list[0]
                        cat = ability_category(ab_id)

                        # Choose callout based on role
                        if is_awper:
                            spot = op_spot_c
                            t_cast = round(op_t + rng.uniform(0.5, 3.0), 1)
                        elif cat in ("smoke", "flash", "recon", "stun"):
                            spot = anc["sync_util"] if rng.random() < 0.78 else anc["alt_util"]
                            t_cast = round(op_t + rng.uniform(-3.0, 2.0), 1) if has_op else round(rng.uniform(3.5, 16.0), 1)
                        else:
                            spot = anc["trap_spot"] if rng.random() < 0.80 else anc["alt_util"]
                            t_cast = round(rng.uniform(1.2, 7.0), 1)

                        t_cast = max(0.6, t_cast)
                        cx = spot["x"] + rng.gauss(0, 140)
                        cy = spot["y"] + rng.gauss(0, 140)
                        # Aim vector directed roughly toward center of map / op spot
                        target_c = op_spot_c if not is_awper else site_spots[0]
                        dx = target_c["x"] - cx + rng.gauss(0, 220)
                        dy = target_c["y"] - cy + rng.gauss(0, 220)
                        dn = max(1.0, math.hypot(dx, dy))
                        vx, vy = dx / dn, dy / dn
                        clbl, sreg = nearest_callout(mkey, cx, cy)

                        if rng.random() < 0.82:
                            casts_rows.append(
                                (
                                    sid, gid, mkey, sched, rnum, tid, side,
                                    pid, pname, agent, ab_id, cat, slot,
                                    t_cast, round(cx, 1), round(cy, 1), 220.0,
                                    round(vx, 4), round(vy, 4), 0.0,
                                    clbl, sreg, "ok", has_op, won,
                                )
                            )
                            team_round_casts.append(
                                {
                                    "player": pname, "agent": agent, "ability": ab_id,
                                    "category": cat, "t": t_cast, "callout": clbl,
                                    "x": round(cx, 1), "y": round(cy, 1),
                                    "vx": round(vx, 3), "vy": round(vy, 3),
                                    "is_awper": is_awper,
                                }
                            )
                            replay_events.append(
                                {
                                    "t": t_cast, "kind": "ability", "teamId": tid, "side": side,
                                    "player": pname, "agent": agent, "ability": ab_id, "category": cat,
                                    "x": round(cx, 1), "y": round(cy, 1), "vx": round(vx, 3), "vy": round(vy, 3),
                                    "callout": clbl,
                                }
                            )

                    if has_op or has_outlaw:
                        awper = next(p for p in tm["roster"] if p[3])
                        pid, pname, agent, _ = awper
                        weapon = "operator" if has_op else "outlaw"
                        ox = op_spot_c["x"] + rng.gauss(0, 160)
                        oy = op_spot_c["y"] + rng.gauss(0, 160)
                        oclbl, _ = nearest_callout(mkey, ox, oy)
                        fk = 1 if rng.random() < (0.38 if weapon == "operator" else 0.24) else 0
                        fd = 1 if (not fk and rng.random() < 0.14) else 0
                        sk = fk + (1 if rng.random() < 0.45 else 0)
                        died = 1 if (fd or (not won and rng.random() < 0.72)) else 0
                        paired = [
                            {k: v for k, v in u.items() if k != "is_awper"}
                            for u in team_round_casts
                            if not u["is_awper"] and abs(u["t"] - op_t) <= 6.5
                        ][:5]
                        sniper_rows.append(
                            (
                                sid, gid, mkey, sched, rnum, tid, opp["team_id"], side,
                                pid, pname, agent, weapon,
                                5700 if weapon == "operator" else 3400,
                                int(rng.uniform(400, 2600)),
                                round(avg_loadout, 1),
                                round(ox, 1), round(oy, 1), oclbl,
                                op_t, round(ox, 1), round(oy, 1), oclbl,
                                "kill" if fk else "damage",
                                sk, fk, fd, died, round(op_t + 14.0, 1) if died else None,
                                won, json.dumps(paired, separators=(",", ":")),
                            )
                        )
                        if fk:
                            vx_pos = ox + rng.gauss(0, 750)
                            vy_pos = oy + rng.gauss(0, 750)
                            replay_events.append(
                                {
                                    "t": round(op_t + 0.8, 1), "kind": "kill", "teamId": tid, "side": side,
                                    "killer": pname, "victim": opp["roster"][0][1], "weapon": weapon,
                                    "firstKill": True, "kx": round(ox, 1), "ky": round(oy, 1),
                                    "vx": round(vx_pos, 1), "vy": round(vy_pos, 1),
                                }
                            )

                    rounds_rows.append(
                        (
                            sid, gid, mkey, sched, rnum, tid, opp["team_id"], side, won,
                            round(avg_loadout, 1), round(avg_loadout * 2.2, 1),
                            classify_econ(avg_loadout, rnum), has_op, has_outlaw, 0,
                            plant_site, plant_time,
                            winner_tid, round(op_t + 0.8, 1), "operator" if has_op else "vandal",
                        )
                    )

                if plant_c:
                    replay_events.append(
                        {"t": plant_time, "kind": "plant", "site": plant_site, "x": plant_c["x"], "y": plant_c["y"]}
                    )

                replay_events.sort(key=lambda e: e["t"])
                if rnum in (4, 7, 10, 16, 19):
                    for tm, opp, side in sides:
                        replays_rows.append(
                            (
                                sid, gid, mkey, rnum, tm["team_id"], opp["team_id"], side,
                                1 if rnum in (4, 7, 10) else 0,
                                f"R{rnum} {side.upper()} · {'WIN' if tm['team_id']==winner_tid else 'LOSS'} · Synthetic Replay",
                                json.dumps(replay_events, separators=(",", ":")),
                            )
                        )

            conn.execute(
                "INSERT INTO games VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    gid, sid, mkey, "10.04", sched,
                    t1["team_id"] if t1_score >= t2_score else t2["team_id"],
                    t1["team_id"], t1["name"], t1_score,
                    t2["team_id"], t2["name"], t2_score,
                ),
            )

    conn.executemany(
        "INSERT INTO rounds (series_id, game_id, map, scheduled_start, round_num, team_id, opponent_id, side, won, avg_loadout, team_money, econ_tier, has_operator, has_outlaw, has_marshal, plant_site, plant_time, first_kill_team_id, first_kill_time, first_kill_weapon) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        rounds_rows,
    )
    conn.executemany(
        "INSERT INTO sniper_rounds (series_id, game_id, map, scheduled_start, round_num, team_id, opponent_id, side, player_id, player_name, agent, weapon, loadout_value, money_left, team_avg_loadout, freeze_x, freeze_y, freeze_callout, first_action_t, first_action_x, first_action_y, first_action_callout, first_action_kind, sniper_kills, first_kill_by_sniper, first_death_by_sniper, died, death_time, round_won, paired_utils_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        sniper_rows,
    )
    conn.executemany(
        "INSERT INTO ability_casts (series_id, game_id, map, scheduled_start, round_num, team_id, side, player_id, player_name, agent, ability, category, slot, t_round, x, y, z, vx, vy, vz, callout, super_region, quality, team_has_op, round_won) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        casts_rows,
    )
    conn.executemany(
        "INSERT INTO round_replays (series_id, game_id, map, round_num, team_id, opponent_id, side, has_operator, summary, events_json) VALUES (?,?,?,?,?,?,?,?,?,?)",
        replays_rows,
    )

    meta = {
        "mode": "synthetic_demo",
        "built_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "series_processed": str(len(matchups)),
        "rounds_rows": str(len(rounds_rows)),
        "sniper_rows": str(len(sniper_rows)),
        "ability_casts": str(len(casts_rows)),
        "replays": str(len(replays_rows)),
        "build_seconds": "0.1",
    }
    conn.executemany("INSERT OR REPLACE INTO metadata VALUES (?,?)", list(meta.items()))
    conn.commit()
    conn.close()
    return {**meta, "cache_path": str(db_path)}
