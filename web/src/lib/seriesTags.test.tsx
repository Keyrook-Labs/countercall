import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SyntheticBundle } from '../api';
import { RoundClock } from '../components/RoundClock';
import syntheticBundle from '../data/synthetic-bundle.json';
import { shortTeam } from '../format';
import type { RoundReplay, SeriesSample, TeamMapReport } from '../types';
import { orderSeries, replayLabels } from './seriesTags';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;

const series = (seriesId: string, date: string): SeriesSample => ({
  seriesId,
  date,
  rounds: 10,
  opRounds: 2,
  sniperRounds: 2,
  perches: [],
});

const replay = (id: number, seriesId: string, roundNum = 16, hasOperator = true): RoundReplay => ({
  id,
  seriesId,
  roundNum,
  opponent: 'Stratos Nova GC (Demo)',
  side: 'defender',
  hasOperator,
  summary: '',
  events: [],
});

/** The replay dropdown as the app draws it, without its "Replay a round" placeholder. */
function selectorOptions(report: TeamMapReport): string[] {
  const noop = () => undefined;
  const html = renderToStaticMarkup(
    <RoundClock
      operatorSpots={report.operatorSpots}
      pairedSyncs={report.pairedUtilitySyncs}
      executeMode={false}
      executePace={18}
      replays={report.replays}
      seriesTimeline={report.seriesTimeline}
      selectedReplayId={null}
      onSelectReplay={noop}
      replayTime={null}
      onReplayTime={noop}
      replayMaxT={45}
      playing={false}
      onPlayingChange={noop}
      speed={1}
      onSpeed={noop}
    />
  );
  return [...html.matchAll(/<option value="\d+">(.*?)<\/option>/g)].map((m) => m[1]);
}

describe('series-tagged replay labels', () => {
  const timeline = [series('900007', '2026-03-27'), series('900010', '2026-04-23'), series('900011', '2026-05-02')];

  it('tells the same round against the same opponent apart by series', () => {
    const labels = replayLabels([replay(3, '900011'), replay(1, '900007')], timeline);
    expect(labels.get(1)).toBe('S1 · R16 vs Stratos Nova GC · Op');
    expect(labels.get(3)).toBe('S3 · R16 vs Stratos Nova GC · Op');
    expect(replayLabels([replay(2, '900010', 7, false)], timeline).get(2)).toBe('S2 · R7 vs Stratos Nova GC');
  });

  it('numbers series by date, not by the order they arrive in, and keeps same-day order', () => {
    const shuffled = [timeline[2], timeline[0], timeline[1]];
    expect(orderSeries(shuffled).map((s) => s.seriesId)).toEqual(['900007', '900010', '900011']);
    expect(replayLabels([replay(3, '900011')], shuffled).get(3)).toMatch(/^S3 · /);
    const sameDay = [series('b', '2026-04-01'), series('a', '2026-04-01')];
    expect(orderSeries(sameDay).map((s) => s.seriesId)).toEqual(['b', 'a']);
  });

  it('still separates labels nothing else can, the same way whatever the input order', () => {
    const twins = [replay(8, '900007'), replay(5, '900007'), replay(9, 'unknown'), replay(10, 'unknown')];
    const labels = replayLabels(twins, timeline);
    expect([5, 8, 9, 10].map((id) => labels.get(id))).toEqual([
      'S1 · R16 vs Stratos Nova GC · Op',
      'S1 · R16 vs Stratos Nova GC · Op · #2',
      'R16 vs Stratos Nova GC · Op',
      'R16 vs Stratos Nova GC · Op · #2',
    ]);
    expect(replayLabels([...twins].reverse(), timeline)).toEqual(labels);
  });
});

describe('replay selector on the 0-login demo', () => {
  const reports = Object.entries(BUNDLE.reports);

  it('lists 100% unique labels on every team, map and side', () => {
    expect(reports).toHaveLength(54);
    let listed = 0;
    for (const [key, report] of reports) {
      const options = selectorOptions(report);
      expect(options, key).toHaveLength(report.replays.length);
      expect(new Set(options).size, key).toBe(options.length);
      // Every label carries its series tag, and none needed the "#2" fallback.
      for (const label of options) expect(label, key).toMatch(/^S[1-9] · R\d+ vs [^#]+?( · Op)?$/);
      listed += options.length;
    }
    expect(listed).toBeGreaterThan(150);
  });

  it('covers the collision the tag exists for', () => {
    const untagged = (r: RoundReplay) => `R${r.roundNum} vs ${shortTeam(r.opponent)}${r.hasOperator ? ' · Op' : ''}`;
    const colliding = reports.filter(([, report]) => new Set(report.replays.map(untagged)).size < report.replays.length);
    expect(colliding.length).toBeGreaterThan(0);
    expect(selectorOptions(BUNDLE.reports['SYN-AUR|lotus|defender'])).toEqual([
      'S4 · R19 vs Stratos Nova GC · Op',
      'S3 · R19 vs Stratos Nova GC · Op',
      'S2 · R16 vs Stratos Nova GC · Op',
      'S1 · R16 vs Stratos Nova GC · Op',
    ]);
  });
});
