import { describe, expect, it } from 'vitest';
import syntheticBundle from './data/synthetic-bundle.json';

describe('Synthetic demo bundle contract & GRID license boundary', () => {
  it('contains strictly synthetic teams and zero real GRID names', () => {
    const raw = JSON.stringify(syntheticBundle);
    expect(syntheticBundle.isSyntheticDemo).toBe(true);
    expect(syntheticBundle.teams.length).toBe(5);
    for (const realName of ['Cloud9 Kia', 'G2 Esports', 'Sentinels', 'FlyQuest Red', 'VCT Americas']) {
      expect(raw.includes(realName)).toBe(false);
    }
  });

  it('includes counter cards, operator spots, and spatial honesty note', () => {
    const reports = Object.values(syntheticBundle.reports) as Array<{
      counterCards: unknown[];
      validation: { spatialHonestyNote: string };
    }>;
    expect(reports.length).toBeGreaterThanOrEqual(20);
    for (const r of reports) {
      expect(r.counterCards.length).toBeGreaterThanOrEqual(2);
      expect(r.validation.spatialHonestyNote).toContain('never fabricated');
    }
  });
});
