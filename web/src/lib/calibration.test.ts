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
  sample: { ...DEMO.sample, seriesCount: 12 },
  validation: { ...DEMO.validation, operatorWalkForward: op, utilityWalkForward: util },
});

/** The flagship squads' primary maps in the public demo (engine/synthetic.py FLAGSHIP_HABITS). */
const FLAGSHIP: [string, string[]][] = [
  ['SYN-AUR', ['lotus', 'haven', 'ascent']],
  ['SYN-KRN', ['pearl', 'ascent', 'bind']],
];
const FLAGSHIP_SIDES = FLAGSHIP.flatMap(([team, maps]) =>
  maps.flatMap((map) => (['defender', 'attacker'] as const).map((side) => BUNDLE.reports[`${team}|${map}|${side}`]))
);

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
  it('says so plainly when nothing can be scored', () => {
    const c = calibration(DEMO, null, true);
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
    expect(strong.headline).toBe('12 series · later ones predicted from earlier ones');
    expect(strong.rows.map((r) => `${r.label} ${r.hits}/${r.n} vs ${r.chance}`)).toEqual(['Op spot 9/10 vs 0.4', 'Utility 7/8 vs 0.45']);
    expect(strong.tone).toBe('valid');
    expect(strong.tooltip).toContain('Op spot top-2 9/10 (95% CI 60–98%) vs 40% chance');

    const thin = calibration(withWF(wf(4, 5, 0.42), wf(0, 0, 0)), LEAGUE, false);
    expect(thin.rows[0]).toMatchObject({ hits: 4, n: 5, chance: 0.42 });
    expect(thin.tone).toBe('neutral');
    expect(thin.rows.map((r) => r.label)).toEqual(['Op spot']);
  });

  it('falls back to a labelled league score and shows the map meta it trails', () => {
    const c = calibration(DEMO, LEAGUE, false);
    expect(c.scope).toBe('league');
    expect(c.headline).toBe('League-wide · this map-side has 2 series, needs 3+');
    expect(c.rows[0]).toMatchObject({ hits: 100, n: 200, chance: 0.4, mapMeta: 0.6 });
    expect(c.rows[0].beatsChance).toBe(true);
    expect(c.tone).toBe('neutral');
    expect(c.tooltip).toContain('This map-side is not scored');
  });

  it('keeps the green shield when the blend ties map meta, comparing counts rather than rounded rates', () => {
    const tied = { top1Hits: 2, top2Hits: 2, top2Rate: 0.6667, top2Wilson: wilson(2, 3) };
    const clears: WalkForwardResult = { ...wf(2, 3, 0.1), mapMeta: tied, blend: { ...tied, teamWeight: 0.5 } };
    expect(wilson(2, 3).low).toBeGreaterThan(0.1);
    expect(calibration(withWF(clears, wf(0, 0, 0)), LEAGUE, false).tone).toBe('valid');
    const trailing = { ...clears, mapMeta: { ...tied, top2Hits: 3, top2Rate: 1 } };
    expect(calibration(withWF(trailing, wf(0, 0, 0)), LEAGUE, false).tone).toBe('neutral');
  });

  it('never turns an untested side into a 0% row', () => {
    expect(teamRows(DEMO)).toEqual([]);
    const untested = { operatorSpotRepeatability: repeatability(0, 0, 0, 0), openingUtilityRepeatability: repeatability(0, 0, 0, 0) };
    expect(leagueRows(untested)).toEqual([]);
    expect(leagueRows(null)).toEqual([]);
  });
});

describe('walk-forward on the 0-login demo', () => {
  it('scores the default Scout view from its own four series', () => {
    const c = calibration(BUNDLE.reports['SYN-AUR|lotus|defender'], BUNDLE.benchmark, true);
    expect(c.scope).toBe('team');
    expect(c.headline).toBe('4 series · later ones predicted from earlier ones');
    expect(c.rows.map((r) => `${r.label} ${r.hits}/${r.n}`)).toEqual(['Op spot 1/2', 'Utility 2/2']);
    for (const r of c.rows) expect(r.ci).toEqual(wilson(r.hits, r.n));
    // 1/2 cannot clear a 50% chance baseline, so the shield stays neutral.
    expect(c.tone).toBe('neutral');
    expect(c.tooltip).toContain('strictly earlier series');
  });

  it('predicts the last two of four series on every flagship map-side, and misses some', () => {
    const hits: number[] = [];
    for (const report of FLAGSHIP_SIDES) {
      expect(report.sample.seriesCount).toBe(4);
      const rows = teamRows(report);
      expect(rows.map((r) => r.label)).toEqual(['Op spot', 'Utility']);
      for (const r of rows) {
        // Two earlier series train; only the later two are tested.
        expect(r.n).toBe(report.sample.seriesCount - 2);
        expect(r.chance).toBeGreaterThan(0);
        expect(r.chance).toBeLessThan(1);
        hits.push(r.hits);
      }
    }
    expect(new Set(hits)).toEqual(new Set([1, 2]));
  });

  it('falls back to the demo league score on a map-side with two series', () => {
    const c = calibration(DEMO, BUNDLE.benchmark, true);
    expect(c.scope).toBe('league');
    expect(c.rows.map((r) => r.label)).toEqual(['Op spot', 'Utility']);
    for (const r of c.rows) {
      expect(r.n).toBeGreaterThan(2);
      expect(r.hits).toBeLessThan(r.n);
      expect(r.mapMeta).not.toBeNull();
    }
  });
});
