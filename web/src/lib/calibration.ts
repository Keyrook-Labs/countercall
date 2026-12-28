/** Walk-forward calibration: next-series hit rates against their baselines, or an honest "not scored". */
import type { LeagueBenchmark, TeamMapReport, WalkForwardResult, WilsonCI } from '../types';
import { ciRange, pct, plural } from '../format';

export interface WfRow {
  label: 'Op spot' | 'Utility';
  hits: number;
  n: number;
  ci: WilsonCI;
  /** Random top-2 baseline. */
  chance: number;
  /** The interval's lower bound clears chance. */
  beatsChance: boolean;
  /** League map-meta top-2 baseline. Only measured for the league benchmark. */
  mapMeta: number | null;
}

type Repeatability = LeagueBenchmark['operatorSpotRepeatability'];

function row(label: WfRow['label'], hits: number, n: number, ci: WilsonCI, chance: number, mapMeta: number | null): WfRow {
  return { label, hits, n, ci, chance, beatsChance: ci.low > chance, mapMeta };
}

/** Team map-side rows. A test with no evaluated series yields no row, never a 0% row. */
export function teamRows(report: TeamMapReport): WfRow[] {
  const pick = (label: WfRow['label'], wf: WalkForwardResult) =>
    wf.evaluatedSeries > 0
      ? [row(label, wf.top2Hits, wf.evaluatedSeries, wf.top2Wilson, wf.randomTop2Baseline ?? 0, null)]
      : [];
  return [...pick('Op spot', report.validation.operatorWalkForward), ...pick('Utility', report.validation.utilityWalkForward)];
}

export function leagueRows(benchmark: LeagueBenchmark | null | undefined): WfRow[] {
  if (!benchmark) return [];
  const pick = (label: WfRow['label'], r: Repeatability) =>
    r.evaluatedNextSeries > 0
      ? [row(label, r.top2Wilson.k, r.evaluatedNextSeries, r.top2Wilson, r.avgRandomTop2Baseline, r.mapMetaTop2Baseline ?? null)]
      : [];
  return [...pick('Op spot', benchmark.operatorSpotRepeatability), ...pick('Utility', benchmark.openingUtilityRepeatability)];
}

/** Why a map-side has no walk-forward score. A series needs two earlier ones before it can be predicted. */
export function notScoredReason(report: TeamMapReport): string {
  const n = report.sample.seriesCount;
  return n < 3 ? `needs 3+ series, this map-side has ${n}` : 'too few later series with Op rounds to test';
}

export function rowDetail(r: WfRow): string {
  const meta = r.mapMeta === null ? '' : `, league map meta ${pct(r.mapMeta)}`;
  return `${r.label} top-2 ${r.hits}/${r.n} (95% CI ${ciRange(r.ci)}) vs ${pct(r.chance)} chance${meta}`;
}

export interface Calibration {
  scope: 'team' | 'league' | 'none';
  rows: WfRow[];
  /** `valid` only when the Op row's interval clears chance and does not trail league map meta. */
  tone: 'valid' | 'neutral';
  /** What was tested; the pill prints each row under it. */
  headline: string;
  tooltip: string;
}

const METHOD = 'Each series is predicted from strictly earlier series only.';

export function calibration(report: TeamMapReport, benchmark: LeagueBenchmark | null | undefined, isDemo: boolean): Calibration {
  const team = teamRows(report);
  const league = team.length ? [] : leagueRows(benchmark);
  const rows = team.length ? team : league;
  if (!rows.length) {
    const none = isDemo ? 'No prior series in demo sample' : 'No prior series to test on this map-side';
    return {
      scope: 'none',
      rows,
      tone: 'neutral',
      headline: `Not scored: ${notScoredReason(report)}`,
      tooltip: `${none}. ${METHOD} Open Methodology.`,
    };
  }
  const scope = team.length ? 'team' : 'league';
  const [first] = rows;
  const series = report.sample.seriesCount;
  const headline =
    scope === 'team'
      ? `${series} series · later ones predicted from earlier ones`
      : series < 3
        ? `League-wide · this map-side has ${series} series, needs 3+`
        : 'League-wide · this map-side has too little history to test';
  const who =
    scope === 'team'
      ? 'This team on this map-side.'
      : `This map-side is not scored (${notScoredReason(report)}). League-wide over ${plural(first.n, 'next series', 'next series')}.`;
  return {
    scope,
    rows,
    tone: first.beatsChance && (first.mapMeta === null || first.hits / first.n >= first.mapMeta) ? 'valid' : 'neutral',
    headline,
    tooltip: `${who} ${rows.map(rowDetail).join('. ')}. ${METHOD} Open Methodology.`,
  };
}
