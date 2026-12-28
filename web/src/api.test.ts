import { describe, expect, it } from 'vitest';
import { evaluateExecutePlanClient } from './api';
import syntheticBundle from './data/synthetic-bundle.json';
import type { TeamMapReport } from './types';

describe('Synthetic demo bundle contract & GRID license boundary', () => {
  it('contains strictly synthetic teams and zero real GRID names', () => {
    const raw = JSON.stringify(syntheticBundle);
    expect(syntheticBundle.isSyntheticDemo).toBe(true);
    expect(syntheticBundle.teams.length).toBe(5);
    for (const realName of ['Cloud9 Kia', 'G2 Esports', 'Sentinels', 'FlyQuest Red', 'VCT Americas']) {
      expect(raw.includes(realName)).toBe(false);
    }
  });

  it('includes counter cards, timeout buckets, operator spots, and spatial honesty note', () => {
    const reports = Object.values(syntheticBundle.reports) as unknown as TeamMapReport[];
    expect(reports.length).toBeGreaterThanOrEqual(20);
    for (const r of reports) {
      expect(r.counterCards.length).toBeGreaterThanOrEqual(2);
      expect(r.validation.spatialHonestyNote).toContain('never fabricated');
      expect(r.timeoutBuckets).toBeDefined();
      expect(r.timeoutBuckets?.all.rounds).toBe(r.sample.roundsCount);
      for (const k of ['full_buy', 'half_force', 'eco', 'pistol', 'post_loss', 'post_win', 'late_clutch']) {
        expect(r.timeoutBuckets?.[k]).toBeDefined();
      }
    }
  });

  it('client-side execute stress-test flags Operator exposure and scores clean lanes higher', () => {
    const reports = Object.values(syntheticBundle.reports) as unknown as TeamMapReport[];
    const rep = reports.find((r) => r.operatorSpots.length > 0 && r.side === 'defender')!;
    expect(rep).toBeDefined();
    const op0 = rep.operatorSpots[0];
    const hot = evaluateExecutePlanClient(
      rep,
      [
        [Math.max(0.02, op0.u - 0.08), Math.max(0.02, op0.v - 0.08)],
        [op0.u, op0.v],
        [Math.min(0.98, op0.u + 0.08), Math.min(0.98, op0.v + 0.08)],
      ],
      Math.max(6, op0.medianT)
    );
    expect(hot.safetyScore).toBeGreaterThanOrEqual(5);
    expect(hot.safetyScore).toBeLessThanOrEqual(100);
    expect(hot.hazards.some((h) => h.kind === 'OPERATOR_ZONE')).toBe(true);
    expect(hot.preClearChecklist.length).toBeGreaterThanOrEqual(1);

    const clean = evaluateExecutePlanClient(rep, [[0.01, 0.01], [0.02, 0.02]], 18);
    expect(clean.safetyScore).toBeGreaterThan(hot.safetyScore);
  });
});
