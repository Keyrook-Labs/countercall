"""100% synthetic VALORANT tactical league generator for public 0-login demo & tests.

Contains ZERO GRID data, ZERO real team/player/series IDs, and ZERO real match statistics.
Uses official map callout geometry from engine/data/maps.json to generate realistic,
deterministic tactical patterns (Operator anchors, Utility-to-Op syncs, opening setups,
multi-series drift, and 2D round replays) so judges can test the entire UI & API in 10 seconds
without installing or cloning GRID data.

The two flagship squads play their primary maps in four series each, so walk-forward can score
them. Their habits repeat, with scripted changes of look so that not every prediction lands.
"""

from __future__ import annotations

import json
import math
import pathlib
import random
import sqlite3
from collections import Counter
from datetime import UTC, datetime, timedelta

from engine.ingest import SCHEMA_SQL, classify_econ
from engine.maps import ability_category, infer_site_from_callout, load_maps, nearest_callout

SYNTHETIC_OWN_SQUADS = ("SYN-C9", "SYN-GC")

SYNTHETIC_TEAMS = [
    {
        "team_id": "SYN-C9",
        "name": "Stratos Blue (Demo)",
        "circuit": "VCT",
        "roster": [
            ("SYN-P1", "Vexlume", "jett", True),
            ("SYN-P2", "Kovafold", "omen", False),
            ("SYN-P3", "Rivenfern", "sova", False),
            ("SYN-P4", "Talivane", "cypher", False),
            ("SYN-P5", "Mirolatch", "breach", False),
        ],
    },
    {
        "team_id": "SYN-GC",
        "name": "Stratos Nova GC (Demo)",
        "circuit": "Game Changers",
        "roster": [
            ("SYN-G1", "Lyravolt", "chamber", True),
            ("SYN-G2", "Soraknot", "astra", False),
            ("SYN-G3", "Nyxweft", "fade", False),
            ("SYN-G4", "Caelpin", "killjoy", False),
            ("SYN-G5", "Junospan", "kayo", False),
        ],
    },
    {
        "team_id": "SYN-VPR",
        "name": "Apex Meridian (Demo)",
        "circuit": "VCT",
        "roster": [
            ("SYN-M1", "Quillfen", "jett", True),
            ("SYN-M2", "Dunefletch", "omen", False),
            ("SYN-M3", "Flintwale", "sova", False),
            ("SYN-M4", "Wardenreed", "cypher", False),
            ("SYN-M5", "Pulsebirch", "breach", False),
        ],
    },
    {
        "team_id": "SYN-KRN",
        "name": "Helios Five (Demo)",
        "circuit": "VCT",
        "roster": [
            ("SYN-H1", "Zephgrove", "yoru", True),
            ("SYN-H2", "Brambleix", "viper", False),
            ("SYN-H3", "Larkbevel", "skye", False),
            ("SYN-H4", "Rookfen", "killjoy", False),
            ("SYN-H5", "Driftweld", "tejo", False),
        ],
    },
    {
        "team_id": "SYN-AUR",
        "name": "Aurora Red GC (Demo)",
        "circuit": "Game Changers",
        "roster": [
            ("SYN-A1", "Valkchime", "jett", True),
            ("SYN-A2", "Misthewn", "omen", False),
            ("SYN-A3", "Echofinch", "sova", False),
            ("SYN-A4", "Kitesill", "cypher", False),
            ("SYN-A5", "Bramskein", "breach", False),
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

# (team 1, team 2, maps) by index into SYNTHETIC_TEAMS, in date order, nine days apart. The first ten
# series are the original round-robin; the rest bring each flagship squad to four series per primary map.
ROUND_ROBIN_SERIES = 10
SERIES_CALENDAR = [
    (0, 2, ("haven", "lotus")),
    (0, 3, ("ascent", "pearl")),
    (2, 3, ("split", "bind")),
    (0, 2, ("haven", "lotus")),
    (0, 3, ("ascent", "pearl")),
    (2, 3, ("split", "bind")),
    (1, 4, ("haven", "lotus")),
    (1, 4, ("ascent", "pearl")),
    (1, 4, ("split", "bind")),
    (1, 4, ("haven", "lotus")),
    (1, 4, ("lotus", "ascent")),
    (1, 4, ("haven", "ascent")),
    (1, 4, ("lotus", "haven", "ascent")),
    (0, 3, ("pearl", "ascent", "bind")),
    (2, 3, ("pearl", "ascent", "bind")),
]

# Scripted, invented habits for the flagship squads on their primary maps (callouts are map geometry).
#   perches   (holds at, watches, support from): signature, second, off-angle, rotation-only spot
#   sentinel  where traps and the rest go
#   buys      Operator rounds in each of the squad's four series on the map
#   rotate    series (0-3) in which the Operator abandons the usual perches
#   reset     series (0-3) in which every player switches to their other ability
FLAGSHIP_HABITS: dict[tuple[str, str, str], dict] = {
    ("SYN-AUR", "lotus", "defender"): {
        "perches": [("A Door", "A Main", "A Tree"), ("C Hall", "C Bend", "C Site"),
                    ("B Upper", "B Main", "B Site"), ("A Stairs", "A Root", "A Top")],
        "sentinel": "C Site", "buys": (3, 4, 3, 3), "rotate": 2,
    },
    ("SYN-AUR", "lotus", "attacker"): {
        "perches": [("A Root", "A Door", "A Main"), ("B Pillars", "B Site", "B Main"),
                    ("C Mound", "C Main", "C Door"), ("A Lobby", "A Main", "A Rubble")],
        "sentinel": "C Lobby", "buys": (2, 2, 2, 2), "reset": 3,
    },
    ("SYN-AUR", "haven", "defender"): {
        "perches": [("C Site", "C Long", "C Window"), ("A Site", "A Long", "A Tower"),
                    ("B Site", "Mid Courtyard", "Back"), ("C Window", "Mid Doors", "C Garage")],
        "sentinel": "A Link", "buys": (3, 3, 2, 3),
    },
    ("SYN-AUR", "haven", "attacker"): {
        "perches": [("C Long", "C Site", "Cubby"), ("Mid Courtyard", "C Window", "Mid Window"),
                    ("A Lobby", "A Long", "A Sewer"), ("Mid Window", "Mid Doors", "A Garden")],
        "sentinel": "C Lobby", "buys": (1, 2, 2, 1), "rotate": 3,
    },
    ("SYN-AUR", "ascent", "defender"): {
        "perches": [("A Site", "A Main", "A Window"), ("B Site", "B Main", "Boat House"),
                    ("Mid Bottom", "Mid Catwalk", "Mid Market"), ("A Rafters", "A Tree", "A Garden")],
        "sentinel": "B Main", "buys": (2, 2, 2, 2), "reset": 2,
    },
    ("SYN-AUR", "ascent", "attacker"): {
        "perches": [("A Main", "A Site", "A Lobby"), ("Mid Top", "Mid Catwalk", "Mid Courtyard"),
                    ("B Main", "B Site", "B Lobby"), ("B Lobby", "Mid Courtyard", "Mid Link")],
        "sentinel": "Mid Link", "buys": (2, 1, 2, 1), "rotate": 2,
    },
    ("SYN-KRN", "pearl", "defender"): {
        "perches": [("A Dugout", "A Main", "A Site"), ("Mid Doors", "Mid Plaza", "B Link"),
                    ("B Screen", "B Main", "B Hall"), ("A Flowers", "A Site", "A Secret")],
        "sentinel": "B Site", "buys": (3, 3, 3, 3), "rotate": 3,
    },
    ("SYN-KRN", "pearl", "attacker"): {
        "perches": [("Mid Plaza", "Mid Doors", "Mid Top"), ("A Restaurant", "A Link", "Art"),
                    ("B Main", "B Site", "B Ramp"), ("Mid Top", "B Link", "Mid Plaza")],
        "sentinel": "B Ramp", "buys": (2, 2, 2, 2), "reset": 2,
    },
    ("SYN-KRN", "ascent", "defender"): {
        "perches": [("B Site", "B Main", "Mid Market"), ("A Site", "A Main", "A Rafters"),
                    ("Mid Courtyard", "Mid Bottom", "Mid Cubby"), ("A Window", "A Tree", "A Garden")],
        "sentinel": "A Rafters", "buys": (2, 3, 2, 2),
    },
    ("SYN-KRN", "ascent", "attacker"): {
        "perches": [("Mid Courtyard", "Mid Link", "Mid Top"), ("A Main", "A Site", "A Lobby"),
                    ("B Main", "B Site", "B Lobby"), ("A Lobby", "A Tree", "Mid Catwalk")],
        "sentinel": "B Lobby", "buys": (1, 2, 1, 2), "rotate": 2,
    },
    ("SYN-KRN", "bind", "defender"): {
        "perches": [("A Site", "A Short", "A Bath"), ("B Site", "B Long", "B Hall"),
                    ("A Lamps", "A Cubby", "A Tower"), ("B Window", "B Short", "B Garden")],
        "sentinel": "B Elbow", "buys": (2, 2, 3, 2), "rotate": 3,
    },
    ("SYN-KRN", "bind", "attacker"): {
        "perches": [("A Lobby", "A Site", "Attacker Side Cave"), ("B Long", "B Site", "B Fountain"),
                    ("A Short", "A Site", "A Cubby"), ("B Short", "B Link", "B Exit")],
        "sentinel": "B Fountain", "buys": (3, 2, 2, 1),
    },
}

ROTATION_PERCH = 3


def _drift(rng: random.Random, planned: dict, callouts: list[dict]) -> dict:
    """A neighbouring callout within 30 m: utility does not land on the same spot every round."""
    near = [
        c
        for c in callouts
        if c is not planned
        and c["superRegion"] in ("A", "B", "C", "Mid")
        and math.hypot(c["x"] - planned["x"], c["y"] - planned["y"]) <= 3000
    ]
    return rng.choice(near) if near else planned


def side_in_round(team_slot: int, rnum: int) -> str:
    """Team 1 defends the first half; team 2 (every flagship squad) attacks it."""
    return "defender" if (rnum <= 12) == (team_slot == 0) else "attacker"


class _SquadHabits:
    """How a squad buys, where it holds and what it looks at. League sides follow sampled anchors."""

    # Share of the Operator holder's casts that carry a position and view; real supplements have gaps.
    holder_record_rate = 0.82

    def __init__(self, anchor: dict, site_spots: list[dict]):
        self.anchor = anchor
        self.site_spots = site_spots

    def loadout(self, rng: random.Random, rnum: int) -> float:
        return rng.uniform(3600, 4950)

    def buys_operator(self, rng: random.Random, rnum: int, loadout: float) -> bool:
        return loadout >= 3900 and rng.random() < self.anchor["op_bias"]

    def perch(self, rng: random.Random, rnum: int) -> tuple[dict, dict, dict]:
        """(where the Operator holds, what utility is aimed at, where support utility comes from)."""
        spot = self.anchor["op_primary"] if rng.random() < 0.72 else self.anchor["op_secondary"]
        return spot, spot, self.anchor["sync_util"]

    def ability(self, rng: random.Random, abilities: list[tuple[str, str]]) -> tuple[str, str]:
        return abilities[0]

    def support_spot(self, rng: random.Random, planned: dict) -> dict:
        return planned if rng.random() < 0.78 else self.anchor["alt_util"]

    def sentinel_spot(self, rng: random.Random) -> dict:
        return self.anchor["trap_spot"] if rng.random() < 0.80 else self.anchor["alt_util"]

    def holder_view(self, rng: random.Random, watch: dict) -> dict:
        return self.site_spots[0]

    def victim_position(self, rng: random.Random, x: float, y: float, watch: dict) -> tuple[float, float]:
        return x + rng.gauss(0, 750), y + rng.gauss(0, 750)


class _LateSeasonHabits(_SquadHabits):
    """League sides after the round-robin: sometimes a new Operator spot, sometimes improvised utility."""

    def __init__(self, anchor: dict, site_spots: list[dict], *, callouts: list[dict], new_op_spot: bool):
        super().__init__(anchor, site_spots)
        self.callouts = callouts
        self.new_op_spot = new_op_spot

    def perch(self, rng: random.Random, rnum: int) -> tuple[dict, dict, dict]:
        if self.new_op_spot:
            return self.anchor["alt_util"], self.anchor["alt_util"], self.anchor["sync_util"]
        return super().perch(rng, rnum)

    def support_spot(self, rng: random.Random, planned: dict) -> dict:
        spot = super().support_spot(rng, planned)
        return _drift(rng, spot, self.callouts) if rng.random() < 0.3 else spot

    def sentinel_spot(self, rng: random.Random) -> dict:
        spot = super().sentinel_spot(rng)
        return _drift(rng, spot, self.callouts) if rng.random() < 0.3 else spot


class _FlagshipHabits(_SquadHabits):
    """One series of a flagship squad on one primary map-side, following FLAGSHIP_HABITS."""

    # Sightlines rest on the holder's views, so the demo's showcase squads never lose one to a gap.
    holder_record_rate = 1.0

    def __init__(
        self,
        anchor: dict,
        site_spots: list[dict],
        habit: dict,
        *,
        rng: random.Random,
        callouts: dict[str, dict],
        half: list[int],
        series_no: int,
    ):
        super().__init__(anchor, site_spots)
        self.sentinel = callouts[habit["sentinel"]]
        self.callouts = list(callouts.values())
        self.reset = habit.get("reset") == series_no
        perches = [tuple(callouts[label] for label in perch) for perch in habit["perches"]]
        self.signature = perches[0]

        # The first two rounds of a half are the pistol and its follow-up, so no Operator there.
        buy_rounds = sorted(rng.sample(half[2:], habit["buys"][series_no]))
        if habit.get("rotate") == series_no:
            order = [ROTATION_PERCH] * len(buy_rounds)
        else:
            # Always the signature spot once, then the second spot, the off-angle and the signature again.
            order = [0] + [(1, 2, 0)[(series_no + i) % 3] for i in range(len(buy_rounds) - 1)]
        self.op_perches = {rnum: perches[i] for rnum, i in zip(buy_rounds, order)}

    def loadout(self, rng: random.Random, rnum: int) -> float:
        return rng.uniform(3900 if rnum in self.op_perches else 3600, 4950)

    def buys_operator(self, rng: random.Random, rnum: int, loadout: float) -> bool:
        return rnum in self.op_perches

    def perch(self, rng: random.Random, rnum: int) -> tuple[dict, dict, dict]:
        return self.op_perches.get(rnum, self.signature)

    def ability(self, rng: random.Random, abilities: list[tuple[str, str]]) -> tuple[str, str]:
        return abilities[1 if self.reset or rng.random() < 0.15 else 0]

    def support_spot(self, rng: random.Random, planned: dict) -> dict:
        return planned if rng.random() < 0.72 else _drift(rng, planned, self.callouts)

    def sentinel_spot(self, rng: random.Random) -> dict:
        return self.sentinel if rng.random() < 0.80 else _drift(rng, self.sentinel, self.callouts)

    def holder_view(self, rng: random.Random, watch: dict) -> dict:
        return watch if rng.random() < 0.85 else self.site_spots[0]

    def victim_position(self, rng: random.Random, x: float, y: float, watch: dict) -> tuple[float, float]:
        return watch["x"] + rng.gauss(0, 250), watch["y"] + rng.gauss(0, 250)


def _play_side(
    rng: random.Random,
    habits: _SquadHabits,
    *,
    sid: str,
    gid: str,
    mkey: str,
    sched: str,
    rnum: int,
    team: dict,
    opp: dict,
    side: str,
    winner_tid: str,
    plant_site: str | None,
    plant_time: float | None,
) -> dict:
    """One team's round: its round row, utility casts, sniper row and replay events."""
    tid = team["team_id"]
    if rnum in (1, 13):
        avg_loadout = 800.0
    elif rnum in (2, 14):
        avg_loadout = rng.uniform(2500, 3400)
    else:
        avg_loadout = habits.loadout(rng, rnum)

    has_op = 1 if habits.buys_operator(rng, rnum, avg_loadout) else 0
    has_outlaw = 1 if (not has_op and rnum in (2, 5, 14, 17) and rng.random() < 0.25) else 0
    won = 1 if tid == winner_tid else 0

    casts: list[tuple] = []
    events: list[dict] = []
    # Teammate utility casts come first so Op-sync can pair with them.
    team_round_casts = []
    op_spot_c, watch_c, support_c = habits.perch(rng, rnum)
    op_t = round(rng.uniform(6.5, 14.5), 1)

    for pid, pname, agent, is_awper in team["roster"]:
        ab_id, slot = habits.ability(rng, AGENT_ABILITIES.get(agent, [("recon-bolt", "ABILITY_1")]))
        cat = ability_category(ab_id)

        # Choose callout based on role
        if is_awper:
            spot = op_spot_c
            t_cast = round(op_t + rng.uniform(0.5, 3.0), 1)
        elif cat in ("smoke", "flash", "recon", "stun"):
            spot = habits.support_spot(rng, support_c)
            t_cast = round(op_t + rng.uniform(-3.0, 2.0), 1) if has_op else round(rng.uniform(3.5, 16.0), 1)
        else:
            spot = habits.sentinel_spot(rng)
            t_cast = round(rng.uniform(1.2, 7.0), 1)

        t_cast = max(0.6, t_cast)
        cx = spot["x"] + rng.gauss(0, 140)
        cy = spot["y"] + rng.gauss(0, 140)
        # Aim vector: the holder looks down a lane, teammates toward what the holder watches.
        target_c = habits.holder_view(rng, watch_c) if is_awper else watch_c
        dx = target_c["x"] - cx + rng.gauss(0, 220)
        dy = target_c["y"] - cy + rng.gauss(0, 220)
        dn = max(1.0, math.hypot(dx, dy))
        vx, vy = dx / dn, dy / dn
        clbl, sreg = nearest_callout(mkey, cx, cy)

        if rng.random() < (habits.holder_record_rate if is_awper else 0.82):
            casts.append(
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
            events.append(
                {
                    "t": t_cast, "kind": "ability", "teamId": tid, "side": side,
                    "player": pname, "agent": agent, "ability": ab_id, "category": cat,
                    "x": round(cx, 1), "y": round(cy, 1), "vx": round(vx, 3), "vy": round(vy, 3),
                    "callout": clbl,
                }
            )

    sniper_row = None
    if has_op or has_outlaw:
        pid, pname, agent, _ = next(p for p in team["roster"] if p[3])
        weapon = "operator" if has_op else "outlaw"
        ox = op_spot_c["x"] + rng.gauss(0, 160)
        oy = op_spot_c["y"] + rng.gauss(0, 160)
        oclbl, _ = nearest_callout(mkey, ox, oy)
        fk = 1 if rng.random() < (0.38 if weapon == "operator" else 0.24) else 0
        fd = 1 if (not fk and rng.random() < 0.14) else 0
        sk = fk + (1 if rng.random() < 0.45 else 0)
        died = 1 if (fd or (not won and rng.random() < 0.72)) else 0
        # As in real feeds, some rounds have no kill or damage and are timed on the sniper's own cast. Only the
        # recorded source changes: the time, position and every other number stay the same.
        own_cast = next((u for u in team_round_casts if u["is_awper"]), None)
        anchor_kind = "kill" if fk else (f"ability:{own_cast['ability']}" if own_cast and not sk else "damage")
        paired = [
            {k: v for k, v in u.items() if k != "is_awper"}
            for u in team_round_casts
            if not u["is_awper"] and abs(u["t"] - op_t) <= 6.5
        ][:5]
        sniper_row = (
            sid, gid, mkey, sched, rnum, tid, opp["team_id"], side,
            pid, pname, agent, weapon,
            5700 if weapon == "operator" else 3400,
            int(rng.uniform(400, 2600)),
            round(avg_loadout, 1),
            round(ox, 1), round(oy, 1), oclbl,
            op_t, round(ox, 1), round(oy, 1), oclbl,
            anchor_kind,
            sk, fk, fd, died, round(op_t + 14.0, 1) if died else None,
            won, json.dumps(paired, separators=(",", ":")),
        )
        if fk:
            vx_pos, vy_pos = habits.victim_position(rng, ox, oy, watch_c)
            events.append(
                {
                    "t": round(op_t + 0.8, 1), "kind": "kill", "teamId": tid, "side": side,
                    "killer": pname, "victim": opp["roster"][0][1], "weapon": weapon,
                    "firstKill": True, "kx": round(ox, 1), "ky": round(oy, 1),
                    "vx": round(vx_pos, 1), "vy": round(vy_pos, 1),
                }
            )

    round_row = (
        sid, gid, mkey, sched, rnum, tid, opp["team_id"], side, won,
        round(avg_loadout, 1), round(avg_loadout * 2.2, 1),
        classify_econ(avg_loadout, rnum), has_op, has_outlaw, 0,
        plant_site, plant_time,
        winner_tid, round(op_t + 0.8, 1), "operator" if has_op else "vandal",
    )
    return {"round": round_row, "sniper": sniper_row, "casts": casts, "events": events, "has_op": has_op}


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
    for t_idx, t in enumerate(SYNTHETIC_TEAMS):
        conn.execute(
            "INSERT INTO teams VALUES (?,?,?,?,?,?,?,?)",
            (
                t["team_id"],
                t["name"],
                "",
                sum(t_idx in (i1, i2) for i1, i2, _ in SERIES_CALENDAR),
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

    rounds_rows = []
    sniper_rows = []
    casts_rows = []
    replays_rows = []
    series_counter = 900001
    game_counter = 1
    series_on_map: Counter = Counter()

    for m_idx, (i1, i2, series_maps) in enumerate(SERIES_CALENDAR):
        t1 = SYNTHETIC_TEAMS[i1]
        t2 = SYNTHETIC_TEAMS[i2]
        sid = str(series_counter + m_idx)
        sched = (base_dt + timedelta(days=m_idx * 9)).isoformat() + "Z"

        conn.execute(
            "INSERT INTO series_index VALUES (?,?,?,?,?,?,?,?,?,?)",
            (sid, f"Synthetic {t1['circuit']} 2026", "Playoffs", sched, t1["team_id"], t1["name"], t2["team_id"], t2["name"], len(series_maps), 1),
        )

        for mkey in series_maps:
            gid = f"SYN-G-{game_counter}"
            game_counter += 1
            callouts = maps[mkey]["callouts"]
            site_spots = [c for c in callouts if c["region"].lower() == "site"] or callouts[:2]
            league: dict[tuple[str, str], _SquadHabits] = {}
            for tm in (t1, t2):
                for side in ("defender", "attacker"):
                    key = (tm["team_id"], side)
                    anchor = anchors[(tm["team_id"], mkey, side)]
                    if m_idx < ROUND_ROBIN_SERIES:
                        league[key] = _SquadHabits(anchor, site_spots)
                    else:
                        league[key] = _LateSeasonHabits(
                            anchor,
                            site_spots,
                            callouts=callouts,
                            new_op_spot=random.Random(f"{seed}/{sid}/{mkey}/{tm['team_id']}/{side}").random() < 0.35,
                        )
            # Flagship squads draw from their own stream, so scripting them never shifts anyone else's data.
            flagship: dict[str, tuple[random.Random, dict]] = {}
            for slot, tm in enumerate((t1, t2)):
                tid = tm["team_id"]
                series_no = series_on_map[(tid, mkey)]
                series_on_map[(tid, mkey)] += 1
                if (tid, mkey, "defender") not in FLAGSHIP_HABITS:
                    continue
                squad_rng = random.Random(f"{seed}/{sid}/{mkey}/{tid}")
                flagship[tid] = (
                    squad_rng,
                    {
                        side: _FlagshipHabits(
                            anchors[(tid, mkey, side)],
                            site_spots,
                            FLAGSHIP_HABITS[(tid, mkey, side)],
                            rng=squad_rng,
                            callouts={c["label"]: c for c in callouts},
                            half=[r for r in range(1, 23) if side_in_round(slot, r) == side],
                            series_no=series_no,
                        )
                        for side in ("defender", "attacker")
                    },
                )
            t1_score = 0
            t2_score = 0

            for rnum in range(1, 23):
                sides = [(t1, t2, side_in_round(0, rnum)), (t2, t1, side_in_round(1, rnum))]

                winner_tid = t1["team_id"] if rng.random() < 0.52 else t2["team_id"]
                if winner_tid == t1["team_id"]:
                    t1_score += 1
                else:
                    t2_score += 1

                plant_c = rng.choice(site_spots) if rng.random() < 0.65 else None
                plant_site = infer_site_from_callout(plant_c["superRegion"]) if plant_c else None
                plant_time = round(rng.uniform(34.0, 68.0), 1) if plant_c else None

                replay_events = []
                op_bought = {}

                for tm, opp, side in sides:
                    tid = tm["team_id"]
                    context = dict(
                        sid=sid, gid=gid, mkey=mkey, sched=sched, rnum=rnum, team=tm, opp=opp,
                        side=side, winner_tid=winner_tid, plant_site=plant_site, plant_time=plant_time,
                    )
                    played = _play_side(rng, league[(tid, side)], **context)
                    if tid in flagship:
                        squad_rng, by_side = flagship[tid]
                        played = _play_side(squad_rng, by_side[side], **context)
                    rounds_rows.append(played["round"])
                    casts_rows.extend(played["casts"])
                    if played["sniper"]:
                        sniper_rows.append(played["sniper"])
                    replay_events.extend(played["events"])
                    op_bought[tid] = played["has_op"]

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
                                op_bought[tm["team_id"]],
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
        "series_processed": str(len(SERIES_CALENDAR)),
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
