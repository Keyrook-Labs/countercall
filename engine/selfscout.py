"""Self-Scout predictability audit and head-to-head matchup delta.

Pure functions over `build_team_map_report` output: no database, clock or randomness. The counts come from
the report's `habitLedger`. web/src/lib/selfScout.ts mirrors this module, and tests/golden_self_scout.json
holds both to identical results, strings included.
"""

from __future__ import annotations

from typing import Optional

from engine.analytics import _cap, _js_fixed, _js_round, anchor_text
from engine.stats import (
    READABLE_MIN_OPPORTUNITIES,
    habit_predictability,
    is_readable,
    newcombe_diff_interval,
    wilson_interval,
)

READABLE_FLAG = "READABLE BY OPPONENT · BREAK HABIT"
#: Opening casts this close together clash.
CLASH_WINDOW_S = 2.0
#: A cast window this narrow (p75 − p25) is itself a tell.
TIGHT_TIMING_S = 2.0

_SIDE_TAG = {"defender": "DEF", "attacker": "ATK"}


def _pct(x: float) -> str:
    return f"{_js_round(x * 100)}%"


def _ci_range(ci: dict) -> str:
    return f"{_js_round(ci['low'] * 100)}–{_js_round(ci['high'] * 100)}%" if ci["n"] else "n=0"


def _rate_text(ci: dict) -> str:
    return f"{_pct(ci['rate'])}, 95% CI {_ci_range(ci)}"


def _window(p25: Optional[float], p75: Optional[float]) -> Optional[str]:
    """Recorded p25–p75 window, collapsed to one time when both round to the same second."""
    if p25 is None or p75 is None:
        return None
    lo, hi = _js_round(p25), _js_round(p75)
    return f"T+{lo}s" if lo == hi else f"T+{lo}–{hi}s"


def _noun(habit: dict) -> str:
    return "Op rounds" if habit["kind"] == "OP_PERCH" else "rounds"


def _cast_name(agent: str, label: str) -> str:
    return f"{_cap(agent)} {label}"


def _replay_index(report: dict) -> dict:
    return {r["id"]: r for key in ("replays", "evidenceReplays") for r in report.get(key, [])}


def _evidence_rounds(entry: dict, replays: dict) -> list[dict]:
    links = []
    for round_ in (entry.get("evidenceRounds") or [])[:3]:
        anchor = round_["anchorSec"]
        replay = replays.get(round_["replayId"])
        linked = replay is not None and replay["events"] and (
            replay["seriesId"], replay.get("gameId"), replay["roundNum"]
        ) == (round_["seriesId"], round_["gameId"], round_["roundNumber"])
        links.append({**round_, "replayId": round_["replayId"] if linked else None, "seekSec": max(0.0, anchor - 2.0)})
    return links


def _scored_habits(report: dict) -> list[dict]:
    """Every ledger habit with its interval, next-series score and READABLE flag, most readable first."""
    ledger = report.get("habitLedger") or {}
    spots = (
        {s["callout"]: s for s in reversed(report.get("operatorSpots", []))}
        if report["operatorProfile"]["operatorRounds"] >= 3 else {}
    )
    callouts = {c["label"]: c for c in report.get("map", {}).get("callouts", [])}
    replays = _replay_index(report)
    out: list[dict] = []
    for entry in ledger.get("habits", []):
        op = entry["kind"] == "op"
        rounds = entry["rounds"]
        opportunities = ledger.get("opOpportunities" if op else "castOpportunities", 0)
        score, weight, league = habit_predictability(
            rounds, opportunities, entry["leagueRounds"], entry["leagueOpportunities"], entry["priorStrength"]
        )
        readable = is_readable(rounds, opportunities, entry["seriesSeen"], score)
        if op:
            at = spots.get(entry["callout"]) or (entry if "u" in entry else callouts.get(entry["callout"]))
            kind, name = "OP_PERCH", f"{entry['callout']} Op perch"
            habit_id = f"op|{entry['callout']}"
        else:
            at = entry
            kind = "SETUP" if entry["isPlaceable"] else "UTILITY"
            name = f"{_cast_name(entry['agent'], entry['abilityLabel'])} from {entry['callout']}"
            habit_id = f"cast|{entry['ability']}|{entry['callout']}"
        out.append(
            {
                "id": habit_id,
                "kind": kind,
                "name": name,
                "callout": entry["callout"],
                "agent": entry["agent"],
                "ability": entry["ability"],
                "abilityLabel": entry["abilityLabel"],
                "category": entry["category"],
                "rounds": rounds,
                "opportunities": opportunities,
                "ci": wilson_interval(rounds, opportunities).to_dict(),
                "seriesSeen": entry["seriesSeen"],
                "seriesTotal": ledger.get("opSeries" if op else "castSeries", 0),
                "laterRepeats": entry["laterRepeats"],
                "laterSeries": entry["laterSeries"],
                "score": score,
                "teamWeight": weight,
                "leagueRate": league,
                "aimCoherence": entry["aimCoherence"],
                "aimN": entry["aimN"],
                "medianT": entry["medianT"],
                "p25T": entry["p25T"],
                "p75T": entry["p75T"],
                "roundNums": entry["roundNums"],
                "evidenceRounds": _evidence_rounds(entry, replays),
                "readable": readable,
                "flag": READABLE_FLAG if readable else None,
                "u": at["u"] if at else None,
                "v": at["v"] if at else None,
                "sightline": (at or {}).get("sightline") or entry.get("sightline"),
                "du": entry.get("du"),
                "dv": entry.get("dv"),
            }
        )
    out.sort(key=lambda h: (not h["readable"], -h["score"], -h["rounds"], h["id"]))
    return out


def _evidence(habit: dict) -> str:
    parts = [
        f"{habit['rounds']}/{habit['opportunities']} {_noun(habit)} ({_rate_text(habit['ci'])})",
        f"{habit['seriesSeen']}/{habit['seriesTotal']} series",
    ]
    if habit["laterSeries"] > 0:
        parts.append(f"repeated in {habit['laterRepeats']}/{habit['laterSeries']} later series")
    parts.append(f"next-series score {_pct(habit['score'])}")
    if habit["aimCoherence"] is not None:
        parts.append(f"aim R {_js_fixed(habit['aimCoherence'], 2)} (n={habit['aimN']})")
    return " · ".join(parts)


def _op_adjustment(habit: dict, habits: list[dict], report: dict) -> tuple[str, str]:
    """(full advice, short advice) for a perch, naming only spots and casts the team has on record."""
    callout = habit["callout"]
    readable = {h["callout"] for h in habits if h["kind"] == "OP_PERCH" and h["readable"]}
    others = [h for h in habits if h["kind"] == "OP_PERCH" and h["callout"] != callout and not h["readable"]]
    if others:
        alternative = min(others, key=lambda h: (h["score"], h["rounds"], h["callout"]))["callout"]
    else:
        spots = [
            s["callout"]
            for s in report.get("operatorSpots", [])
            if s["callout"] != callout and s["callout"] not in readable
        ]
        alternative = spots[-1] if spots else None
    sync = next(
        (
            p
            for p in report.get("pairedUtilitySyncs", [])
            if p.get("linkedOpCallout") == callout and p["count"] >= 2
        ),
        None,
    )
    parts = [
        f"Rotate first contact to {alternative}"
        if alternative
        else f"Script an off-angle away from {callout}"
    ]
    if sync:
        parts.append(f"fake it with {_cast_name(sync['agent'], sync['abilityLabel'])} from {sync['callout']} and hold elsewhere")
    text = f"{', or '.join(parts)}."
    if habit["roundNums"]:
        numbers = " and ".join(f"R{n}" for n in habit["roundNums"])
        text += f" Break it on {numbers}, where you showed it most."
    return text, f"rotate to {alternative}" if alternative else "script a second spot"


def _cast_adjustment(habit: dict, habits: list[dict], report: dict) -> tuple[str, str]:
    callout, label = habit["callout"], habit["abilityLabel"]
    same = [h for h in habits if h["ability"] == habit["ability"] and h["callout"] != callout]
    others = [h for h in same if not h["readable"]]
    if others:
        alternative = min(others, key=lambda h: (-h["rounds"], h["callout"]))["callout"]
    else:
        readable = {h["callout"] for h in same if h["readable"]}
        alternative = next(
            (
                s["callout"]
                for s in report.get("utilitySpots", [])
                if s["ability"] == habit["ability"] and s["callout"] != callout and s["callout"] not in readable
            ),
            None,
        )
    text = (
        f"Move the {label} off {callout} on some rounds: you already cast it from {alternative}."
        if alternative
        else f"Give the {label} a second origin: {callout} is the one your rounds repeat."
    )
    if habit["p25T"] is not None and habit["p75T"] - habit["p25T"] <= TIGHT_TIMING_S:
        text += f" The middle half of casts fall at {_window(habit['p25T'], habit['p75T'])}: vary the timing."
    return text, f"move it to {alternative}" if alternative else "add a second origin"


def _opponent_read(report: dict) -> str:
    """How often the walk-forward predictor, reading only earlier series, has called this team."""
    parts = []
    for label, key in (("Op spot", "operatorWalkForward"), ("utility", "utilityWalkForward")):
        wf = report.get("validation", {}).get(key) or {}
        n = wf.get("evaluatedSeries", 0)
        if n:
            pick = wf.get("blend") or wf
            parts.append(f"{label} {pick['top2Hits']}/{n} (95% CI {_ci_range(pick['top2Wilson'])})")
    if not parts:
        return "Walk-forward: not scored, needs 3+ series on this map-side."
    return f"Held out, a top-2 read of your earlier series and map meta hit your next one: {' · '.join(parts)}."


def self_scout_audit(report: dict) -> dict:
    """Where one team's map-side is predictable, with a counter-adjustment for every habit."""
    habits = _scored_habits(report)
    for habit in habits:
        advise = _op_adjustment if habit["kind"] == "OP_PERCH" else _cast_adjustment
        habit["adjustment"], habit["shortAdjustment"] = advise(habit, habits, report)
        habit["evidence"] = _evidence(habit)

    map_name = report["map"]["name"]
    tag = _SIDE_TAG.get(report["side"], report["side"])
    rounds = report["sample"]["roundsCount"]
    readable = [h for h in habits if h["readable"]]
    if rounds < READABLE_MIN_OPPORTUNITIES or not habits:
        verdict = "THIN_SAMPLE"
        headline = f"Too few repeated rounds to audit {map_name} {tag} (n={rounds})."
    elif readable:
        verdict = "READABLE"
        noun = "habit" if len(readable) == 1 else "habits"
        headline = f"{len(readable)} {noun} an opponent can read on {map_name} {tag}. Break {readable[0]['name']} first."
    else:
        verdict = "MIXED"
        headline = f"No habit clears the readability bar on {map_name} {tag}. Keep the mix."

    def watch_line(h: dict) -> str:
        return (
            f"{h['name']}: {h['rounds']}/{h['opportunities']} {_noun(h)} ({_pct(h['ci']['rate'])}, "
            f"CI {_ci_range(h['ci'])}), score {_pct(h['score'])} → {h['shortAdjustment']}"
        )

    if verdict == "THIN_SAMPLE":
        watch = [headline]
    elif readable:
        # The top perch and the top cast, so one kind never crowds out the other; a single kind gives its top two.
        perch, cast = _lead(readable, True), _lead(readable, False)
        named = [perch, cast] if perch and cast else readable[:2]
        watch = [watch_line(h) for h in sorted(named, key=readable.index)]
    else:
        closest = habits[0]
        watch = [
            f"Nothing readable. Closest: {closest['name']} {closest['rounds']}/{closest['opportunities']} "
            f"({_pct(closest['ci']['rate'])}, CI {_ci_range(closest['ci'])})"
        ]

    return {
        "team": report["team"],
        "map": report["map"]["key"],
        "mapName": map_name,
        "side": report["side"],
        "rounds": rounds,
        "seriesCount": report["sample"]["seriesCount"],
        "habits": habits,
        "readableCount": len(readable),
        "verdict": verdict,
        "headline": headline,
        "opponentRead": _opponent_read(report),
        "watch": watch,
    }


def _op_gap(ours: dict, theirs: dict) -> dict:
    """Our Op buy rate minus theirs, with the Newcombe 95% interval of the difference."""
    a, b = ours["operatorProfile"], theirs["operatorProfile"]
    diff = newcombe_diff_interval(a["operatorRounds"], a["totalRounds"], b["operatorRounds"], b["totalRounds"])
    if not a["totalRounds"] or not b["totalRounds"]:
        verdict, words = "NO_SAMPLE", "no sample"
    elif diff["low"] > 0:
        verdict, words = "WE_BUY_MORE", "we buy it more"
    elif diff["high"] < 0:
        verdict, words = "THEY_BUY_MORE", "they buy it more"
    else:
        verdict, words = "NO_CLEAR_GAP", "no clear gap"

    def points(x: float) -> str:
        value = _js_round(x * 100)
        return f"+{value}" if value > 0 else f"−{-value}" if value < 0 else "0"

    summary = (
        "Op rate delta unavailable: both sides need recorded rounds."
        if verdict == "NO_SAMPLE"
        else f"{points(diff['diff'])} pp (95% CI {points(diff['low'])} to {points(diff['high'])} pp): {words}"
    )
    return {
        "ours": wilson_interval(a["operatorRounds"], a["totalRounds"]).to_dict(),
        "theirs": wilson_interval(b["operatorRounds"], b["totalRounds"]).to_dict(),
        "diff": diff,
        "verdict": verdict,
        "summary": summary,
    }


def _lead(habits: list[dict], op: bool) -> Optional[dict]:
    """A team's lead perch, or its lead opening cast."""
    return next((h for h in habits if (h["kind"] == "OP_PERCH") == op), None)


def _paired_opening(report: dict, perch: Optional[dict], habits: list[dict]) -> Optional[dict]:
    if perch is None:
        return None
    callout = perch["callout"]
    pairs = {
        f"cast|{entry['ability']}|{entry['callout']}": entry["pairedOpenings"][callout]
        for entry in (report.get("habitLedger") or {}).get("habits", [])
        if callout in entry.get("pairedOpenings", {})
    }
    habit = max(habits, key=lambda h: pairs.get(h["id"], {}).get("rounds", 0))
    pair = pairs.get(habit["id"])
    if not pair:
        return None
    replays = _replay_index(report)
    return {
        "habit": {**habit, **{key: pair[key] for key in ("u", "v", "du", "dv")},
                  "evidenceRounds": _evidence_rounds(pair, replays)},
        "ci": wilson_interval(pair["rounds"], perch["rounds"]).to_dict(),
    }


def _clash(ours: Optional[dict], theirs: Optional[dict]) -> dict:
    if not ours or not theirs or ours["medianT"] is None or theirs["medianT"] is None:
        return {
            "ours": ours,
            "theirs": theirs,
            "deltaSec": None,
            "verdict": "NO_SAMPLE",
            "summary": "No repeated opening cast on one of the sides.",
        }
    delta = _js_round((ours["medianT"] - theirs["medianT"]) * 10) / 10
    our_cast = f"our {_cast_name(ours['agent'], ours['abilityLabel'])} (T+{_js_round(ours['medianT'])}s)"
    their_cast = f"their {_cast_name(theirs['agent'], theirs['abilityLabel'])} (T+{_js_round(theirs['medianT'])}s)"
    gap = _js_fixed(abs(delta), 1)
    if abs(delta) <= CLASH_WINDOW_S:
        verdict = "CLASH"
        summary = f"Clash: {their_cast} and {our_cast} are cast within {_js_round(CLASH_WINDOW_S)}s of each other."
    elif delta > 0:
        verdict = "THEIRS_FIRST"
        summary = f"{_cap(their_cast)} is cast {gap}s before {our_cast}."
    else:
        verdict = "OURS_FIRST"
        summary = f"{_cap(our_cast)} is cast {gap}s before {their_cast}."
    return {"ours": ours, "theirs": theirs, "deltaSec": delta, "verdict": verdict, "summary": summary}


def _call(rank: int, kind: str, title: str, action: str, evidence: str, habit: Optional[dict] = None) -> dict:
    return {
        "rank": rank,
        "kind": kind,
        "title": title,
        "action": action,
        "evidence": evidence,
        "callout": habit["callout"] if habit else None,
        "u": habit["u"] if habit else None,
        "v": habit["v"] if habit else None,
    }


def _exploit_call(audit: dict) -> dict:
    if not audit["habits"]:
        return _call(
            1, "EXPLOIT", "No habit to exploit yet", "No repeated habit on record for this half: play your default.",
            f"n={audit['rounds']} rounds",
        )
    h = audit["habits"][0]
    they_defend = audit["side"] == "defender"
    window = _window(h["p25T"], h["p75T"])
    at = f" at {window}" if window else ""
    if h["kind"] == "OP_PERCH":
        if they_defend:
            early = f" before T+{max(2, _js_round(h['p25T']) - 2)}s" if h["p25T"] is not None else ""
            action = f"Smoke or flash {h['callout']}{early}, or hit away from it."
        else:
            action = f"Expect their Op at {h['callout']}{at}. Hold it with utility ready and never dry-peek."
    elif h["kind"] == "SETUP":
        action = (
            f"Clear the {h['abilityLabel']} cast from {h['callout']}{at} before you commit."
            if they_defend
            else f"Their {h['abilityLabel']} comes from {h['callout']}{at}: shift your setup before it."
        )
    else:
        cast = _cast_name(h["agent"], h["abilityLabel"])
        action = (
            f"Bait their {cast} from {h['callout']}{at}, then hit once it is spent."
            if they_defend
            else f"Expect {cast} from {h['callout']}{at}: answer with counter-utility on that cue."
        )
    evidence = _evidence(h) + ("" if h["readable"] else " · below the readability bar")
    return _call(1, "EXPLOIT", f"Exploit their {h['name']}", action, evidence, h)


def _deny_call(report: dict, audit: dict) -> dict:
    op = report["operatorProfile"]
    sync = next((p for p in report.get("pairedUtilitySyncs", []) if p["count"] >= 2), None)
    if sync:
        # Below 3 Operator rounds the engine pairs casts with every sniper buy.
        pooled = sync.get("sampleWeapon", "sniper" if op["operatorRounds"] < 3 else "operator") == "sniper"
        pool = op["operatorRounds"] + op["outlawRounds"] + op["marshalRounds"] if pooled else op["operatorRounds"]
        total = sync.get("sampleRounds", max(pool, sync["count"]))
        who = "sniper" if pooled else "Op"
        cast = _cast_name(sync["agent"], sync["abilityLabel"])
        linked = f" at {sync['linkedOpCallout']}" if sync.get("linkedOpCallout") else ""
        ci = wilson_interval(sync["count"], total).to_dict()
        timing = f" · {anchor_text(sync['anchors'])}" if sync.get("anchors") else ""
        later = f" · repeated in {sync['laterRepeats']}/{sync['laterSeries']} later series" if sync.get("laterSeries") else ""
        return _call(
            2,
            "DENY_SYNC",
            f"Deny their {who} + {cast}",
            f"{cast} from {sync['callout']} at ~T+{_js_round(sync['medianT'])}s is the cue for their {who}{linked}. "
            "Answer it with utility before you peek.",
            f"paired on {sync['count']}/{total} {who} rounds ({_rate_text(ci)}){timing}{later}",
            {"callout": sync["callout"], "u": sync["u"], "v": sync["v"]},
        )
    perch = _lead(audit["habits"], True)
    if perch:
        window = _window(perch["p25T"], perch["p75T"])
        during = f" during {window}" if window else ""
        return _call(
            2, "DENY_SYNC", "Deny their Op window",
            f"No recurring cast pairs with their Op here: contest {perch['callout']}{during}.",
            _evidence(perch), perch,
        )
    ci = wilson_interval(op["operatorRounds"], op["totalRounds"]).to_dict()
    return _call(
        2, "DENY_SYNC", "No Op setup to deny",
        "No Op spot or paired cast repeats in this half: play your rifle default.",
        f"Op on {op['operatorRounds']}/{op['totalRounds']} rounds ({_rate_text(ci)})",
    )


def _break_call(audit: dict) -> dict:
    readable = next((h for h in audit["habits"] if h["readable"]), None)
    if readable:
        return _call(3, "BREAK_OWN", f"Break our {readable['name']}", readable["adjustment"], readable["evidence"], readable)
    closest = audit["habits"][0] if audit["habits"] else None
    return _call(
        3,
        "BREAK_OWN",
        "Nothing of ours to break yet",
        "No habit of ours clears the readability bar in this half: keep the mix.",
        f"closest: {closest['name']}, {closest['evidence']}" if closest else f"n={audit['rounds']} rounds",
        closest,
    )


def matchup_delta(ours: dict, theirs: dict, theirs_same_side: Optional[dict] = None) -> dict:
    """Our half against theirs on one map, e.g. our defense report against their attack report.

    `theirs_same_side` (their report on our side) adds a like-for-like Op rate comparison.
    """
    our_audit, their_audit = self_scout_audit(ours), self_scout_audit(theirs)
    their_perch = _lead(their_audit["habits"], True)
    return {
        "map": ours["map"]["key"],
        "mapName": ours["map"]["name"],
        "ourSide": ours["side"],
        "theirSide": theirs["side"],
        "ourTeam": ours["team"],
        "theirTeam": theirs["team"],
        "ourRounds": ours["sample"]["roundsCount"],
        "theirRounds": theirs["sample"]["roundsCount"],
        "opRate": _op_gap(ours, theirs),
        "sameSide": _op_gap(ours, theirs_same_side) if theirs_same_side else None,
        "opPerch": {"ours": _lead(our_audit["habits"], True), "theirs": their_perch},
        "opening": _clash(_lead(our_audit["habits"], False), _lead(their_audit["habits"], False)),
        "pairedOpening": _paired_opening(theirs, their_perch, their_audit["habits"]),
        "calls": [_exploit_call(their_audit), _deny_call(theirs, their_audit), _break_call(our_audit)],
    }
