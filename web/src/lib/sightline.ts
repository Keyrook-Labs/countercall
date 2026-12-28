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

export function sightlineWedge(spot: OperatorSpot): Wedge | null {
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
