/**
 * Walk-forward calibration: next-series hit rates of team history, league map meta and the blend of the two,
 * against chance, all on the same held-out series; or an honest "not scored".
 */
import type { LeagueBenchmark, Repeatability, TeamMapReport, WalkForwardResult, WilsonCI } from '../types';
import { ciRange, pct, plural } from '../format';

export interface WfRow {
  label: 'Op spot' | 'Utility';
  /** Team history alone. */
  hits: number;
  n: number;
  ci: WilsonCI;
  /** Random top-2 baseline, weighted by the same held-out series. */
  chance: number;
  /** League map-meta top-2 rate on the same series, and its hit count; null when not measured. */
  mapMeta: number | null;
  metaHits: number | null;
  /** Team history shrunk toward map meta, on the same series; null when not measured. */
  blend: { hits: number; ci: WilsonCI; teamWeight: number } | null;
  /** The headline pick's interval (blend, else team history) clears chance. */
  beatsChance: boolean;
}

/** The pick a coach should use: the blend where it is measured, else team history. */
export const bestPick = (r: WfRow): { hits: number; ci: WilsonCI } => r.blend ?? r;

/** Whether that pick hit at least as often as map meta. Counts are compared where known: rates are rounded. */
function keepsUpWithMeta(r: WfRow): boolean {
  if (r.metaHits !== null) return bestPick(r).hits >= r.metaHits;
  return r.mapMeta === null || bestPick(r).hits / r.n >= r.mapMeta;
}

function row(
  label: WfRow['label'],
  team: { hits: number; n: number; ci: WilsonCI; chance: number },
  mapMeta: number | null,
  metaHits: number | null,
  blend: WfRow['blend']
): WfRow {
  return { label, ...team, mapMeta, metaHits, blend, beatsChance: (blend ?? team).ci.low > team.chance };
}

/** Team map-side rows. A test with no evaluated series yields no row, never a 0% row. */
export function teamRows(report: TeamMapReport): WfRow[] {
  const pick = (label: WfRow['label'], wf: WalkForwardResult) =>
    wf.evaluatedSeries > 0
      ? [
          row(
            label,
            { hits: wf.top2Hits, n: wf.evaluatedSeries, ci: wf.top2Wilson, chance: wf.randomTop2Baseline ?? 0 },
            wf.mapMeta?.top2Rate ?? null,
            wf.mapMeta?.top2Hits ?? null,
            wf.blend ? { hits: wf.blend.top2Hits, ci: wf.blend.top2Wilson, teamWeight: wf.blend.teamWeight } : null
          ),
        ]
      : [];
  return [...pick('Op spot', report.validation.operatorWalkForward), ...pick('Utility', report.validation.utilityWalkForward)];
}

export function leagueRows(benchmark: LeagueBenchmark | null | undefined): WfRow[] {
  if (!benchmark) return [];
  const pick = (label: WfRow['label'], r: Repeatability) =>
    r.evaluatedNextSeries > 0
      ? [
          row(
            label,
            { hits: r.top2Wilson.k, n: r.evaluatedNextSeries, ci: r.top2Wilson, chance: r.avgRandomTop2Baseline },
            r.mapMetaTop2Baseline ?? null,
            r.mapMetaTop2Wilson?.k ?? null,
            r.blend ? { hits: r.blend.top2Wilson.k, ci: r.blend.top2Wilson, teamWeight: r.blend.medianTeamWeight } : null
          ),
        ]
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
  const blend = r.blend
    ? `, CounterCall blend ${r.blend.hits}/${r.n} (95% CI ${ciRange(r.blend.ci)}, median team weight ${pct(r.blend.teamWeight)})`
    : '';
  return `${r.label} top-2 ${r.hits}/${r.n} (95% CI ${ciRange(r.ci)}) vs ${pct(r.chance)} chance${meta}${blend}`;
}

export interface Calibration {
  scope: 'team' | 'league' | 'none';
  rows: WfRow[];
  /** `valid` only when the Op row's headline pick clears chance and does not trail league map meta. */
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
    tone: first.beatsChance && keepsUpWithMeta(first) ? 'valid' : 'neutral',
    headline,
    tooltip: `${who} ${rows.map(rowDetail).join('. ')}. ${METHOD} Open Methodology.`,
  };
}
