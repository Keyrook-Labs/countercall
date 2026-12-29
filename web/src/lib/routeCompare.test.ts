import { describe, expect, it } from 'vitest';
import { collectRouteHazards, evaluateExecutePlanClient, reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { wilson } from '../format';
import { buildPresetRoutes, type PresetRoute } from '../presets';
import type { OperatorSpot, PairedUtilitySync, TeamMapReport, UtilitySpot } from '../types';
import {
  compareRoutes,
  formatDelta,
  nextAlternate,
  routeLabel,
  sameRoute,
  scopedPlan,
  tagAnchor,
  type PinnedPlan,
  type Route,
  type RouteComparison,
  type RoutePlan,
} from './routeCompare';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORTS = Object.values(BUNDLE.reports) as TeamMapReport[];

const spot = (callout: string, u: number, v: number, count = 4): OperatorSpot => ({
  callout,
  x: 0,
  y: 0,
  u,
  v,
  radiusCm: 100,
  count,
  share: 0.4,
  seriesCount: 2,
  medianT: 14,
  p25T: 12,
  p75T: 16,
});

const util = (callout: string, u: number, v: number, over: Partial<UtilitySpot> = {}): UtilitySpot => ({
  agent: 'cypher',
  ability: 'trapwire',
  abilityLabel: 'Trapwire',
  category: 'trap',
  isPlaceable: true,
  callout,
  x: 0,
  y: 0,
  u,
  v,
  du: 0,
  dv: 0,
  radiusCm: 100,
  aimCoherence: 0.9,
  count: 6,
  seriesCount: 3,
  medianT: 8,
  p25T: 6,
  p75T: 10,
  roundWinRate: 0.5,
  roundWinCI: wilson(3, 6),
  opPairedCount: 0,
  ...over,
});

const sync = (callout: string, u: number, v: number, count = 3): PairedUtilitySync => ({
  agent: 'omen',
  ability: 'dark-cover',
  abilityLabel: 'Dark Cover',
  category: 'smoke',
  callout,
  count,
  shareOfOpRounds: 0.3,
  medianT: 13,
  u,
  v,
  du: 0,
  dv: 0,
});

function fixture(over: Partial<TeamMapReport>, rounds = 20): TeamMapReport {
  const base = REPORTS[0];
  return {
    ...base,
    sample: { ...base.sample, roundsCount: rounds },
    operatorSpots: [],
    pairedUtilitySyncs: [],
    utilitySpots: [],
    ...over,
  };
}

const plan = (waypoints: Route, pace = 18, label = 'Route'): RoutePlan => ({ label, waypoints, pace });
/** Up the left side and up the right side of the map; both finish top centre. */
const LEFT: Route = [
  [0.2, 0.9],
  [0.2, 0.3],
  [0.5, 0.1],
];
const RIGHT: Route = [
  [0.8, 0.9],
  [0.8, 0.3],
  [0.5, 0.1],
];
const ONE_OP = fixture({ operatorSpots: [spot('A Long', 0.2, 0.3)] });

describe('exposure delta', () => {
  it('reads safer when Plan B leaves a critical Op zone', () => {
    const c = compareRoutes(ONE_OP, plan(LEFT), plan(RIGHT));
    expect([c.a.safety, c.b.safety, c.a.exposure, c.b.exposure]).toEqual([76, 100, 24, 0]);
    expect(c).toMatchObject({ delta: 24, tone: 'safer', deltaLabel: '+24 safer', identical: false, floored: false });
    expect(c.headline).toBe('Plan B avoids A Long Op zone (+24)');
  });

  it('reads riskier in the other direction', () => {
    const c = compareRoutes(ONE_OP, plan(RIGHT), plan(LEFT));
    expect(c).toMatchObject({ delta: -24, tone: 'riskier', deltaLabel: '−24 riskier' });
    expect(c.headline).toBe('Plan B adds A Long Op zone (−24)');
  });

  it('reads tied for the same route, and says it has not changed', () => {
    const c = compareRoutes(ONE_OP, plan(LEFT), plan(LEFT));
    expect(c).toMatchObject({ delta: 0, tone: 'tied', deltaLabel: '0 tied', identical: true });
    expect(c.headline).toBe('Plan B is still the same route as Plan A');
  });

  it('names the trade when two different routes tie', () => {
    const report = fixture({ operatorSpots: [spot('A Long', 0.2, 0.3), spot('B Long', 0.8, 0.3)] });
    const c = compareRoutes(report, plan(LEFT), plan(RIGHT));
    expect(c).toMatchObject({ delta: 0, tone: 'tied', identical: false });
    expect(c.headline).toBe('Tied at 24 exposure: Plan B avoids A Long Op zone but adds B Long Op zone');
  });

  it('is Plan B safety minus Plan A safety from the stress-test evaluator', () => {
    const report = REPORTS.find((r) => r.operatorSpots.length > 1)!;
    const [x, y] = buildPresetRoutes(report);
    const c = compareRoutes(report, x, y);
    const a = evaluateExecutePlanClient(report, x.waypoints, x.pace);
    const b = evaluateExecutePlanClient(report, y.waypoints, y.pace);
    expect(c.delta).toBe(b.safetyScore! - a.safetyScore!);
    expect([c.a.formula, c.b.formula]).toEqual([a.penaltyFormula, b.penaltyFormula]);
  });

  it('does not score a map side under 3 rounds', () => {
    const c = compareRoutes(fixture({ operatorSpots: [spot('A Long', 0.2, 0.3)] }, 2), plan(LEFT), plan(RIGHT));
    expect(c).toMatchObject({ delta: null, tone: 'unscored', deltaLabel: 'not scored', hazards: [] });
  });

  it('formats signed deltas', () => {
    expect([24, -18, 0, null].map(formatDelta)).toEqual(['+24 safer', '−18 riskier', '0 tied', 'not scored']);
  });
});

describe('hazard attribution', () => {
  const report = fixture({
    operatorSpots: [spot('A Long', 0.2, 0.3)],
    pairedUtilitySyncs: [sync('A Lobby', 0.2, 0.6)],
    utilitySpots: [util('B Site', 0.8, 0.5)],
  });

  it('splits avoided and added hazards into Operator and utility penalty', () => {
    const c = compareRoutes(report, plan(LEFT), plan(RIGHT));
    expect(c.hazards.map((h) => [h.name, h.change, h.penaltyA, h.penaltyB, h.swing])).toEqual([
      ['A Long Op zone', 'avoided', 24, 0, 24],
      ['Cypher Trapwire at B Site', 'added', 0, 12, -12],
      ['Omen Dark Cover at A Lobby', 'avoided', 11, 0, 11],
    ]);
    expect([c.a.opPenalty, c.b.opPenalty, c.a.utilityPenalty, c.b.utilityPenalty]).toEqual([24, 0, 11, 12]);
    expect(c.delta).toBe(24 + 11 - 12);
    expect(c.headline).toBe('Plan B avoids A Long Op zone and 1 more (+23)');
  });

  it('names an Operator zone that moves against the delta', () => {
    const both = fixture({
      operatorSpots: [spot('A Long', 0.2, 0.3), spot('B Tree', 0.8, 0.3, 1)],
      pairedUtilitySyncs: [sync('A Lobby', 0.2, 0.6)],
    });
    const c = compareRoutes(both, plan(LEFT), plan(RIGHT));
    expect(c.delta).toBe(24 + 11 - 15);
    expect(c.headline).toBe('Plan B avoids A Long Op zone but adds B Tree Op zone (+20)');
  });

  it('marks a zone lighter when only distance or timing changes its penalty', () => {
    // 0.12 from the perch is inside the zone but outside the critical 0.095.
    const wide: Route = [
      [0.32, 0.9],
      [0.32, 0.3],
      [0.5, 0.1],
    ];
    const byDistance = compareRoutes(ONE_OP, plan(LEFT), plan(wide));
    expect(byDistance.hazards).toMatchObject([{ change: 'lighter', penaltyA: 24, penaltyB: 15, swing: 9 }]);
    expect(byDistance.headline).toBe('Plan B eases A Long Op zone (+9)');

    const byTiming = compareRoutes(ONE_OP, plan(LEFT, 18), plan(LEFT, 60));
    expect(byTiming.hazards).toMatchObject([{ change: 'lighter', penaltyA: 24, penaltyB: 16 }]);
    expect(byTiming).toMatchObject({ paceShiftSec: 42, delta: 8, identical: false });
  });

  it('never calls a hazard avoided when it only fell past the scored top 8', () => {
    const traps = Array.from({ length: 8 }, (_, i) => util(`P${i}`, 0.1 + i * 0.1, 0.5, { count: 4 }));
    const crowded = fixture({ pairedUtilitySyncs: [sync('Mid', 0.5, 0.9, 1)], utilitySpots: traps });
    const near: Route = [
      [0.5, 0.9],
      [0.55, 0.95],
    ];
    const through: Route = [
      [0.1, 0.5],
      [0.9, 0.5],
      [0.5, 0.9],
    ];
    expect(collectRouteHazards(crowded, through, 18)).toHaveLength(9);
    const c = compareRoutes(crowded, plan(near), plan(through));
    expect(c.b).toMatchObject({ scored: 8, found: 9 });
    expect(c.hazards.find((h) => h.kind === 'OP_SYNC_UTILITY')).toMatchObject({ change: 'past_cap_b', swing: 7 });
    expect(c.hazards.reduce((n, h) => n + h.swing, 0)).toBe(c.delta);
    expect(c.delta).toBe(7 - 8 * 8);
    expect(c.headline).toBe('Plan B adds Cypher Trapwire at P0 and 7 more (−57)');
  });

  it('flags the score floor, where the delta is smaller than the penalty difference', () => {
    const traps = Array.from({ length: 9 }, (_, i) => util(`P${i}`, 0.1 + i * 0.1, 0.5));
    const c = compareRoutes(
      fixture({ utilitySpots: traps }),
      plan([
        [0.5, 0.95],
        [0.6, 0.95],
      ]),
      plan([
        [0.1, 0.5],
        [0.9, 0.5],
      ])
    );
    expect(c).toMatchObject({ floored: true, delta: 5 - 100 });
    expect(c.b.utilityPenalty).toBe(96);
  });
});

/** Every ordered pair of distinct presets on every demo map side. */
const PAIRS = REPORTS.flatMap((report) => {
  const presets = buildPresetRoutes(report);
  return presets.flatMap((x) => presets.filter((y) => y !== x).map((y) => ({ report, x, y })));
});

const mirrored: Record<string, string> = {
  avoided: 'added',
  added: 'avoided',
  lighter: 'heavier',
  heavier: 'lighter',
  same: 'same',
  past_cap_a: 'past_cap_b',
  past_cap_b: 'past_cap_a',
};

describe('swap invariance on the demo league', () => {
  const byKey = (c: RouteComparison) => [...c.hazards].sort((a, b) => a.key.localeCompare(b.key));

  it('negates the delta and mirrors every hazard when A and B trade places', () => {
    expect(PAIRS.length).toBeGreaterThan(300);
    const changes = new Set<string>();
    for (const { report, x, y } of PAIRS) {
      const ab = compareRoutes(report, x, y);
      const ba = compareRoutes(report, y, x);
      expect(ba.delta).toBe(ab.delta === 0 ? 0 : -ab.delta!);
      expect(ba.paceShiftSec).toBe(ab.paceShiftSec === 0 ? 0 : -ab.paceShiftSec);
      expect([ba.a, ba.b]).toEqual([ab.b, ab.a]);
      expect(byKey(ba).map((h) => [h.key, h.change, h.penaltyA, h.penaltyB])).toEqual(
        byKey(ab).map((h) => [h.key, mirrored[h.change], h.penaltyB, h.penaltyA])
      );
      ab.hazards.forEach((h) => changes.add(h.change));
    }
    expect([...changes]).toEqual(expect.arrayContaining(['avoided', 'added', 'past_cap_a', 'past_cap_b']));
  });

  it('reconciles the hazard swings with the delta and writes a complete summary', () => {
    for (const { report, x, y } of PAIRS) {
      const c = compareRoutes(report, x, y);
      if (!c.floored) expect(c.hazards.reduce((n, h) => n + h.swing, 0)).toBe(c.delta);
      expect(c.headline).toMatch(/^(Plan B|Tied)/);
      expect(c.headline).not.toMatch(/undefined|NaN|null/);
      // Every hazard resolves to its record, so no name falls back to the generic "… utility".
      expect(c.hazards.filter((h) => / utility$/.test(h.name))).toEqual([]);
    }
  });
});

describe('plan scope and alternates', () => {
  const pinned: PinnedPlan = { ...plan(LEFT), scope: reportKey('SYN-AUR', 'lotus', 'defender') };

  it('drops Plan A on a team, map or side switch', () => {
    expect(scopedPlan(pinned, reportKey('SYN-AUR', 'Lotus', 'defender'))).toBe(pinned);
    for (const other of [
      reportKey('SYN-KRN', 'lotus', 'defender'),
      reportKey('SYN-AUR', 'haven', 'defender'),
      reportKey('SYN-AUR', 'lotus', 'attacker'),
      '',
    ]) {
      expect(scopedPlan(pinned, other)).toBeNull();
    }
    expect(scopedPlan(null, pinned.scope)).toBeNull();
  });

  const preset = (id: string, waypoints: Route): PresetRoute => ({ id, label: id, tempo: 'default', pace: 18, waypoints });
  const P = [preset('one', LEFT), preset('two', RIGHT), preset('three', [[0.5, 0.9], [0.5, 0.1]])];

  it('picks the next distinct preset, wrapping and skipping the pinned route', () => {
    expect(nextAlternate(P, P[0].waypoints)?.id).toBe('two');
    expect(nextAlternate(P, P[2].waypoints)?.id).toBe('one');
    expect(nextAlternate(P, P[0].waypoints, P[1].waypoints)?.id).toBe('three');
    const custom: Route = [[0.1, 0.1], [0.2, 0.2]];
    expect(nextAlternate(P, custom)?.id).toBe('one');
    expect(nextAlternate(P, custom, LEFT)?.id).toBe('two');
    expect(nextAlternate([P[0]], LEFT)).toBeNull();
    expect(nextAlternate([], LEFT)).toBeNull();
  });

  it('labels a preset route by name and anything edited as custom', () => {
    expect(routeLabel(P, [...RIGHT])).toBe('two');
    expect(routeLabel(P, RIGHT.slice(1))).toBe('Custom route');
    expect(sameRoute(LEFT, [...LEFT])).toBe(true);
    expect(sameRoute(LEFT, RIGHT)).toBe(false);
  });

  it('tags each route where it is farthest from the other', () => {
    expect(tagAnchor(LEFT, RIGHT)[0]).toBeCloseTo(0.2);
    expect(tagAnchor(RIGHT, LEFT)[0]).toBeCloseTo(0.8);
    const shared: Route = [[0, 0], [1, 0]];
    expect(tagAnchor(shared, shared)).toEqual([0.5, 0]);
  });
});
