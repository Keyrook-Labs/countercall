/** Operator sightline wedge geometry in minimap UV space. Direction comes from recorded aim only. */
import type { CounterKind, CounterRead, CounterUtility, OperatorSpot } from '../types';

export type Pt = [number, number];

/** Wedges extend 1.25× the recorded 1500 cm direction vector, the same extent as drawn aim rays. */
export const SIGHTLINE_REACH = 1.25;
export const COUNTER_LIMIT = 2;
export const SMOKE_RADIUS_UV = 0.042;
export const COUNTER_LABEL: Record<CounterKind, string> = { smoke: 'Smoke LoS Block', flash: 'Anti-Op Flash Window' };
const COUNTER_DURATION: Record<CounterKind, number> = { smoke: 12, flash: 2 };

export const counterTime = (seconds: number) => Math.round(seconds * 1000) / 1000;
export const counterActive = (t: number, counter: Pick<CounterRead, 'startSec' | 'endSec'>) =>
  t >= counter.startSec && t <= counter.endSec;

/** Same validation and millisecond clock as engine/analytics.py. */
export function validateCounters(counters: CounterUtility[], perchCount: number): void {
  if (counters.length > COUNTER_LIMIT) throw new Error('Provide at most 2 counter-utility placements.');
  const keys = new Set<string>();
  for (const { kind, perchIndex, u, v, startSec } of counters) {
    if ((kind !== 'smoke' && kind !== 'flash') || !Number.isInteger(perchIndex) || perchIndex < 0 || perchIndex >= perchCount ||
        ![u, v].every((p) => Number.isFinite(p) && p >= 0 && p <= 1) || !Number.isFinite(startSec) || startSec < 0 || startSec > 95) {
      throw new Error('Invalid counter-utility placement.');
    }
    const key = `${kind}:${perchIndex}`;
    if (keys.has(key)) throw new Error('Place each counter kind at most once per perch.');
    keys.add(key);
  }
}

/** Does the smoke disc intersect the ray strictly between the perch and the scored crossing? */
export function smokeBlocksLine(origin: Pt, crossing: Pt, smoke: Pt): boolean {
  const dx = crossing[0] - origin[0];
  const dy = crossing[1] - origin[1];
  const length2 = dx * dx + dy * dy;
  if (length2 <= 1e-12) return false;
  const sx = smoke[0] - origin[0];
  const sy = smoke[1] - origin[1];
  const t = (sx * dx + sy * dy) / length2;
  const ex = sx - t * dx;
  const ey = sy - t * dy;
  return t > 0 && t < 1 && ex * ex + ey * ey <= SMOKE_RADIUS_UV * SMOKE_RADIUS_UV + 1e-12;
}

export interface OpCounterContact {
  point: Pt;
  sec: number;
}

export function readCounter(
  counter: CounterUtility, origin: Pt, crossing: OpCounterContact | null, zone: OpCounterContact | null,
): CounterRead {
  const startSec = counterTime(counter.startSec);
  const line = crossing ?? zone;
  return {
    ...counter,
    startSec,
    endSec: counterTime(startSec + COUNTER_DURATION[counter.kind]),
    crossingSec: crossing ? counterTime(crossing.sec) : null,
    zoneArrivalSec: zone ? counterTime(zone.sec) : null,
    blocksLine: counter.kind === 'smoke' && !!line && smokeBlocksLine(origin, line.point, [counter.u, counter.v]),
    wedgeCredit: 0,
    zoneCredit: 0,
  };
}

/** Returns the winning counter and the remaining penalty. Smoke takes precedence on a wedge. */
export function counterPenalty(raw: number, wedge: boolean, smoke?: CounterRead, flash?: CounterRead) {
  const smokeTime = smoke ? (wedge ? smoke.crossingSec : smoke.zoneArrivalSec) : null;
  if (smoke?.blocksLine && smokeTime !== null && counterActive(smokeTime, smoke)) {
    return { counter: smoke, penalty: wedge ? 0 : raw / 2 };
  }
  if (wedge && flash && flash.crossingSec !== null && counterActive(flash.crossingSec, flash)) {
    return { counter: flash, penalty: raw / 2 };
  }
  return { counter: undefined, penalty: raw };
}

export interface Wedge {
  origin: Pt;
  /** Radians, screen convention (v grows downward). */
  heading: number;
  half: number;
  length: number;
}

export function sightlineWedge(spot: Pick<OperatorSpot, 'u' | 'v' | 'sightline'>): Wedge | null {
  const s = spot.sightline;
  if (!s) return null;
  const length = Math.sqrt(s.du * s.du + s.dv * s.dv) * SIGHTLINE_REACH;
  if (length < 1e-5) return null;
  return { origin: [spot.u, spot.v], heading: Math.atan2(s.dv, s.du), half: (s.halfAngleDeg * Math.PI) / 180, length };
}

/** Signed smallest difference a − b, in [−π, π). */
export function angleDiff(a: number, b: number): number {
  const full = Math.PI * 2;
  return ((((a - b + Math.PI) % full) + full) % full) - Math.PI;
}

export function wedgePoint(w: Wedge, angleOffset: number, radius: number): Pt {
  return [w.origin[0] + radius * Math.cos(w.heading + angleOffset), w.origin[1] + radius * Math.sin(w.heading + angleOffset)];
}

export function pointInWedge(p: Pt, w: Wedge): boolean {
  const dx = p[0] - w.origin[0];
  const dy = p[1] - w.origin[1];
  const d = Math.hypot(dx, dy);
  if (d > w.length) return false;
  if (d < 1e-9) return true;
  return Math.abs(angleDiff(Math.atan2(dy, dx), w.heading)) <= w.half + 1e-9;
}

const WEDGE_EPS = 1e-9;

/**
 * First segment (and fraction along it) at which a route enters a perch's recorded aim wedge, or null.
 * The half angle is at most 20°, so the sector is convex and each segment can be clipped against its two
 * edges and its arc. Same arithmetic as engine/analytics.py:_wedge_entry: the score, the playback and
 * Python agree on every crossing.
 */
export function wedgeEntry(route: Pt[], spot: Pick<OperatorSpot, 'u' | 'v' | 'sightline'>): { segment: number; t: number } | null {
  const line = spot.sightline;
  if (!line) return null;
  const { du, dv } = line;
  const norm = Math.sqrt(du * du + dv * dv);
  const reach = norm * SIGHTLINE_REACH;
  if (reach < 1e-5) return null;
  const hx = du / norm;
  const hy = dv / norm;
  const half = (line.halfAngleDeg * Math.PI) / 180;
  // Fixed-order small-angle series (recorded wedges are at most 20°).
  // Native trig can differ by one bit across the JS engine and Python's libm.
  const h2 = half * half;
  const c = 1 + h2 * (-1 / 2 + h2 * (1 / 24 + h2 * (-1 / 720 + h2 * (1 / 40320 + h2 * (-1 / 3628800 + h2 / 479001600)))));
  const sn = half * (1 + h2 * (-1 / 6 + h2 * (1 / 120 + h2 * (-1 / 5040 + h2 * (1 / 362880 + h2 * (-1 / 39916800 + h2 / 6227020800))))));
  // Edge directions (heading turned by ∓half), then their inward normals.
  const lx = hx * c + hy * sn;
  const ly = hy * c - hx * sn;
  const rx = hx * c - hy * sn;
  const ry = hy * c + hx * sn;
  const normals: Pt[] = [
    [-ly, lx],
    [ry, -rx],
  ];
  const limit = (reach + WEDGE_EPS) * (reach + WEDGE_EPS);
  for (let segment = 0; segment < route.length - 1; segment++) {
    const [ax, ay] = route[segment];
    const [bx, by] = route[segment + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const fx = ax - spot.u;
    const fy = ay - spot.v;
    let t0 = 0;
    let t1 = 1;
    for (const [nx, ny] of normals) {
      const atStart = nx * fx + ny * fy + WEDGE_EPS;
      const slope = nx * dx + ny * dy;
      if (Math.abs(slope) < 1e-12) {
        if (atStart < 0) t1 = -1;
      } else if (slope > 0) {
        t0 = Math.max(t0, -atStart / slope);
      } else {
        t1 = Math.min(t1, -atStart / slope);
      }
    }
    const a = dx * dx + dy * dy;
    const b = 2 * (fx * dx + fy * dy);
    const cc = fx * fx + fy * fy - limit;
    if (a < 1e-18) {
      if (cc > 0) continue;
    } else {
      const disc = b * b - 4 * a * cc;
      if (disc < 0) continue;
      const root = Math.sqrt(disc);
      t0 = Math.max(t0, (-b - root) / (2 * a));
      t1 = Math.min(t1, (-b + root) / (2 * a));
    }
    if (t0 <= t1) return { segment, t: t0 };
  }
  return null;
}
