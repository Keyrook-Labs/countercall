/** 2D round replay cinema: chronological event callouts, the live callout window and marker seek math. */
import type { MapCallout, PairedUtilitySync, ReplayEvent } from '../types';
import { titleCase } from '../format';

/** A marker jump lands this long before the event, so the setup is on screen before it happens. */
export const SEEK_LEAD_S = 1.5;
/** How long an event stays live in the callout strip. */
export const CALLOUT_WINDOW_S = 2.5;

/** `sniper`: Operator, Outlaw or Marshal kill. `tell`: a scouted cast matching a recorded Op-sync pattern. */
export type CalloutTone = 'sniper' | 'kill' | 'plant' | 'tell' | 'util';

export interface ReplayCallout {
  /** Index into the replay's event array. */
  id: number;
  t: number;
  kind: 'ability' | 'kill' | 'plant';
  tone: CalloutTone;
  /** e.g. "Breach Flashpoint @ C Site" or "Valk Operator First Contact @ B Site". */
  text: string;
  note: string | null;
  teamId: string | null;
  /** Map anchor: cast origin, shooter position or plant spot. */
  uv: [number, number] | null;
}

export interface ReplayContext {
  callouts: MapCallout[];
  scoutedTeamId: string;
  syncs: Pick<PairedUtilitySync, 'agent' | 'ability' | 'callout'>[];
}

const SNIPERS = new Set(['operator', 'outlaw', 'marshal']);

/** Mirrors engine/maps.py where the display name is not the ability id in title case. */
const ABILITY_NAMES: Record<string, string> = {
  'zero-point': 'ZERO/point',
  tailwind: 'Tailwind (Dash)',
  rendezvous: 'Rendezvous (TP)',
  gatecrash: 'Gatecrash (TP)',
  gravnet: 'GravNet',
  'tour-de-force': 'Tour De Force (Op Ult)',
};

export function abilityName(id: string): string {
  return ABILITY_NAMES[id] ?? id.split('-').map(titleCase).join(' ');
}

/** Same nearest-callout rule as the engine; minimap UV is an isotropic scale of world space. */
export function nearestCallout(callouts: MapCallout[], uv: [number, number] | null): string | null {
  if (!uv) return null;
  let best: string | null = null;
  let bestD = Infinity;
  for (const c of callouts) {
    const d = Math.hypot(c.u - uv[0], c.v - uv[1]);
    if (d < bestD) {
      bestD = d;
      best = c.label;
    }
  }
  return best;
}

const point = (u: number | undefined, v: number | undefined): [number, number] | null =>
  u === undefined || v === undefined ? null : [u, v];

const at = (what: string, where: string | null) => (where ? `${what} @ ${where}` : what);

function toCallout(e: ReplayEvent, id: number, ctx: ReplayContext): ReplayCallout | null {
  const teamId = e.teamId ?? null;
  if (e.kind === 'ability') {
    const uv = point(e.u, e.v);
    const where = e.callout ?? nearestCallout(ctx.callouts, uv);
    const tell =
      teamId === ctx.scoutedTeamId &&
      ctx.syncs.some((s) => s.agent === e.agent && s.ability === e.ability && s.callout === where);
    const who = [e.agent && titleCase(e.agent), e.ability && abilityName(e.ability)].filter(Boolean).join(' ');
    return {
      id,
      t: e.t,
      kind: 'ability',
      tone: tell ? 'tell' : 'util',
      text: at(who || 'Ability cast', where),
      note: tell ? 'Op-sync tell' : 'cast origin',
      teamId,
      uv,
    };
  }
  if (e.kind === 'kill') {
    const uv = point(e.ku, e.kv);
    const what = [e.killer, e.weapon && titleCase(e.weapon), e.firstKill ? 'First Contact' : 'Kill'].filter(Boolean).join(' ');
    return {
      id,
      t: e.t,
      kind: 'kill',
      tone: SNIPERS.has(e.weapon ?? '') ? 'sniper' : 'kill',
      text: at(what, nearestCallout(ctx.callouts, uv)),
      note: e.victim ? `on ${e.victim}` : null,
      teamId,
      uv,
    };
  }
  if (e.kind === 'plant') {
    const uv = point(e.u, e.v);
    const where = e.site ? `${e.site} Site` : nearestCallout(ctx.callouts, uv);
    return { id, t: e.t, kind: 'plant', tone: 'plant', text: at('Spike Planted', where), note: null, teamId: null, uv };
  }
  // Spawn positions are not events.
  return null;
}

/** Every recorded cast, kill and plant of a round, in the order it happened. */
export function replayTimeline(events: ReplayEvent[], ctx: ReplayContext): ReplayCallout[] {
  return events
    .map((e, id) => toCallout(e, id, ctx))
    .filter((c): c is ReplayCallout => c !== null)
    .sort((a, b) => a.t - b.t || a.id - b.id);
}

const PRIORITY: Record<CalloutTone, number> = { sniper: 4, kill: 3, plant: 2, tell: 1, util: 0 };
const EPS = 1e-6;

/** Events live at `t` (event.t ≤ t < event.t + window): most important first, then most recent. */
export function activeCallouts(timeline: ReplayCallout[], t: number, windowS = CALLOUT_WINDOW_S): ReplayCallout[] {
  return timeline
    .filter((c) => c.t <= t + EPS && t < c.t + windowS - EPS)
    .sort((a, b) => PRIORITY[b.tone] - PRIORITY[a.tone] || b.t - a.t || b.id - a.id);
}

/** What the strip previews: a sniper kill inside the seek lead (the peek about to happen), else the next event. */
export function nextCallout(timeline: ReplayCallout[], t: number, leadS = SEEK_LEAD_S): ReplayCallout | null {
  const ahead = timeline.filter((c) => c.t > t + EPS);
  return ahead.find((c) => c.tone === 'sniper' && c.t - t <= leadS + EPS) ?? ahead[0] ?? null;
}

/** Round-clock marker hit box and its three stacked lanes, which start under the tick labels (px). */
export const MARKER_SIZE = 11;
export const MARKER_LANES = 3;
export const MARKER_TOP = 13;

export const markerTop = (lane: number) => MARKER_TOP + lane * MARKER_SIZE;

export interface MarkerSpot {
  id: number;
  lane: number;
  /** Centre of the hit box, px from the track's left edge. */
  x: number;
  /** The event's true time on the axis. `x` differs only when all lanes were taken there. */
  anchorX: number;
}

/**
 * Stack replay markers so no two hit boxes overlap. Kills and the plant prefer the top lane, casts the
 * lower two; a marker takes any free lane, and slides right only when none is free. Returned in time order.
 */
export function layoutMarkers(
  timeline: Pick<ReplayCallout, 'id' | 't' | 'kind'>[],
  domain: number,
  width: number
): MarkerSpot[] {
  const lanes: MarkerSpot[][] = Array.from({ length: MARKER_LANES }, () => []);
  // Full-size spacing, shrunk evenly only if the track is too narrow to hold every marker.
  const gap = Math.min(MARKER_SIZE, width / Math.max(1, Math.ceil(timeline.length / MARKER_LANES)));
  const edge = (lane: number) => lanes[lane][lanes[lane].length - 1]?.x ?? -Infinity;

  const spots = [...timeline]
    .sort((a, b) => a.t - b.t || a.id - b.id)
    .map((e) => {
      const anchorX = Math.max(0, Math.min(width, (e.t / domain) * width));
      const order = e.kind === 'ability' ? [1, 2, 0] : [0, 1, 2];
      const free = order.find((l) => edge(l) + gap <= anchorX);
      const lane = free ?? order.reduce((best, l) => (edge(l) < edge(best) ? l : best));
      const spot = { id: e.id, lane, anchorX, x: free === undefined ? edge(lane) + gap : anchorX };
      lanes[lane].push(spot);
      return spot;
    });

  // Pull anything pushed past the end back inside, keeping the spacing.
  for (const lane of lanes) {
    let limit = width;
    for (let i = lane.length - 1; i >= 0; i--) {
      lane[i].x = Math.min(lane[i].x, limit);
      limit = lane[i].x - gap;
    }
  }
  return spots;
}

/** Marker jump target: `leadS` seconds before the event, clamped to the replay. */
export function seekTime(eventT: number, maxT: number, leadS = SEEK_LEAD_S): number {
  return Math.max(0, Math.min(maxT, Math.round((eventT - leadS) * 100) / 100));
}
