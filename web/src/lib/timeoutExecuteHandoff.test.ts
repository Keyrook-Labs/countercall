import { describe, expect, it } from 'vitest';
import { buildTimeoutExecuteBrief } from './counterWhiteboard';
import type { StressTestResult, TeamMapReport } from '../types';

const REPORT = {
  map: { key: 'haven', name: 'Haven', callouts: [] },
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
      { kind: 'flash', perchIndex: 0, u: 0.7, v: 0.4, startSec: 20, endSec: 22, blocksLine: false, crossingSec: 21, zoneArrivalSec: 21, wedgeCredit: 5, zoneCredit: 0 },
      { kind: 'smoke', perchIndex: 0, u: 0.71, v: 0.39, startSec: 18, endSec: 30, blocksLine: true, crossingSec: 21, zoneArrivalSec: 21, wedgeCredit: 10, zoneCredit: 12 },
    ],
  },
};

describe('buildTimeoutExecuteBrief', () => {
  it('sorts counter-utility cues chronologically and builds a headset comms call with Plan A delta', () => {
    const brief = buildTimeoutExecuteBrief({
      report: REPORT,
      routeLabel: 'C Long',
      paceSec: 22,
      result: RESULT,
      planADelta: 22,
    });
    expect(brief.safetyScore).toBe(76);
    expect(brief.rawPenalty).toBe(46);
    expect(brief.credit).toBe(22);
    expect(brief.finalPenalty).toBe(24);
    expect(brief.cues.map((c) => `${c.kind}@${c.startSec}`)).toEqual(['smoke@18', 'flash@20']);
    expect(brief.commsLine).toBe(
      '[HAVEN · C Long T+22s] T+18s Smoke C Site → T+20s Flash C Site → Hit T+22s · 46 raw − 22 credit = 24 net (+22 safer vs Plan A)',
    );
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
    expect(brief.commsLine).toBe('[HAVEN · Custom Route T+28s] Hit T+28s · safety 54');
  });
});
