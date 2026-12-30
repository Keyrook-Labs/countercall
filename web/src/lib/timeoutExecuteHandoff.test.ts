import { describe, expect, it } from 'vitest';
import { computeCounterEconomy, COUNTER_COST_CREDITS } from './counterWhiteboard';
import { buildTimeoutExecuteBrief, executeEconomyLabel } from './timeoutExecuteHandoff';
import type { StressTestResult, TeamMapReport } from '../types';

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
