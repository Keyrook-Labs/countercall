/**
 * Execute playback: where the attacking squad is at time t, and when it meets each scored hazard.
 * Pure functions only. The squad moves at an even pace and reaches the last waypoint at T+pace.
 * Nothing here changes the exposure score: hazards and penalties come from the evaluator.
 */
import { SAFETY_FLOOR } from '../api';
import type { ExecuteHazard, TeamMapReport } from '../types';
import { pointInWedge, SIGHTLINE_REACH, sightlineWedge, type Pt } from './sightline';

/** Route samples used to find when the squad meets a hazard (under 0.2s apart at the slowest pace). */
const SAMPLES = 600;
/** Hazards met within this many seconds of each other light up together. */
const SIMULTANEOUS_S = 0.25;
/** A paired cast counts as "on time" when the squad passes this close to its median. */
const CAST_WINDOW_S = 3;

export interface RoutePoint {
  u: number;
  v: number;
  /** 0-based index of the segment the squad is on. */
  segment: number;
  /** Direction of travel in radians, screen convention. */
  heading: number;
}

export function segmentLengths(route: Pt[]): number[] {
  return route.slice(1).map((p, i) => Math.hypot(p[0] - route[i][0], p[1] - route[i][1]));
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

/** Position at fraction s ∈ [0,1] of the route's length. A shared vertex belongs to the segment it starts. */
export function pointAt(route: Pt[], s: number): RoutePoint {
  if (route.length === 0) return { u: 0, v: 0, segment: 0, heading: 0 };
  const lengths = segmentLengths(route);
  const total = lengths.reduce((a, b) => a + b, 0);
  if (total <= 0) return { u: route[0][0], v: route[0][1], segment: 0, heading: 0 };

  let left = clamp01(s) * total;
  let i = 0;
  while (i < lengths.length - 1 && (left >= lengths[i] - 1e-12 || lengths[i] === 0)) {
    left -= lengths[i];
    i += 1;
  }
  const [ax, ay] = route[i];
  const [bx, by] = route[i + 1];
  const f = lengths[i] > 0 ? clamp01(left / lengths[i]) : 1;
  return { u: ax + (bx - ax) * f, v: ay + (by - ay) * f, segment: i, heading: Math.atan2(by - ay, bx - ax) };
}

export function progressAt(t: number, pace: number): number {
  return pace > 0 ? clamp01(t / pace) : 0;
}

/** Waypoints already passed, plus the squad's current position. */
export function travelledPath(route: Pt[], s: number): Pt[] {
  if (route.length < 2) return route;
  const head = pointAt(route, s);
  return [...route.slice(0, head.segment + 1), [head.u, head.v]];
}

export type ContactVia = 'sightline' | 'ray' | 'closest';

export interface HazardContact {
  /** Index into the evaluator's hazard list, which is the penalty-row order. */
  index: number;
  /** Route fraction and time at which the squad meets the hazard. */
  s: number;
  t: number;
  via: ContactVia;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 <= 1e-12 ? 0 : clamp01(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function routeSamples(route: Pt[]): { s: number; p: Pt }[] {
  return Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const s = i / SAMPLES;
    const at = pointAt(route, s);
    return { s, p: [at.u, at.v] as Pt };
  });
}

function sameSpot(a: { u: number; v: number; callout: string }, b: { u: number; v: number; callout: string }): boolean {
  return a.callout === b.callout && Math.abs(a.u - b.u) < 1e-9 && Math.abs(a.v - b.v) < 1e-9;
}

/** Source record behind a hazard. The evaluator copies u/v/callout verbatim from the report. */
function hazardSource(report: TeamMapReport, h: ExecuteHazard) {
  if (h.kind === 'OPERATOR_ZONE') return { op: report.operatorSpots.find((o) => sameSpot(o, h)) };
  if (h.kind === 'OP_SYNC_UTILITY') return { sync: report.pairedUtilitySyncs.find((p) => sameSpot(p, h)) };
  return { util: report.utilitySpots.find((u) => sameSpot(u, h)) };
}

/**
 * When the squad meets each hazard: first entry into the Operator's recorded sightline wedge when
 * there is one, otherwise closest approach to the aim ray (utility) or to the spot itself.
 */
export function hazardContacts(route: Pt[], hazards: ExecuteHazard[], report: TeamMapReport, pace: number): HazardContact[] {
  if (route.length < 2) return [];
  const samples = routeSamples(route);
  return hazards.map((h, index) => {
    const src = hazardSource(report, h);
    const wedge = src.op ? sightlineWedge(src.op) : null;
    const entry = wedge ? samples.find((x) => pointInWedge(x.p, wedge)) : undefined;
    if (entry) return { index, s: entry.s, t: entry.s * pace, via: 'sightline' as const };

    const ray = src.sync ?? (src.util && !src.util.isPlaceable ? src.util : undefined);
    const hasRay = !!ray && Math.abs(ray.du) + Math.abs(ray.dv) >= 1e-5;
    const from: Pt = [h.u, h.v];
    const to: Pt = hasRay ? [h.u + ray.du * SIGHTLINE_REACH, h.v + ray.dv * SIGHTLINE_REACH] : from;
    let best = samples[0];
    let bestD = Infinity;
    for (const x of samples) {
      const d = distToSegment(x.p, from, to);
      if (d < bestD - 1e-9) {
        best = x;
        bestD = d;
      }
    }
    return { index, s: best.s, t: best.s * pace, via: hasRay ? ('ray' as const) : ('closest' as const) };
  });
}

/** First time the route enters each recorded Op sightline, scored or not. */
export function sightlineEntries(route: Pt[], report: TeamMapReport, pace: number): { spotIndex: number; t: number }[] {
  if (route.length < 2) return [];
  const samples = routeSamples(route);
  return report.operatorSpots.flatMap((spot, spotIndex) => {
    const wedge = sightlineWedge(spot);
    const entry = wedge ? samples.find((x) => pointInWedge(x.p, wedge)) : undefined;
    return entry ? [{ spotIndex, t: entry.s * pace }] : [];
  });
}

export interface CrossingState {
  /** Hazard indexes the squad has met by time t. */
  crossed: Set<number>;
  /** The most recently met hazard(s). */
  live: Set<number>;
}

export function crossingState(contacts: HazardContact[], t: number | null): CrossingState {
  const met = t === null ? [] : contacts.filter((c) => c.t <= t + 1e-9);
  const latest = Math.max(-Infinity, ...met.map((c) => c.t));
  return {
    crossed: new Set(met.map((c) => c.index)),
    live: new Set(met.filter((c) => latest - c.t <= SIMULTANEOUS_S).map((c) => c.index)),
  };
}

/** Safety score from the hazards met so far. Equals the evaluator's score once all are met. */
export function runningSafety(hazards: ExecuteHazard[], crossed: Set<number>): number {
  const sum = hazards.reduce((acc, h, i) => (crossed.has(i) ? acc + h.penalty : acc), 0);
  return Math.max(SAFETY_FLOOR, Math.min(100, 100 - sum));
}

export interface TimingRead {
  text: string;
  inWindow: boolean;
}

/** How the squad's arrival compares with the hazard's recorded timing. Null when nothing is recorded. */
export function timingRead(report: TeamMapReport, h: ExecuteHazard, t: number): TimingRead | null {
  const src = hazardSource(report, h);
  const at = `Squad at T+${t.toFixed(1)}s`;
  const window = src.op ?? (src.util && !src.util.isPlaceable ? src.util : undefined);
  if (window) {
    const inWindow = t >= window.p25T && t <= window.p75T;
    const where = inWindow ? 'inside' : t < window.p25T ? 'before' : 'after';
    const what = src.op ? 'Op timing window' : 'cast window';
    return { text: `${at}, ${where} the ${Math.round(window.p25T)}–${Math.round(window.p75T)}s ${what}`, inWindow };
  }
  if (src.sync) {
    const inWindow = Math.abs(t - src.sync.medianT) <= CAST_WINDOW_S;
    const where = inWindow ? `within ${CAST_WINDOW_S}s of` : t < src.sync.medianT ? 'before' : 'after';
    return { text: `${at}, ${where} the median cast at ${src.sync.medianT}s`, inWindow };
  }
  if (src.util) {
    const inWindow = t >= src.util.medianT;
    return { text: `${at}, ${inWindow ? 'after' : 'before'} median placement at ${src.util.medianT}s`, inWindow };
  }
  return null;
}
