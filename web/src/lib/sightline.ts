/** Operator sightline wedge geometry in minimap UV space. Direction comes from recorded aim only. */
import type { OperatorSpot } from '../types';

export type Pt = [number, number];

/** Wedges extend 1.25× the recorded 1500 cm direction vector, the same extent as drawn aim rays. */
export const SIGHTLINE_REACH = 1.25;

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
  const length = Math.hypot(s.du, s.dv) * SIGHTLINE_REACH;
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
  const c = Math.cos(half);
  const sn = Math.sin(half);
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
