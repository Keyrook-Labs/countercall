import { describe, expect, it } from 'vitest';
import { evaluateExecutePlanClient, reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { computeCounterEconomy, COUNTER_COST_CREDITS, DEFAULT_COUNTER_BUDGET, optimizeCounterPlan, planCounter } from './counterWhiteboard';
import { buildTimeoutExecuteBrief, executeEconomyLabel } from './timeoutExecuteHandoff';
import { buildPresetRoutes } from '../presets';
import type { StressTestResult, TeamMapReport } from '../types';
import goldenOptimizer from '../../../tests/golden_optimizer.json';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const getDemoReport = (team: string, map: string, side: 'defender' | 'attacker') => BUNDLE.reports[reportKey(team, map, side)] ?? null;

const REPORT = {
  team: { teamId: 'SYN-AUR' },
  map: { key: 'haven', name: 'Haven', callouts: [] },
  side: 'defender',
  operatorSpots: [
    { callout: 'C Site', u: 0.72, v: 0.38 },
    { callout: 'A Long', u: 0.24, v: 0.44 },
  ],
} as unknown as TeamMapReport;

const RESULT: StressTestResult = {
  verdict: 'AMBER_CONTESTED',
  verdictLabel: 'Contested exposure',
  safetyScore: 76,
  exposureIndex: 24,
  waypointsCount: 4,
  executePaceSec: 22,
  totalHazardsFound: 2,
  hazardsCount: 2,
  penaltyFormula: '100 - 24 = 76',
  preClearChecklist: [],
  honestyNote: '',
  hazards: [],
  mitigation: {
    rawPenalty: 46,
    credit: 22,
    finalPenalty: 24,
    counters: [
      { kind: 'flash', perchIndex: 0, u: 0.7, v: 0.4, startSec: 20.046, endSec: 22.046, blocksLine: false, crossingSec: 21, zoneArrivalSec: 21, wedgeCredit: 0, zoneCredit: 0 },
      { kind: 'smoke', perchIndex: 0, u: 0.71, v: 0.39, startSec: 14.864, endSec: 26.864, blocksLine: true, crossingSec: 21, zoneArrivalSec: 21, wedgeCredit: 10, zoneCredit: 12 },
    ],
  },
};

describe('counter-utility reference economy', () => {
  it('charges each placement and rounds efficiency to a tenth', () => {
    expect(COUNTER_COST_CREDITS).toEqual({ smoke: 200, flash: 250 });
    expect(computeCounterEconomy(RESULT.mitigation!.counters, 54, 76)).toEqual({
      smokeCount: 1, flashCount: 1, totalCostCredits: 450, safetyDelta: 22, safetyPer100Cr: 4.9,
    });
    expect(executeEconomyLabel(computeCounterEconomy([{ kind: 'smoke' }], 54, 76))).toBe('200 cr · +11.0 safety/100cr');
  });

  it('distinguishes no spend, no mitigation and a negative change', () => {
    expect(computeCounterEconomy([], 54, 54)).toEqual({
      smokeCount: 0, flashCount: 0, totalCostCredits: 0, safetyDelta: 0, safetyPer100Cr: null,
    });
    expect(computeCounterEconomy([{ kind: 'flash' }, { kind: 'flash' }], 54, 54)).toMatchObject({
      smokeCount: 0, flashCount: 2, totalCostCredits: 500, safetyPer100Cr: 0,
    });
    expect(computeCounterEconomy([{ kind: 'flash' }], 54, 48)).toMatchObject({ safetyDelta: -6, safetyPer100Cr: -2.4 });
  });
});

describe('buildTimeoutExecuteBrief', () => {
  it('sorts counter-utility cues chronologically and builds a headset comms call with Plan A delta', () => {
    const brief = buildTimeoutExecuteBrief({
      report: REPORT,
      routeLabel: 'C Long',
      paceSec: 22.044,
      result: RESULT,
      planADelta: 13,
    });
    expect(brief.safetyScore).toBe(76);
    expect(brief.rawPenalty).toBe(46);
    expect(brief.credit).toBe(22);
    expect(brief.finalPenalty).toBe(24);
    expect(brief.cues.map((c) => [c.kind, c.startSec, c.endSec])).toEqual([['smoke', 14.9, 26.9], ['flash', 20, 22]]);
    expect(brief.cues[0].summary).toBe('T+14.9s Smoke LoS Block C Site · blocks LoS (10w + 12z)');
    expect(brief.economy).toMatchObject({ totalCostCredits: 450, safetyDelta: 22, safetyPer100Cr: 4.9 });
    expect(brief.commsLine).toBe(
      '[HAVEN · C Long T+22s] T+14.9s Smoke C Site → T+20s Flash C Site → Hit T+22s · 46 raw − 22 credit = 24 net (+13 safer vs Plan A) · 450 cr',
    );
  });

  it('measures safety lift from the score floor when raw penalty exceeds it', () => {
    const result = { ...RESULT, safetyScore: 12, exposureIndex: 88,
      mitigation: { ...RESULT.mitigation!, rawPenalty: 110, finalPenalty: 88 } };
    const brief = buildTimeoutExecuteBrief({ report: REPORT, routeLabel: 'C Long', paceSec: 22, result });
    expect(brief.economy).toMatchObject({ safetyDelta: 7, safetyPer100Cr: 1.6 });
  });

  it('works cleanly with zero counter-utility placements', () => {
    const bare = { ...RESULT, safetyScore: 54, exposureIndex: 46, mitigation: undefined };
    const brief = buildTimeoutExecuteBrief({
      report: REPORT,
      routeLabel: 'Custom Route',
      paceSec: 28,
      result: bare,
    });
    expect(brief.cues).toEqual([]);
    expect(brief.rawPenalty).toBeNull();
    expect(brief.economy).toMatchObject({ totalCostCredits: 0, safetyDelta: 0, safetyPer100Cr: null });
    expect(brief.commsLine).toBe('[HAVEN · Custom Route T+28s] Hit T+28s · safety 54');
  });
});

describe('optimizeCounterPlan', () => {
  it('finds the budget-optimal counter plan on synthetic Haven C Long without wasting credits', () => {
    const report = getDemoReport('SYN-AUR', 'haven', 'defender');
    expect(report).toBeTruthy();
    const cLong = buildPresetRoutes(report!).find((p) => p.label === 'C Long')!;
    const plan = optimizeCounterPlan(report!, cLong.waypoints, cLong.pace, DEFAULT_COUNTER_BUDGET);
    expect(plan).not.toBeNull();
    expect(plan!.budgetCredits).toBe(450);
    expect(plan!.counters.length).toBeGreaterThanOrEqual(1);
    expect(plan!.counters.length).toBeLessThanOrEqual(2);
    expect(plan!.economy.totalCostCredits).toBeLessThanOrEqual(450);
    expect(plan!.safetyGain).toBeGreaterThanOrEqual(22);
    expect(plan!.mitigatedSafety).toBe(plan!.baselineSafety + plan!.safetyGain);
    expect(plan!.economy.safetyPer100Cr).toBeGreaterThan(0);
  });

  it('respects a tight 200 cr budget cap (single smoke only) and rejects unaffordable budgets', () => {
    const report = getDemoReport('SYN-AUR', 'haven', 'defender')!;
    const cLong = buildPresetRoutes(report).find((p) => p.label === 'C Long')!;
    const smokeOnly = optimizeCounterPlan(report, cLong.waypoints, cLong.pace, 200);
    expect(smokeOnly).not.toBeNull();
    expect(smokeOnly!.counters).toHaveLength(1);
    expect(smokeOnly!.counters[0].kind).toBe('smoke');
    expect(smokeOnly!.economy.totalCostCredits).toBe(200);
    expect(smokeOnly!.safetyGain).toBe(22);
    expect(smokeOnly!.economy.safetyPer100Cr).toBe(11);
    expect(optimizeCounterPlan(report, cLong.waypoints, cLong.pace, 100)).toBeNull();
  });

  it('selects a 2-piece counter combo when a route crosses two distinct scored Operator perches', () => {
    const report = getDemoReport('SYN-AUR', 'lotus', 'defender')!;
    const route: [number, number][] = [[0.2, 0.8], [0.55, 0.45], [0.78, 0.28]];
    const singleBudget = optimizeCounterPlan(report, route, 18, 200);
    const fullBudget = optimizeCounterPlan(report, route, 18, 450);
    expect(singleBudget).not.toBeNull();
    expect(fullBudget).not.toBeNull();
    expect(fullBudget!.counters.map((c) => c.kind)).toEqual(['smoke', 'smoke']);
    expect(fullBudget!.economy.totalCostCredits).toBe(400);
    expect([fullBudget!.baselineSafety, fullBudget!.mitigatedSafety]).toEqual([20, 54]);
    expect(fullBudget!.mitigatedSafety).toBeGreaterThan(singleBudget!.mitigatedSafety);
    expect(fullBudget!.result.mitigation!.finalPenalty).toBeLessThan(singleBudget!.result.mitigation!.finalPenalty);
  });

  it('regression: the dual-perch Haven route is floored, so no spend is recommended at any budget', () => {
    // This route scores max(5, 100 − 114) = 5. The best pair only reaches 100 − 102, still the floor:
    // the optimizer used to recommend up to 450 cr here for "+0 safety".
    const report = getDemoReport('SYN-AUR', 'haven', 'defender')!;
    const [op0, op1] = report.operatorSpots;
    const dualRoute: [number, number][] = [
      [Math.max(0.05, op0.u - 0.1), Math.min(0.95, op0.v + 0.1)],
      [Math.min(0.95, op0.u + 0.04), Math.max(0.05, op0.v - 0.04)],
      [Math.min(0.95, op1.u + 0.04), Math.max(0.05, op1.v - 0.04)],
      [Math.min(0.95, op1.u + 0.1), Math.max(0.05, op1.v - 0.1)],
    ];
    expect(evaluateExecutePlanClient(report, dualRoute, 22, []).penaltyFormula).toBe('max(5, 100 − 114) = 5 (floor 5)');
    for (const budget of [200, 450, 1000]) expect(optimizeCounterPlan(report, dualRoute, 22, budget)).toBeNull();
  });

  // The MCP tool (engine/analytics.py:optimize_counter_plan) pins the same fixture, placement for placement.
  it.each(goldenOptimizer.cases)('matches the Python optimizer exactly: $name', (c) => {
    const report = goldenOptimizer.reports[c.report as keyof typeof goldenOptimizer.reports] as unknown as TeamMapReport;
    const route = goldenOptimizer.routes[c.route as keyof typeof goldenOptimizer.routes] as [number, number][];
    const plan = optimizeCounterPlan(report, route, c.executePaceSec, c.budgetCredits);
    if (c.plan === null) {
      expect(plan).toBeNull();
      return;
    }
    expect(plan).not.toBeNull();
    const { result, ...rest } = plan!;
    const { penaltyFormula, mitigation, ...expected } = c.plan;
    expect(rest).toStrictEqual(expected);
    expect(result.penaltyFormula).toBe(penaltyFormula);
    expect(result.mitigation).toStrictEqual(mitigation);
  });

  it('never sells credits for +0 safety on a floored route, even when a piece removes penalty', () => {
    const report = goldenOptimizer.reports.floored as unknown as TeamMapReport;
    const route = goldenOptimizer.routes.vertical as [number, number][];
    const pace = 18;
    const baseline = evaluateExecutePlanClient(report, route, pace, []);
    expect(baseline.safetyScore).toBe(5);
    expect(baseline.penaltyFormula).toBe('max(5, 100 − 120) = 5 (floor 5)');
    const smoke = planCounter(report, route, pace, 'smoke', 0)!;
    const scored = evaluateExecutePlanClient(report, route, pace, [smoke]);
    expect(scored.mitigation!.credit).toBeGreaterThan(0);
    expect(scored.safetyScore).toBe(5);
    expect(optimizeCounterPlan(report, route, pace, 1000)).toBeNull();
  });
});
