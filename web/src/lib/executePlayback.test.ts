import { describe, expect, it } from 'vitest';
import { evaluateExecutePlanClient, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { buildPresetRoutes } from '../presets';
import type { ExecuteHazard, OperatorSpot, PairedUtilitySync, TeamMapReport, UtilitySpot } from '../types';
import {
  crossingState,
  hazardContacts,
  pointAt,
  progressAt,
  runningSafety,
  timingRead,
  travelledPath,
} from './executePlayback';
import { angleDiff, pointInWedge, sightlineWedge, wedgeEntry, type Pt } from './sightline';

const REPORTS = Object.values((syntheticBundle as unknown as SyntheticBundle).reports) as TeamMapReport[];

/** East 0.4, then south 0.4: the corner is exactly half way. */
const ROUTE: Pt[] = [
  [0.1, 0.5],
  [0.5, 0.5],
  [0.5, 0.9],
];
const PACE = 20;

describe('route interpolation and active segment', () => {
  it('places the squad by arc length for progress 0..1', () => {
    expect(pointAt(ROUTE, 0)).toMatchObject({ u: 0.1, v: 0.5, segment: 0, heading: 0 });
    expect(pointAt(ROUTE, 0.25).u).toBeCloseTo(0.3);
    expect(pointAt(ROUTE, 0.75).v).toBeCloseTo(0.7);
    expect(pointAt(ROUTE, 0.75).heading).toBeCloseTo(Math.PI / 2);
    const end = pointAt(ROUTE, 1);
    expect([end.u, end.v, end.segment]).toEqual([0.5, 0.9, 1]);
  });

  it('switches segment at the shared waypoint, weighted by segment length', () => {
    expect(pointAt(ROUTE, 0.4999).segment).toBe(0);
    expect(pointAt(ROUTE, 0.5).segment).toBe(1);
    const uneven: Pt[] = [
      [0, 0],
      [0.1, 0],
      [0.4, 0],
    ];
    expect(pointAt(uneven, 0.2).segment).toBe(0);
    expect(pointAt(uneven, 0.3).segment).toBe(1);
  });

  it('clamps out-of-range input and survives degenerate routes', () => {
    expect(pointAt(ROUTE, -3).u).toBe(0.1);
    expect(pointAt(ROUTE, 7).v).toBe(0.9);
    expect(pointAt(ROUTE, Number.NaN).u).toBe(0.1);
    expect(pointAt([], 0.5)).toMatchObject({ u: 0, v: 0, segment: 0 });
    expect(pointAt([[0.2, 0.3]], 0.5)).toMatchObject({ u: 0.2, v: 0.3, segment: 0 });
    const stacked: Pt[] = [
      [0, 0],
      [0, 0],
      [1, 0],
    ];
    expect(pointAt(stacked, 0.5)).toMatchObject({ u: 0.5, segment: 1 });
  });

  it('maps clock time to progress and builds the travelled path', () => {
    expect([progressAt(0, 18), progressAt(9, 18), progressAt(40, 18), progressAt(-2, 18), progressAt(5, 0)]).toEqual([0, 0.5, 1, 0, 0]);
    const path = travelledPath(ROUTE, 0.75);
    expect(path).toHaveLength(3);
    expect(path[2][1]).toBeCloseTo(0.7);
    expect(travelledPath(ROUTE, 0.25)).toHaveLength(2);
  });
});

const spot = (over: Partial<OperatorSpot>): OperatorSpot => ({
  callout: 'Perch',
  x: 0,
  y: 0,
  u: 0.3,
  v: 0.2,
  radiusCm: 200,
  count: 4,
  share: 1,
  seriesCount: 2,
  medianT: 5,
  p25T: 3,
  p75T: 6,
  sightline: null,
  ...over,
});
const DOWN = { du: 0, dv: 0.3, halfAngleDeg: 10, n: 3, total: 4, kills: 1, casts: 2, seriesCount: 2 };
const sync = { callout: 'Ray', u: 0.8, v: 0.8, du: -0.3, dv: -0.1, medianT: 10 } as PairedUtilitySync;
const trap = { callout: 'Trap', u: 0.6, v: 0.6, du: -0.3, dv: 0, medianT: 4, isPlaceable: true } as UtilitySpot;

const hazard = (kind: ExecuteHazard['kind'], at: { callout: string; u: number; v: number }, penalty = 10) =>
  ({ kind, callout: at.callout, u: at.u, v: at.v, penalty }) as ExecuteHazard;

const fixture = (operatorSpots: OperatorSpot[]): TeamMapReport => ({
  ...REPORTS[0],
  operatorSpots,
  pairedUtilitySyncs: [sync],
  utilitySpots: [trap],
});

describe('Operator sightline wedge', () => {
  it('exists only when the engine recorded a direction', () => {
    expect(sightlineWedge(spot({}))).toBeNull();
    const w = sightlineWedge(spot({ sightline: DOWN }))!;
    expect(w.heading).toBeCloseTo(Math.PI / 2);
    expect(w.length).toBeCloseTo(0.375);
    expect(pointInWedge([0.3, 0.5], w)).toBe(true);
    expect(pointInWedge([0.45, 0.5], w)).toBe(false); // outside the half angle
    expect(pointInWedge([0.3, 0.65], w)).toBe(false); // beyond the drawn length
    expect(pointInWedge([0.3, 0.1], w)).toBe(false); // behind the perch
  });

  it('wraps angle differences across ±180°', () => {
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(-0.2);
  });

  // Apex (0.3, 0.2), looking down the map, ±10°, 0.375 long.
  const perch = spot({ sightline: DOWN });
  const tan = Math.tan((10 * Math.PI) / 180);

  it('finds where a route first enters the drawn sector, through an edge or the arc', () => {
    // Heading east at v = 0.5: enters the left edge at u = 0.3 − 0.3·tan 10°.
    const side = wedgeEntry([[0.1, 0.5], [0.5, 0.5]], perch)!;
    expect(side.segment).toBe(0);
    expect(0.1 + 0.4 * side.t).toBeCloseTo(0.3 - 0.3 * tan, 6);
    // Heading north up the axis: enters through the arc, 0.375 below the apex, on the second segment.
    const arc = wedgeEntry([[0.1, 0.9], [0.3, 0.9], [0.3, 0.2]], perch)!;
    expect(arc.segment).toBe(1);
    expect(0.9 - 0.7 * arc.t).toBeCloseTo(0.2 + 0.375, 6);
    expect(wedgeEntry([[0.3, 0.3], [0.6, 0.3]], perch)).toEqual({ segment: 0, t: 0 }); // starts inside
  });

  it('ignores routes behind the perch, outside the half angle or beyond its reach', () => {
    expect(wedgeEntry([[0.1, 0.1], [0.5, 0.1]], perch)).toBeNull();
    expect(wedgeEntry([[0.45, 0.2], [0.45, 0.45]], perch)).toBeNull();
    expect(wedgeEntry([[0.1, 0.6], [0.5, 0.6]], perch)).toBeNull();
    expect(wedgeEntry([[0.3, 0.3], [0.3, 0.3]], perch)).toEqual({ segment: 0, t: 0 }); // a standing squad
    expect(wedgeEntry([[0.1, 0.5], [0.5, 0.5]], spot({}))).toBeNull(); // no recorded aim
  });

  it('agrees with point membership along every demo preset route', () => {
    let crossings = 0;
    for (const r of REPORTS) {
      for (const p of buildPresetRoutes(r)) {
        for (const o of r.operatorSpots) {
          const w = sightlineWedge(o);
          if (!w) continue;
          const entry = wedgeEntry(p.waypoints, o);
          const sampled = Array.from({ length: 2001 }, (_, i) => pointAt(p.waypoints, i / 2000)).some((q) =>
            pointInWedge([q.u, q.v], w)
          );
          // Sampling can only miss a corner clip, never find a crossing the exact test does not.
          if (sampled) expect(entry).not.toBeNull();
          crossings += entry ? 1 : 0;
        }
      }
    }
    expect(crossings).toBeGreaterThan(20);
  });
});

describe('hazard crossing timing', () => {
  const perch = spot({ sightline: DOWN });
  const hazards = [hazard('OPERATOR_ZONE', perch, 24), hazard('OP_SYNC_UTILITY', sync, 11), hazard('PLACEABLE_SETUP', trap, 8)];
  const report = fixture([perch]);
  const contacts = hazardContacts(ROUTE, hazards, report, PACE);

  it('fires an Op zone when the squad enters its recorded sightline', () => {
    // The wedge edge crosses v = 0.5 at u = 0.3 − 0.3·tan 10°.
    const u = 0.3 - 0.3 * Math.tan((10 * Math.PI) / 180);
    expect(contacts[0].via).toBe('sightline');
    expect(contacts[0].t).toBeCloseTo(((u - 0.1) / 0.8) * PACE, 1);
  });

  it('falls back to closest approach without a recorded sightline', () => {
    const [c] = hazardContacts(ROUTE, hazards.slice(0, 1), fixture([spot({})]), PACE);
    expect(c.via).toBe('closest');
    expect(c.t).toBeCloseTo(5, 1);
  });

  it('fires utility on the aim ray and placeables at the trap itself', () => {
    expect(contacts[1].via).toBe('ray');
    expect(contacts[1].t).toBeCloseTo(15, 1);
    expect(contacts[2].via).toBe('closest');
    expect(contacts[2].s).toBeCloseTo(0.625, 2);
  });

  it('reports met and live hazards as the clock advances', () => {
    expect(crossingState(contacts, null).crossed.size).toBe(0);
    expect(crossingState(contacts, 0).crossed.size).toBe(0);
    const early = crossingState(contacts, contacts[0].t);
    expect([...early.crossed]).toEqual([0]);
    expect([...early.live]).toEqual([0]);
    const mid = crossingState(contacts, 13);
    expect([...mid.crossed].sort()).toEqual([0, 2]);
    expect([...mid.live]).toEqual([2]);
    const done = crossingState(contacts, PACE);
    expect(done.crossed.size).toBe(3);
    expect([...done.live]).toEqual([1]);
    const together = crossingState([{ ...contacts[0], t: 5 }, { ...contacts[1], t: 5.1 }], 9);
    expect(together.live.size).toBe(2);
  });

  it('adds penalties as they are met and clamps like the evaluator', () => {
    expect(runningSafety(hazards, new Set())).toBe(100);
    expect(runningSafety(hazards, new Set([0]))).toBe(76);
    expect(runningSafety(hazards, new Set([0, 1]))).toBe(65);
    expect(runningSafety([hazard('OPERATOR_ZONE', perch, 120)], new Set([0]))).toBe(5);
  });

  it('lights an aim-wedge crossing at the moment the squad walks into the recorded aim', () => {
    const [wedge] = hazardContacts(ROUTE, [hazard('OP_SIGHTLINE', perch, 10)], report, PACE);
    expect(wedge.via).toBe('sightline');
    expect(wedge.t).toBeCloseTo(contacts[0].t);
    expect(timingRead(report, hazard('OP_SIGHTLINE', perch), 5)?.text).toContain('inside the 3–6s Op timing window');
  });

  it('compares arrival with recorded timing only', () => {
    expect(timingRead(report, hazards[0], 5)).toEqual({ text: 'Squad at T+5.0s, inside the 3–6s Op timing window', inWindow: true });
    expect(timingRead(report, hazards[0], 2)?.text).toContain('before the 3–6s');
    expect(timingRead(report, hazards[1], 8)?.text).toContain('within 3s of the median cast at 10s');
    expect(timingRead(report, hazards[1], 15)?.inWindow).toBe(false);
    expect(timingRead(report, hazards[2], 9)?.text).toContain('after median placement at 4s');
    expect(timingRead(report, hazard('OPERATOR_ZONE', { callout: 'Nowhere', u: 0, v: 0 }), 1)).toBeNull();
  });

  it('ends every preset on the evaluator score, across the whole synthetic bundle', () => {
    let routes = 0;
    for (const r of REPORTS) {
      for (const p of buildPresetRoutes(r)) {
        const res = evaluateExecutePlanClient(r, p.waypoints, p.pace);
        if (res.safetyScore === null) continue;
        const c = hazardContacts(p.waypoints, res.hazards, r, p.pace);
        expect(c).toHaveLength(res.hazards.length);
        for (const x of c) expect(x.t >= 0 && x.t <= p.pace).toBe(true);
        const end = crossingState(c, p.pace).crossed;
        expect(end.size).toBe(res.hazards.length);
        expect(runningSafety(res.hazards, end)).toBe(res.safetyScore);
        routes += 1;
      }
    }
    expect(routes).toBeGreaterThan(100);
  });
});
