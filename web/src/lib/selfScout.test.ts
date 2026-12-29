import { describe, expect, it } from 'vitest';
import fixture from '../../../tests/golden_self_scout.json';
import { reportKey, type SyntheticBundle } from '../api';
import { coachBriefMarkdown } from '../brief';
import bundle from '../data/synthetic-bundle.json';
import { wilson } from '../format';
import type { TeamMapReport } from '../types';
import { buildScoutingPack } from './scoutingPack';
import { evidenceReplayPool, habitPredictability, isReadable, matchupDelta, ownWatchMarkdown, pickOwnTeam, selfScoutAudit } from './selfScout';

const BUNDLE = bundle as unknown as SyntheticBundle;
const { reports } = BUNDLE;

describe('Python and TypeScript Self-Scout parity', () => {
  it.each(fixture)('$name', ({ own, opponent, sameSide, empty, audit, matchup }) => {
    let ours = reports[own];
    if (empty) {
      ours = {
        ...ours,
        sample: { ...ours.sample, roundsCount: 0, seriesCount: 0 },
        operatorProfile: { ...ours.operatorProfile, operatorRounds: 0, totalRounds: 0 },
        validation: {} as TeamMapReport['validation'],
        habitLedger: undefined,
      };
    }
    expect(selfScoutAudit(ours)).toEqual(audit);
    expect(matchupDelta(ours, reports[opponent], sameSide ? reports[sameSide] : null)).toEqual(matchup);
  });

  it('keeps exact game, round, anchor and seek data for the featured clip', () => {
    const report = reports['SYN-GC|lotus|defender'];
    const habit = selfScoutAudit(report).habits.find((h) => h.id === 'op|C Bend')!;
    expect(habit.evidenceRounds).toHaveLength(3);
    expect(new Set(habit.evidenceRounds.map((round) => round.seriesTag)).size).toBe(3);
    const [round] = habit.evidenceRounds;
    expect(round).toMatchObject({ seriesTag: 'S4', roundNumber: 4, anchorSec: 10.4, seekSec: 8.4, anchorKind: 'contact' });
    const replay = evidenceReplayPool(report).find((r) => r.id === round.replayId)!;
    expect(replay).toMatchObject({ seriesId: round.seriesId, gameId: round.gameId, roundNum: 4, side: 'defender' });
    expect(replay.events).toContainEqual(expect.objectContaining({ t: 10.4, weapon: 'operator', teamId: 'SYN-GC' }));
  });

  it('keeps the evidence but discards a stale replay ID and clamps seeks before freeze end', () => {
    const report = structuredClone(reports['SYN-GC|lotus|defender']);
    const entry = report.habitLedger!.habits.find((h) => h.ability === 'rendezvous' && h.callout === 'C Bend')!;
    const [round] = entry.evidenceRounds!;
    round.anchorSec = 1.25;
    evidenceReplayPool(report).find((r) => r.id === round.replayId)!.gameId = 'synthetic-other-game';
    const habit = selfScoutAudit(report).habits.find((h) => h.id === 'cast|rendezvous|C Bend')!;
    expect(habit.evidenceRounds[0]).toEqual({ ...round, replayId: null, seekSec: 0 });
    expect(habit.evidenceRounds[1].replayId).not.toBeNull();
  });
});

describe('readability, squad selection and exports', () => {
  it('rounds exact Wilson rate ties the same way as Python', () => {
    expect(wilson(1, 32).rate).toBe(0.0312);
    expect(wilson(3, 32).rate).toBe(0.0938);
  });

  it('backs off to the league prior and requires multiple series to flag a habit', () => {
    const fallback = habitPredictability(3, 4, 10, 40, null);
    expect(fallback).toEqual({ teamWeight: 0, leagueRate: 0.25, score: 0.25 });
    const estimate = habitPredictability(3, 4, 10, 40, 4);
    expect(estimate.score).toBe(0.5);
    expect(isReadable(3, 4, 1, estimate.score)).toBe(false);
    expect(isReadable(3, 4, 2, fallback.score)).toBe(false);
    expect(isReadable(3, 4, 2, estimate.score)).toBe(true);
  });

  it('chooses explicit own, saved squad or the other team marked as ours in the right circuit', () => {
    expect(pickOwnTeam(BUNDLE.teams, { own: 'syn-c9', squadId: 'SYN-GC' })).toBe('SYN-C9');
    expect(pickOwnTeam(BUNDLE.teams, { own: 'unknown', squadId: 'SYN-GC' })).toBe('SYN-GC');
    expect(pickOwnTeam(BUNDLE.teams, { scoutedId: 'SYN-AUR' })).toBe('SYN-GC');
    expect(pickOwnTeam(BUNDLE.teams, { scoutedId: 'SYN-VPR' })).toBe('SYN-C9');
    expect(pickOwnTeam(BUNDLE.teams, { scoutedId: 'SYN-GC' })).toBe('SYN-C9');
    expect(pickOwnTeam([], {})).toBeNull();
  });

  it('exports a scoped watch with escaped names and evidence', () => {
    const them = reports['SYN-AUR|lotus|attacker'];
    const audit = selfScoutAudit(reports['SYN-GC|lotus|defender']);
    const hostile = { ...audit, team: { ...audit.team, name: '@everyone\n[team]' } };
    const { markdown } = buildScoutingPack({
      team: them.team, mapKey: 'lotus', attack: them, defense: reports['SYN-AUR|lotus|defender'],
      isSynthetic: true, ownWatches: [hostile, { ...audit, map: 'bind', watch: ['MISMATCHED_MAP'] }],
    });
    expect(markdown).toContain('## Our Own Predictability Watch');
    expect(markdown).toContain('C Bend Op perch');
    expect(markdown).toContain('Wilson 95%');
    expect(markdown).not.toMatch(/@everyone|MISMATCHED_MAP/);
    expect(ownWatchMarkdown([])).toEqual([]);
  });

  it('fits one Discord message and retains the watch across every demo comparison', () => {
    let comparisons = 0;
    for (const them of Object.values(reports)) {
      const own = pickOwnTeam(BUNDLE.teams, { scoutedId: them.team.teamId });
      if (!own) continue;
      const ours = reports[reportKey(own, them.map.key, them.side === 'defender' ? 'attacker' : 'defender')];
      if (!ours) continue;
      comparisons++;
      const ownAudit = selfScoutAudit(ours);
      for (const mode of ['scout', 'self-scout', 'timeout', 'execute'] as const) {
        const md = coachBriefMarkdown(them, { mode, ownAudit, delta: matchupDelta(ours, them), timeoutKey: 'full_buy' });
        expect(md.length).toBeLessThanOrEqual(2000);
        expect(md).toContain('### Our Own Predictability Watch');
        if (mode === 'self-scout') expect(md).toContain('### Head-to-Head Matchup Delta');
      }
    }
    expect(comparisons).toBeGreaterThan(25);
  });
});
