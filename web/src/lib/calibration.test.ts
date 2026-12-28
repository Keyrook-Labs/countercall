import { describe, expect, it } from 'vitest';
import type { SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { wilson } from '../format';
import type { LeagueBenchmark, TeamMapReport, WalkForwardResult } from '../types';
import { calibration, leagueRows, teamRows } from './calibration';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const DEMO = BUNDLE.reports['SYN-VPR|haven|defender'];

const wf = (hits: number, n: number, chance: number): WalkForwardResult => ({
  evaluatedSeries: n,
  top1Hits: hits,
  top2Hits: hits,
  top1Rate: n ? hits / n : 0,
  top2Rate: n ? hits / n : 0,
  top2Wilson: wilson(hits, n),
  randomTop2Baseline: chance,
  status: n >= 3 ? 'VALIDATED' : n ? 'LOW_SAMPLE' : 'INSUFFICIENT_HISTORY',
});

const withWF = (op: WalkForwardResult, util: WalkForwardResult): TeamMapReport => ({
  ...DEMO,
  validation: { ...DEMO.validation, operatorWalkForward: op, utilityWalkForward: util },
});

/** Invented league figures. */
const repeatability = (hits: number, n: number, chance: number, meta: number) => ({
  teamMapCohorts: 10,
  evaluatedNextSeries: n,
  top1Wilson: wilson(hits, n),
  top2Wilson: wilson(hits, n),
  avgRandomTop2Baseline: chance,
  liftVsRandom: hits / n - chance,
  mapMetaTop2Baseline: meta,
  liftVsMapMeta: hits / n - meta,
});
const LEAGUE: LeagueBenchmark = {
  operatorSpotRepeatability: repeatability(100, 200, 0.4, 0.6),
  openingUtilityRepeatability: repeatability(180, 200, 0.4, 0.85),
};

describe('walk-forward calibration', () => {
  it('says so plainly when the demo sample has no prior series', () => {
    const c = calibration(DEMO, BUNDLE.benchmark, true);
    expect(c.scope).toBe('none');
    expect(c.rows).toEqual([]);
    expect(c.tone).toBe('neutral');
    expect(c.headline).toBe('Not scored: needs 3+ series, this map-side has 2');
    expect(c.tooltip.startsWith('No prior series in demo sample.')).toBe(true);
    expect(c.headline + c.tooltip).not.toMatch(/\d+%/);
    expect(calibration(DEMO, null, false).tooltip.startsWith('No prior series to test on this map-side.')).toBe(true);
  });

  it('reports the team hit rate against chance, green only when the interval clears it', () => {
    const strong = calibration(withWF(wf(9, 10, 0.4), wf(7, 8, 0.45)), LEAGUE, false);
    expect(strong.scope).toBe('team');
    expect(strong.headline).toBe('Op spot 90% vs 40% chance (9/10) · Utility 88% vs 45% chance');
    expect(strong.tone).toBe('valid');
    expect(strong.tooltip).toContain('Op spot top-2 9/10 (95% CI 60–98%) vs 40% chance');

    const thin = calibration(withWF(wf(4, 5, 0.42), wf(0, 0, 0)), LEAGUE, false);
    expect(thin.headline).toBe('Op spot 80% vs 42% chance (4/5)');
    expect(thin.tone).toBe('neutral');
    expect(thin.rows.map((r) => r.label)).toEqual(['Op spot']);
  });

  it('falls back to a labelled league score and shows the map meta it trails', () => {
    const c = calibration(DEMO, LEAGUE, false);
    expect(c.scope).toBe('league');
    expect(c.headline).toBe('League Op spot 50% vs 40% chance · 60% map meta');
    expect(c.rows[0].beatsChance).toBe(true);
    expect(c.tone).toBe('neutral');
    expect(c.tooltip).toContain('This map-side is not scored');
  });

  it('never turns an untested side into a 0% row', () => {
    expect(teamRows(DEMO)).toEqual([]);
    expect(leagueRows(BUNDLE.benchmark)).toEqual([]);
    expect(leagueRows(null)).toEqual([]);
  });
});
