// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateExecutePlanClient, fetchMapPool, reportKey, type SyntheticBundle } from './api';
import syntheticBundle from './data/synthetic-bundle.json';
import { adaptation } from './lib/adaptation';
import {
  DOSSIER_SETUPS,
  SYNTHETIC_WATERMARK,
  buildDossierBrief,
  buildDossierLink,
  composeDossier,
  dossierMaps,
  loadDossier,
  parseDossierHash,
  voiceCallouts,
} from './dossier';
import { planCounter } from './lib/counterWhiteboard';
import { buildTimeoutExecuteBrief, readPinnedExecute } from './lib/timeoutExecuteHandoff';
import { parseViewSearch } from './lib/urlState';
import { buildPresetRoutes } from './presets';
import { pickDefaultMap, pickDefaultTeams } from './selection';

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
        expect(c.wf).toMatch(/^WF(: no prior series| top-2 \d+\/\d+)$/);
        expect(`${c.say} ${c.evidence}`).not.toMatch(/undefined|NaN|null/);
      }
    }
  });

  it('takes both sides when both have evidence, their defense listed first', () => {
    const calls = voiceCallouts(report('SYN-KRN', 'pearl', 'defender'), report('SYN-KRN', 'pearl', 'attacker'));
    expect(calls.map((c) => c.side)).toEqual(['DEF', 'DEF', 'ATK']);
    expect(calls[0]).toMatchObject({ kind: 'anchor' });
    expect(calls[0].say).toMatch(/^Their Op plays A Dugout at T\+/);
  });

  it('says "sniper", not "Op", when the perch pools Outlaw buys', () => {
    const base = report('SYN-AUR', 'bind', 'attacker');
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
  it('letters the drawn setups in report order and scores or explains each walk-forward', () => {
    for (const p of PAGES) {
      for (const s of [p.defense, p.attack]) {
        const syncs = s.report!.pairedUtilitySyncs.slice(0, DOSSIER_SETUPS);
        expect(s.setups.map((x) => x.letter)).toEqual(['A', 'B', 'C'].slice(0, syncs.length));
        expect(s.setups.map((x) => x.from)).toEqual(syncs.map((x) => x.callout));
        if (s.report!.sample.seriesCount < 3) {
          expect(s.walkForward).toEqual([]);
          expect(s.walkForwardNote).toMatch(/^Not scored: needs 3\+ series/);
        } else if (s.walkForward.length) {
          expect(s.walkForwardNote).toBeNull();
          for (const w of s.walkForward) expect(w.n).toBeGreaterThan(0);
        } else {
          expect(s.walkForwardNote).toMatch(/^Not scored: /);
        }
      }
    }
  });

  it('carries the early-vs-recent read on each side, or says it needs 4+ series', () => {
    const statuses = new Set<string>();
    for (const p of PAGES) {
      for (const s of [p.defense, p.attack]) {
        const count = s.report!.sample.seriesCount;
        expect(s.adaptation).toEqual(
          adaptation(s.report!.seriesTimeline, s.report!.operatorSpots.map((o) => o.callout))
        );
        expect(s.adaptation!.status).toBe(count < 4 ? 'needs_series' : 'ready');
        statuses.add(s.adaptation!.status);
      }
    }
    expect(statuses).toEqual(new Set(['ready', 'needs_series']));
    const [page] = composeDossier({
      team: BUNDLE.teams[0],
      isSynthetic: true,
      maps: [{ mapKey: 'lotus', defense: null, attack: null }],
    }).pages;
    expect([page.defense.adaptation, page.attack.adaptation]).toEqual([null, null]);
  });

  it('keeps the Discord brief inside one 2,000-character message', () => {
    for (const d of DOSSIERS) {
      expect(d.discordBrief.length).toBeLessThanOrEqual(2000);
      expect(d.discordBrief).toContain('[vs DEF]');
    }
  });

  it('drops voice calls, then whole lines, when long names would break one Discord message', () => {
    const maps = ['lotus', 'ascent', 'haven'].map((mapKey) => ({
      mapKey,
      defense: BUNDLE.reports[reportKey('SYN-AUR', mapKey, 'defender')],
      attack: BUNDLE.reports[reportKey('SYN-AUR', mapKey, 'attacker')],
    }));
    // Long enough to force fewer calls (500), then cut lines (1200).
    for (const length of [500, 1200]) {
      const brief = composeDossier({ team: { teamId: 'SYN-AUR', name: 'N'.repeat(length) }, isSynthetic: true, maps }).discordBrief;
      expect(brief.length).toBeLessThanOrEqual(2000);
      expect(brief.startsWith('**CounterCall dossier')).toBe(true);
      expect(brief).toMatch(/Export Pack \(\.md\)/);
    }
  });

  it('builds a link that reopens the same dossier and points the workbench at it', () => {
    const params = { teamId: 'SYN-KRN', maps: ['pearl', 'bind'], vsTeamId: 'SYN-C9' };
    const link = new URL(buildDossierLink({ origin: 'https://example.test', pathname: '/countercall/' }, params));
    expect(link.pathname).toBe('/countercall/');
    expect(parseDossierHash(link.hash)).toEqual(params);
    expect(parseViewSearch(link.search)).toMatchObject({ team: 'SYN-KRN', map: 'pearl' });
  });

  it('treats a shared dossier link as untrusted: well-formed ids, each map once, three pages at most', () => {
    // Before: every listed map loaded (two report fetches each) and repeats printed duplicate pages.
    const many = Array.from({ length: 40 }, (_, i) => `map${i}`).join(',');
    expect(parseDossierHash(`#/dossier?team=SYN-AUR&maps=${many}`)!.maps).toEqual(['map0', 'map1', 'map2']);
    expect(parseDossierHash('#/dossier?team=SYN-AUR&maps=Lotus,lotus,,LOTUS,haven')).toEqual(
      { teamId: 'SYN-AUR', maps: ['lotus', 'haven'], vsTeamId: null });
    expect(parseDossierHash('#/dossier?team=SYN-AUR&maps=lotus,<img src=x>,../../api&vs=<script>')).toEqual(
      { teamId: 'SYN-AUR', maps: ['lotus'], vsTeamId: null });
    expect(parseDossierHash('#/dossier?team=%3Cscript%3E&maps=lotus')).toBeNull();
    expect(parseDossierHash(`#/dossier?team=${'A'.repeat(65)}`)).toBeNull();
    expect(parseDossierHash('#/dossier?team=SYN-AUR')).toEqual({ teamId: 'SYN-AUR', maps: [], vsTeamId: null });
  });
});

describe('pinned execute in the A4 Coach Binder', () => {
  const team = BUNDLE.teams.find((t) => t.teamId === 'SYN-AUR')!;
  const maps = ['lotus', 'haven', 'ascent'].map((mapKey) => ({
    mapKey, defense: report(team.teamId, mapKey, 'defender'), attack: report(team.teamId, mapKey, 'attacker'),
  }));
  const defense = maps[1].defense;
  const route = buildPresetRoutes(defense).find((p) => p.label === 'C Long')!;
  const smoke = planCounter(defense, route.waypoints, route.pace, 'smoke', 0)!;
  const result = evaluateExecutePlanClient(defense, route.waypoints, route.pace, [smoke]);
  const pin = buildTimeoutExecuteBrief({ report: defense, routeLabel: route.label, paceSec: route.pace, result });
  const input = { team, isSynthetic: true, maps, benchmark: BUNDLE.benchmark };
  let root: Root | undefined;

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    root = undefined;
    document.body.replaceChildren();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('serializes a pin only on its team and map, with or without a redundant scope', () => {
    const scope = reportKey(team.teamId, 'haven', 'defender');
    for (const pinnedExecute of [pin, { ...pin, scope }]) {
      const dossier = composeDossier({ ...input, pinnedExecute });
      expect(dossier.pages.map((p) => p.pinnedExecute?.routeLabel ?? null)).toEqual([null, 'C Long', null]);
      expect(dossier.discordBrief).toBe(buildDossierBrief(dossier));
      expect(dossier.discordBrief.split('\n').at(-1)).toMatch(/^Anti-Op Call: vs DEF · .*HAVEN.*C Long.*200 cr$/);
    }
    for (const pinnedExecute of [{ ...pin, teamId: 'SYN-KRN' }, { ...pin, mapKey: 'bind' }, { ...pin, scope: 'SYN-AUR|haven|attacker' }]) {
      const dossier = composeDossier({ ...input, pinnedExecute });
      expect(dossier.pages.every((p) => !p.pinnedExecute)).toBe(true);
      expect(dossier.discordBrief).not.toContain('Anti-Op Call:');
    }
  });

  it('keeps the pinned call in a crowded binder Discord brief', () => {
    const dossier = composeDossier({ ...input, team: { ...team, name: 'Synthetic '.repeat(400) }, pinnedExecute: pin });
    expect(dossier.discordBrief.length).toBeLessThan(2000);
    expect(dossier.discordBrief).toContain('Trimmed to fit');
    expect(dossier.discordBrief.split('\n').at(-1)).toContain('T+14.9s Smoke C Site');
  });

  it('pins from Execute Lab, renders the Timeout pill and restores a single print card after a reload', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const { App } = await import('./App');
    const host = document.body.appendChild(document.createElement('div'));
    const mount = async () => {
      root = createRoot(host);
      await act(async () => root?.render(createElement(App)));
    };
    const click = async (selector: string, label?: string) => {
      const button = [...host.querySelectorAll<HTMLElement>(selector)].find((node) => !label || node.textContent?.includes(label));
      expect(button, label ?? selector).toBeTruthy();
      await act(async () => button!.click());
    };
    window.history.replaceState(null, '', '/?team=SYN-AUR&map=haven&side=defender&view=execute');
    await mount();
    await click('.exec-card', 'C Long');
    await click('.exec-counter-suggest');
    expect(host.querySelector('.exec-whiteboard .execute-economy')?.textContent).toBe('200 cr · +11.0 safety/100cr');
    await click('#send-to-timeout');
    expect(host.querySelector('.timeout-exec-pin .execute-economy')?.textContent).toContain('200 cr');
    expect(readPinnedExecute(true)?.commsLine).toContain('T+14.9s Smoke C Site');
    expect(readPinnedExecute(false)).toBeNull();
    await click('.step-link', 'Dossier');
    await act(async () => window.dispatchEvent(new Event('hashchange')));

    function expectPrintCard() {
      const pages = [...host.querySelectorAll('.dz-page')];
      expect(pages).toHaveLength(3);
      const card = pages[0].querySelector('.dz-execute');
      expect(pages[0].querySelector('.dz-title')?.textContent).toContain('Haven');
      expect(card?.querySelector('h2')?.textContent).toBe('PINNED ANTI-OP EXECUTE');
      expect(card?.textContent).toContain('C Long · vs DEF');
      expect(card?.textContent).toContain('Safety 76 (+22 with utility) · 200 cr');
      expect(card?.querySelector('li')?.textContent).toContain('T+14.9s Smoke LoS Block C Site');
      expect(card?.querySelector('.dz-execute-comms')?.textContent).toContain('46 raw − 22 credit = 24 net');
      expect(host.querySelectorAll('.dz-execute')).toHaveLength(1);
    }
    expectPrintCard();
    await act(async () => root?.unmount());
    await mount();
    expectPrintCard();
  }, 20_000);
});

/** What the top bar's Dossier button opens for a team with its default map, no squad chosen. */
async function firstClickDossier(teamId: string) {
  const selected = pickDefaultMap(BUNDLE.teamMaps[teamId]);
  const pool = await fetchMapPool(teamId, null);
  const maps = dossierMaps(selected, pool.maps.map((m) => m.map));
  return loadDossier({ teamId, maps, vsTeamId: null }, BUNDLE.teams, true, undefined, BUNDLE.benchmark);
}

describe('first-click demo dossier', () => {
  it('opens on Aurora Red GC · Lotus with Operator wedges and walk-forward on both sides', async () => {
    const { squadId, scoutId } = pickDefaultTeams(BUNDLE.teams);
    expect([squadId, scoutId]).toEqual([null, 'SYN-AUR']);
    const dossier = await firstClickDossier(scoutId!);
    expect(dossier.watermark).toBe(SYNTHETIC_WATERMARK);
    expect(dossier.pages.map((p) => p.mapKey)).toEqual(['lotus', 'ascent', 'haven']);
    for (const page of dossier.pages) {
      for (const side of [page.defense, page.attack]) {
        expect(side.walkForward.map((w) => `${w.label} n=${w.n}`)).toEqual(['Op spot n=2', 'Utility n=2']);
        expect(side.walkForwardNote).toBeNull();
      }
    }
    const [lotus] = dossier.pages;
    for (const side of [lotus.defense, lotus.attack]) {
      expect(side.report!.operatorSpots.some((o) => o.sightline)).toBe(true);
      expect(side.topSpots[0].wedge).toMatch(/^\d+\/\d+ aims$/);
    }
  });

  it('keeps Helios Five · Pearl rich', async () => {
    const [pearl] = (await firstClickDossier('SYN-KRN')).pages;
    expect(pearl.mapKey).toBe('pearl');
    for (const side of [pearl.defense, pearl.attack]) {
      expect(side.topSpots.length).toBeGreaterThanOrEqual(2);
      expect(side.topSpots[0].wedge).not.toBeNull();
      expect(side.setups).toHaveLength(DOSSIER_SETUPS);
      expect(side.walkForward).toHaveLength(2);
    }
    expect(pearl.callouts).toHaveLength(3);
    for (const c of pearl.callouts) expect(c.wf).toMatch(/^WF top-2 \d\/2$/);
  });
});
