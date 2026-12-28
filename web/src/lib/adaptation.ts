/**
 * Opponent adaptation: the earlier half of a map-side's series against the recent half, split strictly
 * in date order. Pure counting over recorded rounds; no model and no generated text.
 */
import type { SeriesSample, WilsonCI } from '../types';
import { ciRange, newcombeDiff, pct, plural, wilson } from '../format';
import { orderSeries, seriesTag } from './seriesTags';

export const MIN_ADAPTATION_SERIES = 4;
export const NEEDS_SERIES = `needs ${MIN_ADAPTATION_SERIES}+ series`;
/** An Op buy rate that moves by 5 points or less reads as steady. */
export const STEADY_PP = 5;
/** A perch needs two sniper rounds in a half to be called that half's #1. */
export const MIN_PERCH_ROUNDS = 2;

export interface HalfRead {
  /** "S1–S2" */
  tags: string;
  seriesCount: number;
  rounds: number;
  opRounds: number;
  opRateCI: WilsonCI;
  /** Sniper rounds the perch counts are drawn from. */
  sniperRounds: number;
}

export interface PerchCall {
  /** "A Door", or "A Door / C Hall" when the two are level. */
  callout: string;
  count: number;
  /** Tags of this half's series where it was held. */
  seenIn: string[];
}

export interface PerchRead {
  status: 'held' | 'shifted' | 'unclear';
  /** Null when no perch has enough rounds, or three or more are level. */
  early: PerchCall | null;
  recent: PerchCall | null;
}

export type Adaptation =
  | { status: 'needs_series'; seriesCount: number }
  | {
      status: 'ready';
      seriesCount: number;
      early: HalfRead;
      recent: HalfRead;
      /** Recent minus early Op buy rate, in whole percentage points. */
      deltaPp: number;
      trend: 'up' | 'down' | 'steady';
      /** Newcombe 95% interval for recent minus early. */
      diffCI: { diff: number; low: number; high: number };
      /** The difference interval excludes zero. */
      separated: boolean;
      perch: PerchRead;
    };

const sum = (series: SeriesSample[], of: (s: SeriesSample) => number) => series.reduce((n, s) => n + of(s), 0);

function halfRead(series: SeriesSample[], firstIndex: number): HalfRead {
  const rounds = sum(series, (s) => s.rounds);
  const opRounds = sum(series, (s) => s.opRounds);
  const last = firstIndex + series.length - 1;
  return {
    tags: series.length > 1 ? `${seriesTag(firstIndex)}–${seriesTag(last)}` : seriesTag(firstIndex),
    seriesCount: series.length,
    rounds,
    opRounds,
    opRateCI: wilson(opRounds, rounds),
    sniperRounds: sum(series, (s) => s.sniperRounds),
  };
}

function perchCounts(series: SeriesSample[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of series) for (const p of s.perches) counts.set(p.callout, (counts.get(p.callout) ?? 0) + p.count);
  return counts;
}

/** The one or two perches with the most sniper rounds, in `order`; none below the minimum or on a wider tie. */
function leaders(counts: Map<string, number>, order: string[]): string[] {
  const best = Math.max(0, ...counts.values());
  if (best < MIN_PERCH_ROUNDS) return [];
  const top = order.filter((c) => counts.get(c) === best);
  return top.length <= 2 ? top : [];
}

function perchCall(series: SeriesSample[], firstIndex: number, names: string[], counts: Map<string, number>): PerchCall | null {
  if (!names.length) return null;
  return {
    callout: names.join(' / '),
    count: counts.get(names[0])!,
    seenIn: series.flatMap((s, i) => (s.perches.some((p) => names.includes(p.callout)) ? [seriesTag(firstIndex + i)] : [])),
  };
}

/**
 * `order` ranks perches over the whole sample and settles which name leads a tie. A perch that tops
 * both halves is held, even if it shared first place in one of them.
 */
function readPerch(early: SeriesSample[], recent: SeriesSample[], order: string[]): PerchRead {
  const a = perchCounts(early);
  const b = perchCounts(recent);
  const topA = leaders(a, order);
  const topB = leaders(b, order);
  const held = topA.find((c) => topB.includes(c));
  const from = perchCall(early, 0, held ? [held] : topA, a);
  const to = perchCall(recent, early.length, held ? [held] : topB, b);
  return { status: held ? 'held' : from && to ? 'shifted' : 'unclear', early: from, recent: to };
}

/**
 * Splits the series into an early and a recent half; with an odd count the middle series is recent.
 * `perchOrder` is the report's perch ranking (`operatorSpots`), used only to order tied perches.
 */
export function adaptation(timeline: SeriesSample[], perchOrder: string[] = []): Adaptation {
  const series = orderSeries(timeline);
  if (series.length < MIN_ADAPTATION_SERIES) return { status: 'needs_series', seriesCount: series.length };
  const mid = Math.floor(series.length / 2);
  const earlier = series.slice(0, mid);
  const later = series.slice(mid);
  const early = halfRead(earlier, 0);
  const recent = halfRead(later, mid);

  // One division over integers, so an exact 5-point move is never read as 5.000000001.
  const points = ((recent.opRounds * early.rounds - early.opRounds * recent.rounds) * 100) / (early.rounds * recent.rounds);
  const deltaPp = Math.sign(points) * Math.round(Math.abs(points)) || 0;
  const diffCI = newcombeDiff(recent.opRounds, recent.rounds, early.opRounds, early.rounds);
  const order = [...new Set([...perchOrder, ...series.flatMap((s) => s.perches.map((p) => p.callout))])];

  return {
    status: 'ready',
    seriesCount: series.length,
    early,
    recent,
    deltaPp,
    trend: Math.abs(deltaPp) <= STEADY_PP ? 'steady' : deltaPp > 0 ? 'up' : 'down',
    diffCI,
    separated: diffCI.low > 0 || diffCI.high < 0,
    perch: readPerch(earlier, later, order),
  };
}

export type ReadyAdaptation = Extract<Adaptation, { status: 'ready' }>;

const signed = (pp: number) => (pp > 0 ? `+${pp}` : pp < 0 ? `−${-pp}` : '0');

/** "steady", "+10 pp" or "−10 pp". */
export function trendLabel(a: ReadyAdaptation): string {
  return a.trend === 'steady' ? 'steady' : `${signed(a.deltaPp)} pp`;
}

/** A new #1 perch seen in only one series of a longer recent half may be a one-off look. */
export function oneSeriesNote(a: ReadyAdaptation): string | null {
  const { status, recent } = a.perch;
  if (status !== 'shifted' || !recent || a.recent.seriesCount < 2 || recent.seenIn.length !== 1) return null;
  return `${recent.callout} comes from ${recent.seenIn[0]} alone`;
}

/** "A Door 3/7" for one half, or why that half has no #1 perch. */
export function perchShare(call: PerchCall | null, half: HalfRead): string {
  return call ? `${call.callout} ${call.count}/${half.sniperRounds}` : `no #1 (${plural(half.sniperRounds, 'sniper rd')})`;
}

/** Full sentence for tooltips: both halves with n and Wilson CI, the difference interval and the perch. */
export function adaptationSummary(a: ReadyAdaptation): string {
  const half = (h: HalfRead) => `${pct(h.opRateCI.rate)} (95% CI ${ciRange(h.opRateCI)}, n=${h.rounds} rds)`;
  const points = (x: number) => signed(Math.round(x * 100));
  return (
    `Early ${a.early.tags} vs recent ${a.recent.tags}, split by series date. ` +
    `Op buy ${half(a.early)} → ${half(a.recent)}: ${signed(a.deltaPp)} pp, ` +
    `difference 95% CI ${points(a.diffCI.low)} to ${points(a.diffCI.high)} pp, ` +
    `${a.separated ? 'beyond' : 'within'} sampling noise. ` +
    `#1 sniper perch ${a.perch.status}: ${perchShare(a.perch.early, a.early)} → ${perchShare(a.perch.recent, a.recent)}.` +
    (oneSeriesNote(a) ? ` ${oneSeriesNote(a)}.` : '')
  );
}
