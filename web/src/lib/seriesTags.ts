/** Series tags shared by the replay list and the adaptation read: S1 is the oldest series of a map-side. */
import type { RoundReplay, SeriesSample } from '../types';
import { shortTeam } from '../format';

/** Oldest first. The sort is stable, so same-day series keep the engine's order. */
export function orderSeries(timeline: SeriesSample[]): SeriesSample[] {
  return [...timeline].sort((a, b) => a.date.localeCompare(b.date));
}

export function seriesTag(index: number): string {
  return `S${index + 1}`;
}

/**
 * One label per replay id, e.g. "S2 · R16 vs Stratos Nova GC · Op". The tag separates the same round
 * against the same opponent in different series; anything still identical is numbered by replay id.
 */
export function replayLabels(replays: RoundReplay[], timeline: SeriesSample[]): Map<number, string> {
  const tags = new Map(orderSeries(timeline).map((s, i) => [s.seriesId, seriesTag(i)]));
  const seen = new Map<string, number>();
  const labels = new Map<number, string>();
  for (const r of [...replays].sort((a, b) => a.id - b.id)) {
    const tag = tags.get(r.seriesId);
    const base = `${tag ? `${tag} · ` : ''}R${r.roundNum} vs ${shortTeam(r.opponent)}${r.hasOperator ? ' · Op' : ''}`;
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    labels.set(r.id, nth === 1 ? base : `${base} · #${nth}`);
  }
  return labels;
}
