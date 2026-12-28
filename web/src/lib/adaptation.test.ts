import { describe, expect, it } from 'vitest';
import type { SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { newcombeDiff, wilson } from '../format';
import type { SeriesSample, TeamMapReport } from '../types';
import {
  MIN_ADAPTATION_SERIES,
  NEEDS_SERIES,
  adaptation,
  adaptationSummary,
  oneSeriesNote,
  perchShare,
  trendLabel,
  type ReadyAdaptation,
} from './adaptation';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;

/** Series n of an invented timeline, one week apart. */
function series(n: number, rounds: number, opRounds: number, perches: Record<string, number> = {}): SeriesSample {
  return {
    seriesId: `s${n}`,
    date: `2026-03-${String(n * 7).padStart(2, '0')}`,
    rounds,
    opRounds,
    sniperRounds: opRounds,
    perches: Object.entries(perches).map(([callout, count]) => ({ callout, count })),
  };
}

function ready(timeline: SeriesSample[], order: string[] = []): ReadyAdaptation {
  const read = adaptation(timeline, order);
  if (read.status !== 'ready') throw new Error(`expected a split, got ${read.status}`);
  return read;
}

/** Four series whose early and recent halves hold `early` and `recent` Op rounds out of `n` each. */
const opOnly = (early: number, recent: number, n: number) =>
  ready([series(1, n / 2, early), series(2, n / 2, 0), series(3, n / 2, recent), series(4, n / 2, 0)]);

describe('adaptation: series needed', () => {
  it('says "needs 4+ series" below four and never splits', () => {
    expect([MIN_ADAPTATION_SERIES, NEEDS_SERIES]).toEqual([4, 'needs 4+ series']);
    for (let n = 0; n < 4; n++) {
      const timeline = Array.from({ length: n }, (_, i) => series(i + 1, 12, 4, { 'A Door': 4 }));
      expect(adaptation(timeline)).toEqual({ status: 'needs_series', seriesCount: n });
    }
    expect(adaptation([1, 2, 3, 4].map((n) => series(n, 12, 4))).status).toBe('ready');
  });
});

describe('adaptation: chronological early-vs-recent split', () => {
  const timeline = [series(1, 10, 1), series(2, 10, 1), series(3, 10, 3), series(4, 10, 3)];

  it('sums each half and reports the Op rate delta in percentage points', () => {
    const a = ready(timeline);
    expect(a.early).toMatchObject({ tags: 'S1–S2', seriesCount: 2, rounds: 20, opRounds: 2, sniperRounds: 2 });
    expect(a.recent).toMatchObject({ tags: 'S3–S4', seriesCount: 2, rounds: 20, opRounds: 6, sniperRounds: 6 });
    expect(a.early.opRateCI).toEqual(wilson(2, 20));
    expect(a.recent.opRateCI).toEqual(wilson(6, 20));
    expect([a.deltaPp, a.trend, trendLabel(a)]).toEqual([20, 'up', '+20 pp']);
  });

  it('splits by date whatever order the series arrive in', () => {
    expect(ready([timeline[3], timeline[0], timeline[2], timeline[1]])).toEqual(ready(timeline));
  });

  it('gives the middle series of an odd count to the recent half', () => {
    const a = ready([...timeline, series(5, 10, 5)]);
    expect([a.early.tags, a.recent.tags, a.early.rounds, a.recent.rounds]).toEqual(['S1–S2', 'S3–S5', 20, 30]);
    // 11/30 − 2/20 = 26.7 points.
    expect(a.deltaPp).toBe(27);
    const eight = ready(Array.from({ length: 8 }, (_, i) => series(i + 1, 10, 2)));
    expect([eight.early.tags, eight.recent.tags]).toEqual(['S1–S4', 'S5–S8']);
  });

  it('reads a move of 5 points or less as steady, in both directions', () => {
    // 4/20 → 5/20 and 7/20 → 6/20 are exactly ±5 points.
    expect(opOnly(4, 5, 20)).toMatchObject({ deltaPp: 5, trend: 'steady' });
    expect(opOnly(7, 6, 20)).toMatchObject({ deltaPp: -5, trend: 'steady' });
    expect(trendLabel(opOnly(7, 6, 20))).toBe('steady');
    expect(opOnly(10, 13, 50)).toMatchObject({ deltaPp: 6, trend: 'up' });
    expect(trendLabel(opOnly(13, 10, 50))).toBe('−6 pp');
    expect(opOnly(12, 4, 40)).toMatchObject({ deltaPp: -20, trend: 'down' });
    expect(opOnly(0, 0, 20).deltaPp).toBe(0);
  });

  it('calls a change real only when the Newcombe interval excludes zero', () => {
    // Reference values from engine/stats.py:newcombe_diff_interval.
    expect(newcombeDiff(6, 20, 2, 20)).toEqual({ diff: 0.2, low: -0.0536, high: 0.4305 });
    expect(newcombeDiff(12, 40, 4, 40)).toEqual({ diff: 0.2, low: 0.0232, high: 0.3657 });
    expect(newcombeDiff(0, 24, 3, 24)).toEqual({ diff: -0.125, low: -0.31, high: 0.0353 });
    expect(newcombeDiff(1, 3, 2, 3)).toEqual({ diff: -0.3333, low: -0.7178, high: 0.3158 });
    expect(newcombeDiff(0, 0, 2, 3)).toEqual({ diff: 0, low: -1, high: 1 });

    const thin = opOnly(2, 6, 20);
    expect([thin.diffCI, thin.separated]).toEqual([newcombeDiff(6, 20, 2, 20), false]);
    expect(opOnly(4, 12, 40).separated).toBe(true);
    expect(opOnly(12, 4, 40).separated).toBe(true);
  });
});

describe('adaptation: #1 sniper perch', () => {
  const four = (early: Record<string, number>[], recent: Record<string, number>[]) =>
    [...early, ...recent].map((perches, i) => series(i + 1, 10, Object.values(perches).reduce((a, b) => a + b, 0), perches));
  const ORDER = ['A Door', 'C Hall', 'B Upper', 'A Stairs'];

  it('is held when the same perch tops both halves', () => {
    const a = ready(four([{ 'A Door': 2, 'C Hall': 1 }, { 'A Door': 1 }], [{ 'A Door': 1 }, { 'A Door': 1, 'B Upper': 1 }]), ORDER);
    expect(a.perch).toEqual({
      status: 'held',
      early: { callout: 'A Door', count: 3, seenIn: ['S1', 'S2'] },
      recent: { callout: 'A Door', count: 2, seenIn: ['S3', 'S4'] },
    });
    expect(perchShare(a.perch.early, a.early)).toBe('A Door 3/4');
    expect(oneSeriesNote(a)).toBeNull();
  });

  it('is shifted when another perch takes over, and says when one series carries it', () => {
    const a = ready(four([{ 'A Door': 2 }, { 'A Door': 1, 'C Hall': 1 }], [{ 'A Stairs': 3 }, { 'A Door': 1 }]), ORDER);
    expect(a.perch.status).toBe('shifted');
    expect([perchShare(a.perch.early, a.early), perchShare(a.perch.recent, a.recent)]).toEqual(['A Door 3/4', 'A Stairs 3/4']);
    expect(oneSeriesNote(a)).toBe('A Stairs comes from S3 alone');

    const repeated = ready(four([{ 'A Door': 2 }, { 'A Door': 2 }], [{ 'A Stairs': 2 }, { 'A Stairs': 2 }]), ORDER);
    expect([repeated.perch.status, oneSeriesNote(repeated)]).toEqual(['shifted', null]);
  });

  it('holds a perch that shares first place, and names both sides of a tie otherwise', () => {
    const level: Record<string, number>[] = [{ 'A Door': 2 }, { 'C Hall': 2 }];
    expect(ready(four(level, [{ 'C Hall': 2 }, { 'C Hall': 1 }]), ORDER).perch).toMatchObject({
      status: 'held',
      early: { callout: 'C Hall', count: 2 },
      recent: { callout: 'C Hall', count: 3 },
    });
    const moved = ready(four(level, [{ 'B Upper': 2 }, { 'B Upper': 1 }]), ORDER);
    expect(moved.perch).toMatchObject({ status: 'shifted', early: { callout: 'A Door / C Hall', count: 2 } });
  });

  it('refuses to call a #1 from one round or a three-way tie', () => {
    const one = ready(four([{ 'A Door': 1 }, {}], [{ 'A Door': 2 }, { 'A Door': 1 }]), ORDER);
    expect([one.perch.status, one.perch.early]).toEqual(['unclear', null]);
    expect(perchShare(one.perch.early, one.early)).toBe('no #1 (1 sniper rd)');
    expect(perchShare(one.perch.recent, one.recent)).toBe('A Door 3/3');

    const wide = ready(four([{ 'A Door': 2, 'C Hall': 2 }, { 'B Upper': 2 }], [{ 'A Door': 2 }, { 'A Door': 2 }]), ORDER);
    expect([wide.perch.status, wide.perch.early]).toEqual(['unclear', null]);
  });

  it('states both samples, both intervals and the noise verdict in full', () => {
    const text = adaptationSummary(opOnly(7, 6, 20));
    expect(text).toContain('Early S1–S2 vs recent S3–S4');
    expect(text).toContain('35% (95% CI 18–57%, n=20 rds) → 30% (95% CI 15–52%, n=20 rds): −5 pp');
    expect(text).toContain('difference 95% CI −32 to +23 pp, within sampling noise');
    expect(text).toContain('#1 sniper perch unclear');
  });
});

describe('adaptation on the 0-login demo', () => {
  const read = (report: TeamMapReport) =>
    adaptation(report.seriesTimeline, report.operatorSpots.map((s) => s.callout));

  it('splits every map-side with four series and accounts for every round', () => {
    let split = 0;
    for (const [key, report] of Object.entries(BUNDLE.reports)) {
      const a = read(report);
      if (report.sample.seriesCount < 4) {
        expect(a, key).toEqual({ status: 'needs_series', seriesCount: report.sample.seriesCount });
        continue;
      }
      if (a.status !== 'ready') throw new Error(`${key} did not split`);
      expect(a.early.rounds + a.recent.rounds, key).toBe(report.sample.roundsCount);
      expect(a.early.opRounds + a.recent.opRounds, key).toBe(report.operatorProfile.operatorRounds);
      expect(a.early.seriesCount + a.recent.seriesCount, key).toBe(report.sample.seriesCount);
      split++;
    }
    expect(split).toBe(18);
  });

  it('reads the default view as a steady Op rate with a moved #1 perch from one series', () => {
    const a = read(BUNDLE.reports['SYN-AUR|lotus|defender']) as ReadyAdaptation;
    expect([a.early.opRounds, a.recent.opRounds, a.early.rounds, a.recent.rounds]).toEqual([7, 6, 20, 20]);
    expect([a.deltaPp, a.trend, a.separated]).toEqual([-5, 'steady', false]);
    expect([perchShare(a.perch.early, a.early), a.perch.status, perchShare(a.perch.recent, a.recent)]).toEqual([
      'A Door 3/7',
      'shifted',
      'A Stairs 3/6',
    ]);
    expect(oneSeriesNote(a)).toBe('A Stairs comes from S3 alone');
  });

  it('shows both held and shifted perches across the demo', () => {
    const statuses = new Set(
      Object.values(BUNDLE.reports).flatMap((r) => {
        const a = read(r);
        return a.status === 'ready' ? [a.perch.status] : [];
      })
    );
    expect(statuses).toEqual(new Set(['held', 'shifted', 'unclear']));
  });
});
