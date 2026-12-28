import { describe, expect, it } from 'vitest';
import { reportKey, type SyntheticBundle } from './api';
import syntheticBundle from './data/synthetic-bundle.json';
import { DOSSIER_SETUPS, buildDossierLink, composeDossier, parseDossierHash, voiceCallouts } from './dossier';
import { parseViewSearch } from './lib/urlState';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const report = (team: string, map: string, side: 'defender' | 'attacker') => BUNDLE.reports[reportKey(team, map, side)] ?? null;

/** Every team's three busiest demo maps, as the dossier button would open them. */
const DOSSIERS = BUNDLE.teams.map((team) =>
  composeDossier({
    team,
    vsTeam: BUNDLE.teams.find((t) => t.teamId !== team.teamId),
    isSynthetic: true,
    benchmark: BUNDLE.benchmark,
    maps: BUNDLE.teamMaps[team.teamId].slice(0, 3).map((m) => ({
      mapKey: m.map,
      defense: report(team.teamId, m.map, 'defender'),
      attack: report(team.teamId, m.map, 'attacker'),
    })),
  })
);
const PAGES = DOSSIERS.flatMap((d) => d.pages);

describe('dossier voice callouts', () => {
  it('gives at most three calls, each with a sample, a CI and its walk-forward status', () => {
    expect(PAGES.some((p) => p.callouts.length === 3)).toBe(true);
    for (const p of PAGES) {
      expect(p.callouts.length).toBeLessThanOrEqual(3);
      for (const c of p.callouts) {
        expect(c.evidence).toMatch(/\d+\/\d+ [\w ]*rds \(CI \d+–\d+%\)/);
        expect(c.wf).toBe('WF: no prior series');
        expect(`${c.say} ${c.evidence}`).not.toMatch(/undefined|NaN|null/);
      }
    }
  });

  it('takes both sides when both have evidence, their defense listed first', () => {
    const calls = voiceCallouts(report('SYN-KRN', 'pearl', 'defender'), report('SYN-KRN', 'pearl', 'attacker'));
    expect(calls.map((c) => c.side)).toEqual(['DEF', 'DEF', 'ATK']);
    expect(calls[0]).toMatchObject({ kind: 'anchor' });
    expect(calls[0].say).toMatch(/^Their Op plays A Dugout, contact T\+/);
  });

  it('says "sniper", not "Op", when the perch pools Outlaw buys', () => {
    const base = report('SYN-KRN', 'ascent', 'defender');
    expect(base.operatorProfile.operatorRounds).toBeLessThan(3);
    const [anchor] = voiceCallouts(base, null);
    expect(anchor.say).toMatch(/^Their sniper plays /);
    expect(anchor.evidence).toContain('sniper rds');
  });

  it('never pads or borrows when evidence is missing', () => {
    expect(voiceCallouts(null, null)).toEqual([]);
    const base = report('SYN-KRN', 'pearl', 'defender');
    const bare = {
      ...base,
      operatorProfile: { ...base.operatorProfile, opRateCI: { ...base.operatorProfile.opRateCI, high: 0.5 } },
      operatorSpots: [{ ...base.operatorSpots[0], count: 1 }],
      pairedUtilitySyncs: [],
      utilitySpots: [],
    };
    expect(voiceCallouts(bare, null)).toEqual([]);
    expect(voiceCallouts(base, null).every((c) => c.side === 'DEF')).toBe(true);
  });
});

describe('dossier binder page', () => {
  it('letters the drawn setups in report order and explains an unscored walk-forward', () => {
    for (const p of PAGES) {
      for (const s of [p.defense, p.attack]) {
        const syncs = s.report!.pairedUtilitySyncs.slice(0, DOSSIER_SETUPS);
        expect(s.setups.map((x) => x.letter)).toEqual(['A', 'B', 'C'].slice(0, syncs.length));
        expect(s.setups.map((x) => x.from)).toEqual(syncs.map((x) => x.callout));
        expect(s.walkForward).toEqual([]);
        expect(s.walkForwardNote).toMatch(/^Not scored: needs 3\+ series/);
      }
    }
  });

  it('keeps the Discord brief inside one 2,000-character message', () => {
    for (const d of DOSSIERS) {
      expect(d.discordBrief.length).toBeLessThanOrEqual(2000);
      expect(d.discordBrief).toContain('[vs DEF]');
    }
  });

  it('builds a link that reopens the same dossier and points the workbench at it', () => {
    const params = { teamId: 'SYN-KRN', maps: ['pearl', 'bind'], vsTeamId: 'SYN-C9' };
    const link = new URL(buildDossierLink({ origin: 'https://example.test', pathname: '/countercall/' }, params));
    expect(link.pathname).toBe('/countercall/');
    expect(parseDossierHash(link.hash)).toEqual(params);
    expect(parseViewSearch(link.search)).toMatchObject({ team: 'SYN-KRN', map: 'pearl' });
  });
});
