"""Map geometry, world-to-minimap UV transforms, and callout naming for VALORANT."""

from __future__ import annotations

import json
import math
import pathlib
from functools import lru_cache
from typing import Optional

MAPS_JSON = pathlib.Path(__file__).resolve().parent / "data" / "maps.json"

# Ability taxonomy: classifies every VALORANT ability ID for tactical coaching & Op-sync detection.
ABILITY_CATEGORIES: dict[str, str] = {
    # Smokes / vision denial
    "dark-cover": "smoke",
    "sky-smoke": "smoke",
    "nebula": "smoke",
    "toxic-screen": "smoke",
    "poison-cloud": "smoke",
    "ruse": "smoke",
    "high-tide": "smoke",
    "cove": "smoke",
    "cloudburst": "smoke",
    "fast-lane": "smoke",
    "cascade": "smoke",
    # Flashes / blinds / nearsights
    "flashpoint": "flash",
    "curveball": "flash",
    "guiding-light": "flash",
    "blindside": "flash",
    "paranoia": "flash",
    "leer": "flash",
    "dizzy": "flash",
    "arc-rose": "flash",
    "flash-drive": "flash",
    # Info / recon / drones / darts
    "recon-bolt": "recon",
    "owl-drone": "recon",
    "haunt": "recon",
    "prowler": "recon",
    "trailblazer": "recon",
    "zero-point": "recon",
    "stealth-drone": "recon",
    "spycam": "recon",
    "boom-bot": "recon",
    "wingman": "recon",
    "guided-salvo": "recon",
    # Traps / sentinel info / stall
    "trapwire": "trap",
    "cyber-cage": "trap",
    "alarmbot": "trap",
    "turret": "trap",
    "trademark": "trap",
    "gravnet": "trap",
    "sonic-sensor": "trap",
    "barrier-mesh": "trap",
    "shear": "trap",
    "razorvine": "trap",
    "nanoswarm": "molly",
    "snake-bite": "molly",
    "incendiary": "molly",
    "hot-hands": "molly",
    "paint-shells": "molly",
    "frag-ment": "molly",
    "mosh-pit": "molly",
    "aftershock": "molly",
    "shock-bolt": "molly",
    # Stuns / concuss / displacement
    "fault-line": "stun",
    "relay-bolt": "stun",
    "nova-pulse": "stun",
    "gravity-well": "stun",
    "seize": "stun",
    "meddle": "stun",
    "saturate": "stun",
    # Mobility / repositioning (crucial for Operator untradeable escapes)
    "tailwind": "mobility",
    "updraft": "mobility",
    "rendezvous": "mobility",
    "gatecrash": "mobility",
    "shrouded-step": "mobility",
    "blast-pack": "mobility",
    "dismiss": "mobility",
    "high-gear": "mobility",
    "refract": "mobility",
    "lightspeed": "mobility",
    # Wall / barrier
    "barrier-orb": "wall",
    "blaze": "wall",
    "contingency": "wall",
    # Ultimate (subset)
    "tour-de-force": "ultimate",
    "hunters-fury": "ultimate",
    "rolling-thunder": "ultimate",
    "lockdown": "ultimate",
    "blade-storm": "ultimate",
    "showstopper": "ultimate",
    "orbital-strike": "ultimate",
    "vipers-pit": "ultimate",
    "nightfall": "ultimate",
    "cosmic-divide": "ultimate",
    "dimensional-drift": "ultimate",
    "null-cmd": "ultimate",
    "seekers": "ultimate",
    "thrash": "ultimate",
    "annihilation": "ultimate",
    "neural-theft": "ultimate",
    "steel-garden": "ultimate",
    "armageddon": "ultimate",
}

ABILITY_DISPLAY_NAMES: dict[str, str] = {
    "dark-cover": "Dark Cover",
    "sky-smoke": "Sky Smoke",
    "recon-bolt": "Recon Bolt",
    "owl-drone": "Owl Drone",
    "fault-line": "Fault Line",
    "flashpoint": "Flashpoint",
    "paranoia": "Paranoia",
    "tailwind": "Tailwind (Dash)",
    "rendezvous": "Rendezvous (TP)",
    "gatecrash": "Gatecrash (TP)",
    "trapwire": "Trapwire",
    "spycam": "Spycam",
    "alarmbot": "Alarmbot",
    "turret": "Turret",
    "nanoswarm": "Nanoswarm",
    "trademark": "Trademark",
    "haunt": "Haunt",
    "prowler": "Prowler",
    "zero-point": "ZERO/point",
    "stealth-drone": "Stealth Drone",
    "guided-salvo": "Guided Salvo",
    "ruse": "Ruse",
    "toxic-screen": "Toxic Screen",
    "poison-cloud": "Poison Cloud",
    "paint-shells": "Paint Shells",
    "boom-bot": "Boom Bot",
    "blast-pack": "Blast Pack",
    "arc-rose": "Arc Rose",
    "shear": "Shear",
    "dizzy": "Dizzy",
    "wingman": "Wingman",
    "guiding-light": "Guiding Light",
    "trailblazer": "Trailblazer",
    "blindside": "Blindside",
    "cloudburst": "Cloudburst",
    "sonic-sensor": "Sonic Sensor",
    "gravnet": "GravNet",
    "barrier-mesh": "Barrier Mesh",
    "razorvine": "Razorvine",
    "tour-de-force": "Tour De Force (Op Ult)",
}

# Abilities where caster position is close to placement/trap anchor (placeables) vs thrown/projected.
PLACEABLE_ABILITIES: frozenset[str] = frozenset(
    {
        "trapwire",
        "spycam",
        "alarmbot",
        "turret",
        "trademark",
        "rendezvous",
        "sonic-sensor",
        "barrier-mesh",
        "shear",
        "cyber-cage",
    }
)


def ability_category(ability_id: str | None) -> str:
    if not ability_id:
        return "other"
    key = ability_id.lower().strip()
    if key in ABILITY_CATEGORIES:
        return ABILITY_CATEGORIES[key]
    if "smoke" in key or "cloud" in key or "screen" in key or "nebula" in key:
        return "smoke"
    if "flash" in key or "blind" in key or "leer" in key:
        return "flash"
    if "drone" in key or "recon" in key or "haunt" in key or "cam" in key:
        return "recon"
    if "trap" in key or "turret" in key or "alarm" in key or "sensor" in key:
        return "trap"
    return "other"


def ability_label(ability_id: str | None) -> str:
    if not ability_id:
        return "Unknown"
    key = ability_id.lower().strip()
    if key in ABILITY_DISPLAY_NAMES:
        return ABILITY_DISPLAY_NAMES[key]
    return key.replace("-", " ").title()


@lru_cache(maxsize=1)
def load_maps() -> dict[str, dict]:
    if not MAPS_JSON.exists():
        return {}
    return json.loads(MAPS_JSON.read_text(encoding="utf-8"))


def world_to_uv(map_key: str, x: float, y: float) -> tuple[float, float]:
    """Convert VALORANT/GRID world coordinates (cm) to normalized minimap UV in [0, 1].

    Uses Riot/valorant-api canonical minimap transform:
      u = y * xMultiplier + xScalarToAdd
      v = x * yMultiplier + yScalarToAdd
    """
    maps = load_maps()
    m = maps.get(map_key.lower())
    if not m:
        return (0.5, 0.5)
    u = y * m["xMultiplier"] + m["xScalarToAdd"]
    v = x * m["yMultiplier"] + m["yScalarToAdd"]
    return (round(u, 4), round(v, 4))


def view_to_uv_delta(map_key: str, vx: float, vy: float, length_cm: float = 1400.0) -> tuple[float, float]:
    """Project a 2D world aim direction vector into minimap UV offset."""
    maps = load_maps()
    m = maps.get(map_key.lower())
    if not m:
        return (0.0, 0.0)
    norm = math.hypot(vx, vy)
    if norm < 1e-6:
        return (0.0, 0.0)
    ux = (vx / norm) * length_cm
    uy = (vy / norm) * length_cm
    du = uy * m["xMultiplier"]
    dv = ux * m["yMultiplier"]
    return (round(du, 4), round(dv, 4))


def nearest_callout(map_key: str, x: float, y: float) -> tuple[str, str]:
    """Return (full_label, super_region) for nearest official VALORANT callout."""
    maps = load_maps()
    m = maps.get(map_key.lower())
    if not m or not m.get("callouts"):
        return (f"({x:.0f}, {y:.0f})", "Unknown")
    best_dist = float("inf")
    best_label = "Unknown"
    best_super = "Unknown"
    for c in m["callouts"]:
        d = math.hypot(x - c["x"], y - c["y"])
        if d < best_dist:
            best_dist = d
            best_label = c["label"]
            best_super = c["superRegion"]
    return (best_label, best_super)


def infer_site_from_callout(super_region: str) -> Optional[str]:
    sr = (super_region or "").strip().upper()
    if sr in ("A", "B", "C", "MID"):
        return sr
    return None
