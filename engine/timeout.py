"""Headset-ready view of the report, Timeout presets and Execute Lab solver."""

from __future__ import annotations

import math
import re

from engine.analytics import counter_economy, evaluate_execute_plan, optimize_counter_plan
from engine.stats import wilson_interval
from engine.synthetic import SYNTHETIC_TEAMS

DEFAULT_PACE = 18
LANES = ("main", "long", "short", "pillars", "ramp", "garden", "link", "tree", "rubble")
MIDS = ("courtyard", "link", "top", "doors", "connector", "plaza", "mail", "market")


def _presets(report: dict) -> list[tuple[str, list[list[float]]]]:
    """Mirror web/src/presets.ts using the same map callouts, including the first-perch probe."""
    calls = report["map"]["callouts"]

    def first(area: str, regions: tuple[str, ...]) -> dict | None:
        return next((c for region in regions for c in calls
                     if c["superRegion"].lower() == area.lower() and c["region"].lower() == region), None)

    def point(c: dict) -> list[float]:
        return [round(c["u"], 4), round(c["v"], 4)]

    spawn = next((c for c in calls if "attacker" in c["label"].lower() and "spawn" in c["region"].lower()), None)
    spawn = spawn or next((c for c in calls if "attacker" in c["superRegion"].lower()), None)
    start = point(spawn) if spawn else [0.5, 0.86]
    sites = sorted((c for c in calls if c["region"].lower() == "site"), key=lambda c: c["superRegion"])
    mid = first("Mid", MIDS)
    routes = []
    for site in sites[:3]:
        area = site["superRegion"]
        lobby, lane = first(area, ("lobby",)), first(area, LANES)
        via = mid if not (lobby or lane) else None
        label = f"{area} {lane['region']}" if lane else f"Mid → {area}" if via else f"{area} direct"
        routes.append((label, [start, *(point(c) for c in (via, lobby, lane, site) if c)]))
    if len(sites) == 2 and mid:
        routes.append((f"Mid → {sites[1]['superRegion']}", [start, point(mid), point(sites[1])]))
    if sites and report["operatorSpots"]:
        op = report["operatorSpots"][0]
        target = min(sites, key=lambda s: math.hypot(s["u"] - op["u"], s["v"] - op["v"]))
        routes.append(("Through Op #1", [start, point(op), point(target)]))
    return routes


def _execute(report: dict, budget: int) -> dict:
    """As in timeoutCadence.ts, rank presets at one pace. Then optimize the winning route."""
    scored = []
    for label, path in _presets(report):
        result = evaluate_execute_plan(report, path, DEFAULT_PACE)
        if result["safetyScore"] is not None:
            scored.append((label, path, result))
    if not scored:
        return {"call": "No route can be scored. Default and play for picks.", "optimal": None, "route": None}

    label, path, baseline = min(scored, key=lambda row: (-row[2]["safetyScore"], row[0]))
    plan = optimize_counter_plan(report, path, DEFAULT_PACE, budget)
    result = plan["result"] if plan else baseline
    economy = plan["economy"] if plan else counter_economy([], baseline["safetyScore"], result["safetyScore"])
    if plan:
        mitigation = result["mitigation"]
        cues = [
            f"T+{c['startSec']:.1f}s {c['kind'].title()} {report['operatorSpots'][c['perchIndex']]['callout']}"
            for c in sorted(plan["counters"], key=lambda c: c["startSec"])
        ]
        buy = f"{economy['totalCostCredits']} cr · +{economy['safetyPer100Cr']:.1f} safety/100cr"
    else:
        # Exposure is capped at the score floor. Preserve the full charged penalty here.
        raw = sum(h["penalty"] for h in baseline["hazards"])
        mitigation = {"rawPenalty": raw, "credit": 0, "finalPenalty": raw, "counters": []}
        cues = ["Hold utility"]
        buy = "0 cr · no affordable safety gain"
    arithmetic = (f"{mitigation['rawPenalty']:g} raw − {mitigation['credit']:g} credit"
                  f" = {mitigation['finalPenalty']:g} net")
    call = (f"{label} · {' → '.join(cues)} → Hit T+{DEFAULT_PACE}s. {arithmetic}. "
            f"Safety {baseline['safetyScore']:g} → {result['safetyScore']:g} (heuristic) · {buy}")
    return {
        "call": call, "route": label, "waypoints_uv": path, "executePaceSec": DEFAULT_PACE,
        "baselineSafety": baseline["safetyScore"], "safetyScore": result["safetyScore"],
        "optimal": plan, "mitigation": mitigation, "penaltyFormula": result["penaltyFormula"],
        "economy": economy, "preClearChecklist": result["preClearChecklist"],
    }


def _rate(ci: dict) -> str:
    if not ci["n"]:
        return "no sample (n=0)"
    return f"{ci['k']}/{ci['n']} ({ci['rate']:.1%}, Wilson 95% CI {ci['low']:.1%}–{ci['high']:.1%})"


def _op_alert(report: dict, gauges: dict) -> str:
    bucket = report["timeoutBuckets"]["full_buy"]
    if bucket["rounds"] < 4:
        if not gauges["all"]["rounds"]:
            return "No map-side rounds recorded (n=0). No Op read."
        return f"Thin full-buy sample (n={bucket['rounds']}). Map-side Op baseline {_rate(gauges['all']['opProbCI'])}."
    op = bucket["opProbCI"]
    baseline = gauges["all"]["opProbCI"]["rate"]
    level = "LIFT" if gauges["full_buy"]["lift"] else "Below baseline" if op["high"] < baseline else "No clear lift"
    call = f"Full buy · {level} · Op {_rate(op)} · {bucket['seriesCount']} series."
    if bucket["topOpCallouts"]:
        anchor = bucket["topOpCallouts"][0]
        call += f" Check {anchor['callout']} first ({anchor['count']} observations)."
    loadout = report["operatorProfile"]["medianTeamLoadoutOnOp"]
    if loadout:
        call += f" Median team loadout with Op {loadout:,.0f} cr."
    wf = report["validation"]["operatorWalkForward"]
    return f"{call} Op spot walk-forward top 2: {_rate(wf['top2Wilson'])}."


def _utility(report: dict) -> dict:
    anchors = report["timeoutBuckets"]["full_buy"]["topOpCallouts"]
    pairs = sorted(report["pairedUtilitySyncs"], key=lambda s: (-s["count"], s["callout"]))
    if not pairs:
        return {"call": "No paired teammate cast on record above the evidence bar. Scout before committing.", "pair": None}
    pair = next((s for s in pairs if anchors and s["linkedOpCallout"] == anchors[0]["callout"]), pairs[0])
    ci = wilson_interval(pair["count"], pair["sampleRounds"]).to_dict()
    later = (f"{pair['laterRepeats']}/{pair['laterSeries']} later series"
             if pair["laterSeries"] else "no later series to test")
    call = (f"Bait {pair['agent'].title()} {pair['abilityLabel']} from {pair['callout']} "
            f"around T+{pair['medianT']}s. Paired on {_rate(ci)} {pair['sampleWeapon']} rounds · {later}.")
    return {"call": call, "pair": pair, "ci": ci}


def _discord(header: str, phases: list[dict]) -> str:
    # One inert line per phase. Cap individual fields so a long name never crowds out the execute.
    def line(value: str, limit: int) -> str:
        value = " ".join(value.split()).replace("@", "@\u200b")
        value = re.sub(r"([\\`*_~|\[\]<>])", r"\\\1", value)
        # Count UTF-16 units as the browser does, without splitting an emoji.
        encoded = value.encode("utf-16-le")
        if len(encoded) > limit * 2:
            return encoded[:2 * (limit - 1)].decode("utf-16-le", errors="ignore").rstrip("\\") + "…"
        return value

    # 220 + 3 × 500 leaves room for every phase label, Markdown and line breaks.
    lines = [line(header, 220)]
    for phase in phases:
        lines.append(f"**{phase['range']} {phase['label']}** {line(phase['call'], 500)}")
    return "\n".join(lines)


def build_timeout_pack(report: dict, budget: int) -> dict:
    buckets = report["timeoutBuckets"]
    baseline = buckets["all"]
    base_rate = baseline["opProbCI"]["rate"] if baseline["rounds"] else None
    gauges = {}
    for key, bucket in buckets.items():
        ci = bucket["opProbCI"]
        # Same rule as TimeoutPanel's liftsAbove. The spoken call also guards thin samples.
        lift = key != "all" and base_rate is not None and ci["n"] > 0 and ci["low"] > base_rate
        gauges[key] = {
            "rounds": bucket["rounds"], "seriesCount": bucket["seriesCount"], "opProbCI": ci,
            "lift": lift, "flag": "LIFT" if lift else None,
        }
    phases = [
        {"range": "00–15s", "label": "OP ALERT", "call": _op_alert(report, gauges)},
        {"range": "15–35s", "label": "UTILITY COUNTER", **_utility(report)},
        {"range": "35–55s", "label": "EXECUTE CALL", **_execute(report, budget)},
    ]
    demo = any(t["team_id"] == report["team"]["teamId"] for t in SYNTHETIC_TEAMS)
    header = (f"{'SYNTHETIC DEMO · ' if demo else ''}60s vs {report['team']['name']} · "
              f"{report['map']['name']} {report['side']} · {budget} cr cap · "
              f"Op baseline {_rate(baseline['opProbCI'])} · {baseline['seriesCount']} series")
    return {
        "team": report["team"], "map": report["map"]["key"], "side": report["side"],
        "budgetCredits": budget, "durationSec": 60, "situation": "full_buy",
        "baseline": gauges["all"], "gauges": gauges, "phases": phases,
        "validation": report["validation"], "discordBrief": _discord(header, phases),
    }
