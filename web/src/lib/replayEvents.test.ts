import { describe, expect, it } from 'vitest';
import type { SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import type { MapCallout, ReplayEvent } from '../types';
import {
  CALLOUT_WINDOW_S,
  MARKER_LANES,
  MARKER_SIZE,
  SEEK_LEAD_S,
  abilityName,
  activeCallouts,
  layoutMarkers,
  markerTop,
  nearestCallout,
  nextCallout,
  replayTimeline,
  seekTime,
  type MarkerSpot,
  type ReplayContext,
} from './replayEvents';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;

const callout = (label: string, u: number, v: number): MapCallout => ({
  region: label,
  superRegion: label[0],
  label,
  x: 0,
  y: 0,
  u,
  v,
});

const CTX: ReplayContext = {
  callouts: [callout('B Site', 0.5, 0.5), callout('C Site', 0.2, 0.2), callout('A Long', 0.8, 0.8)],
  scoutedTeamId: 'US',
  syncs: [{ agent: 'breach', ability: 'flashpoint', callout: 'C Site' }],
};

const cast = (t: number, over: Partial<ReplayEvent> = {}): ReplayEvent => ({
  t,
  kind: 'ability',
  teamId: 'US',
  agent: 'breach',
  ability: 'flashpoint',
  callout: 'C Site',
  u: 0.2,
  v: 0.2,
  ...over,
});

const opKill = (t: number, over: Partial<ReplayEvent> = {}): ReplayEvent => ({
  t,
  kind: 'kill',
  teamId: 'US',
  killer: 'Valk',
  victim: 'Vex',
  weapon: 'operator',
  firstKill: true,
  ku: 0.51,
  kv: 0.49,
  vu: 0.8,
  vv: 0.8,
  ...over,
});

describe('chronological event extraction', () => {
  const events: ReplayEvent[] = [
    { t: 40, kind: 'plant', site: 'A', u: 0.8, v: 0.8 },
    opKill(9.7),
    { t: 0, kind: 'spawn', teamId: 'US', u: 0.1, v: 0.1 },
    cast(8.2),
    cast(3, { teamId: 'THEM', agent: 'sova', ability: 'recon-bolt', callout: undefined, u: 0.79, v: 0.81 }),
  ];
  const timeline = replayTimeline(events, CTX);

  it('orders casts, kills and plants by time and drops spawn positions', () => {
    expect(timeline.map((c) => c.t)).toEqual([3, 8.2, 9.7, 40]);
    expect(timeline.map((c) => c.kind)).toEqual(['ability', 'ability', 'kill', 'plant']);
    // `id` keeps pointing at the source event.
    expect(timeline.map((c) => c.id)).toEqual([4, 3, 1, 0]);
  });

  it('words each event from recorded fields only', () => {
    expect(timeline.map((c) => c.text)).toEqual([
      'Sova Recon Bolt @ A Long',
      'Breach Flashpoint @ C Site',
      'Valk Operator First Contact @ B Site',
      'Spike Planted @ A Site',
    ]);
    expect(timeline[2].note).toBe('on Vex');
    expect(timeline[2].uv).toEqual([0.51, 0.49]);
    expect(timeline[0].note).toBe('cast origin');
    const [later] = replayTimeline([opKill(20, { firstKill: false, weapon: 'vandal', victim: undefined })], CTX);
    expect(later).toMatchObject({ text: 'Valk Vandal Kill @ B Site', tone: 'kill', note: null });
    const [bare] = replayTimeline([{ t: 1, kind: 'ability' }], { ...CTX, callouts: [] });
    expect(bare.text).toBe('Ability cast');
    expect(bare.uv).toBeNull();
  });

  it('marks a tell only when the scouted team repeats a recorded Op-sync cast', () => {
    expect(timeline[1]).toMatchObject({ tone: 'tell', note: 'Op-sync tell' });
    const [opponent] = replayTimeline([cast(8, { teamId: 'THEM' })], CTX);
    const [elsewhere] = replayTimeline([cast(8, { callout: 'B Site' })], CTX);
    expect(opponent.tone).toBe('util');
    expect(elsewhere.tone).toBe('util');
    expect(timeline[2].tone).toBe('sniper');
    expect(replayTimeline([opKill(5, { weapon: 'outlaw' })], CTX)[0].tone).toBe('sniper');
  });

  it('mirrors engine ability names and the nearest-callout rule', () => {
    expect(abilityName('dark-cover')).toBe('Dark Cover');
    expect(abilityName('zero-point')).toBe('ZERO/point');
    expect(abilityName('tailwind')).toBe('Tailwind (Dash)');
    expect(nearestCallout(CTX.callouts, [0.25, 0.22])).toBe('C Site');
    expect(nearestCallout(CTX.callouts, null)).toBeNull();
  });
});

describe('active callout window', () => {
  const timeline = replayTimeline([cast(8.2), opKill(9.7), cast(9.9, { teamId: 'THEM' })], CTX);
  const texts = (t: number) => activeCallouts(timeline, t).map((c) => c.t);

  it('opens at the event time and closes after the window', () => {
    expect(texts(8.19)).toEqual([]);
    expect(texts(8.2)).toEqual([8.2]);
    expect(texts(8.2 + CALLOUT_WINDOW_S - 0.01)).toContain(8.2);
    expect(texts(8.2 + CALLOUT_WINDOW_S)).not.toContain(8.2);
    expect(texts(30)).toEqual([]);
  });

  it('keeps the sniper kill on top of newer casts', () => {
    expect(texts(10)).toEqual([9.7, 8.2, 9.9]);
  });

  it('previews the Op peek inside the seek lead, else the next event', () => {
    const crowded = replayTimeline([cast(8.5), opKill(9.7)], CTX);
    expect(nextCallout(crowded, 8.2)?.t).toBe(9.7);
    expect(nextCallout(crowded, 8.1)?.t).toBe(8.5);
    expect(nextCallout(crowded, 9.7)).toBeNull();
  });
});

describe('marker seek', () => {
  it('lands 1.5s before the event without float noise', () => {
    expect(SEEK_LEAD_S).toBe(1.5);
    expect(seekTime(9.7, 25)).toBe(8.2);
    expect(seekTime(9.75, 25)).toBe(8.25);
    expect(seekTime(11.3, 25)).toBe(9.8);
  });

  it('clamps to the replay bounds', () => {
    expect(seekTime(0.9, 25)).toBe(0);
    expect(seekTime(1.5, 25)).toBe(0);
    expect(seekTime(40, 25)).toBe(25);
  });

  it('sets up every recorded Operator contact in the demo replays', () => {
    let contacts = 0;
    for (const report of Object.values(BUNDLE.reports)) {
      const ctx = { callouts: report.map.callouts, scoutedTeamId: report.team.teamId, syncs: report.pairedUtilitySyncs };
      for (const replay of report.replays) {
        const timeline = replayTimeline(replay.events, ctx);
        expect(timeline.length).toBe(replay.events.filter((e) => e.kind !== 'spawn').length);
        timeline.forEach((c, i) => i && expect(c.t).toBeGreaterThanOrEqual(timeline[i - 1].t));
        for (const kill of timeline.filter((c) => c.tone === 'sniper')) {
          contacts++;
          expect(kill.text).toMatch(/ (Operator|Outlaw|Marshal) (First Contact|Kill) @ /);
          const t = seekTime(kill.t, 120);
          expect(kill.t - t).toBeCloseTo(SEEK_LEAD_S, 6);
          expect(nextCallout(timeline, t)?.id).toBe(kill.id);
          expect(activeCallouts(timeline, kill.t)[0].id).toBe(kill.id);
        }
      }
    }
    expect(contacts).toBeGreaterThan(0);
  });
});

/** Pairs of hit boxes that overlap; a marker is drawn centred on x at the top of its lane. */
function collisions(spots: MarkerSpot[]): number {
  let n = 0;
  for (let i = 0; i < spots.length; i++)
    for (let j = i + 1; j < spots.length; j++) {
      const dx = Math.abs(spots[i].x - spots[j].x);
      const dy = Math.abs(markerTop(spots[i].lane) - markerTop(spots[j].lane));
      if (dx < MARKER_SIZE - 1e-6 && dy < MARKER_SIZE - 1e-6) n++;
    }
  return n;
}

/** Round-clock track width at 1280×800. */
const TRACK = 954;

describe('marker lanes', () => {
  const mk = (id: number, t: number, kind: 'ability' | 'kill' | 'plant' = 'ability') => ({ id, t, kind });
  const nudged = (spots: MarkerSpot[]) => spots.filter((s) => Math.abs(s.x - s.anchorX) > 1e-6);

  it('stacks closely timed casts into lanes without moving them', () => {
    const spots = layoutMarkers([mk(0, 8.2), mk(1, 8.2), mk(2, 8.4)], 25, TRACK);
    expect(spots.map((s) => s.lane)).toEqual([1, 2, 0]);
    expect(nudged(spots)).toEqual([]);
    expect(collisions(spots)).toBe(0);
    expect(spots[0].anchorX).toBeCloseTo((8.2 / 25) * TRACK, 6);
  });

  it('gives a kill or the plant the top lane', () => {
    const spots = layoutMarkers([mk(0, 9.7), mk(1, 9.7, 'kill'), mk(2, 9.8), mk(3, 40, 'plant')], 45, TRACK);
    expect(spots.map((s) => [s.id, s.lane])).toEqual([[0, 1], [1, 0], [2, 2], [3, 0]]);
    expect(collisions(spots)).toBe(0);
  });

  it('slides a marker right only when every lane is taken, keeping its true time', () => {
    const spots = layoutMarkers([0, 1, 2, 3, 4].map((id) => mk(id, 8.2)), 25, TRACK);
    expect(nudged(spots).map((s) => s.id)).toEqual([MARKER_LANES, MARKER_LANES + 1]);
    for (const s of nudged(spots)) {
      expect(s.x - s.anchorX).toBeCloseTo(MARKER_SIZE, 6);
      expect(s.anchorX).toBeCloseTo((8.2 / 25) * TRACK, 6);
    }
    expect(collisions(spots)).toBe(0);
  });

  it('keeps a burst at the end of the round inside the track', () => {
    const spots = layoutMarkers(Array.from({ length: 9 }, (_, id) => mk(id, 25)), 25, TRACK);
    expect(collisions(spots)).toBe(0);
    for (const s of spots) expect(s.x).toBeLessThanOrEqual(TRACK);
    expect(Math.min(...spots.map((s) => s.x))).toBeCloseTo(TRACK - 2 * MARKER_SIZE, 6);
  });

  it('tightens the spacing instead of spilling off a track too narrow for every marker', () => {
    const spots = layoutMarkers(Array.from({ length: 30 }, (_, id) => mk(id, 1)), 25, 60);
    for (const s of spots) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(60);
    }
    expect(new Set(spots.map((s) => `${s.lane}:${s.x.toFixed(3)}`)).size).toBe(30);
  });

  it('lays out the same way whatever order the events arrive in', () => {
    const events = [mk(0, 4.3), mk(1, 4.3), mk(2, 6.4), mk(3, 6.6, 'kill'), mk(4, 6.6), mk(5, 50.8, 'plant')];
    expect(layoutMarkers([...events].reverse(), 53, TRACK)).toEqual(layoutMarkers(events, 53, TRACK));
  });

  it('leaves no marker covered in any demo replay, from phone width to 1280×800', () => {
    let replays = 0;
    let markers = 0;
    for (const report of Object.values(BUNDLE.reports)) {
      const ctx = { callouts: report.map.callouts, scoutedTeamId: report.team.teamId, syncs: report.pairedUtilitySyncs };
      for (const replay of report.replays) {
        const timeline = replayTimeline(replay.events, ctx);
        // Same clock span as the workbench.
        const domain = Math.max(25, Math.ceil(Math.max(...replay.events.map((e) => e.t)) + 2));
        for (const width of [144, 500, TRACK]) {
          const spots = layoutMarkers(timeline, domain, width);
          expect(spots).toHaveLength(timeline.length);
          expect(collisions(spots)).toBe(0);
        }
        replays++;
        markers += timeline.length;
      }
    }
    expect(replays).toBeGreaterThan(100);
    expect(markers).toBeGreaterThan(1000);
  });
});
