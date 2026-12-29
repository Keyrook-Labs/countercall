// @ts-expect-error -- Node built-in; the web package carries no @types/node.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { composeDossier, SYNTHETIC_WATERMARK } from '../dossier';
import { ciText } from '../format';
import { buildPresetRoutes } from '../presets';
import type { LeagueBenchmark, TeamMapReport } from '../types';
import { callRecord, toggleCalled, type CalledCallout, type CalloutLog } from './calloutLog';
import { compareRoutes } from './routeCompare';
import { buildCadence } from './timeoutCadence';
import { clockView, initialClock, startClock } from './timeoutClock';
import { buildScoutingPack, escapeMd, packFilename, type PinnedComparison, type ScoutingPackInput } from './scoutingPack';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const BENCHMARK = BUNDLE.benchmark as LeagueBenchmark;
const report = (team: string, map: string, side: 'defender' | 'attacker') => BUNDLE.reports[reportKey(team, map, side)] ?? null;
const team = (id: string) => BUNDLE.teams.find((t) => t.teamId === id)!;

/** The demo's default view: Aurora Red GC on Lotus, preparing as Stratos Blue. */
const AUR: ScoutingPackInput = {
  team: team('SYN-AUR'),
  vsTeam: team('SYN-C9'),
  mapKey: 'lotus',
  defense: report('SYN-AUR', 'lotus', 'defender'),
  attack: report('SYN-AUR', 'lotus', 'attacker'),
  benchmark: BENCHMARK,
  isSynthetic: true,
};

/** Plan A through the #1 Op perch against the default preset on Lotus defense. */
function pinned(r: TeamMapReport, teamId = r.team.teamId, mapKey = r.map.key): PinnedComparison {
  const presets = buildPresetRoutes(r);
  // A map side with no Operator perch has no probe preset.
  const probe = presets.find((p) => p.tempo === 'probe') ?? presets[presets.length - 1];
  const standard = presets.find((p) => p.tempo === 'default') ?? presets[0];
  return { teamId, mapKey, side: r.side as 'defender' | 'attacker', result: compareRoutes(r, probe, standard) };
}

/** All three clock callouts of a report, ticked 8, 18 and 40 seconds into the timeout. */
function said(r: TeamMapReport, bucket = 'full_buy'): CalledCallout[] {
  const cadence = buildCadence(r, bucket, buildPresetRoutes(r), 18);
  const at = [8, 18, 40].map((s) => clockView(startClock(initialClock(), 0), s * 1000));
  return [cadence.op_alert, cadence.utility_counter, cadence.execute_call].map((line, i) => callRecord(line, 'Full buy', at[i]));
}
const logOf = (entries: [string, CalledCallout][]) =>
  entries.reduce<CalloutLog>((log, [scope, call]) => toggleCalled(log, scope, call), {});

const section = (md: string, title: string) => {
  const start = md.indexOf(`## ${title}`);
  expect(start, title).toBeGreaterThan(-1);
  const end = md.indexOf('\n## ', start + 3);
  return md.slice(start, end === -1 ? undefined : end);
};
/** Cells of a table row: split on pipes that are not backslash-escaped. */
const cells = (row: string) => row.split(/(?<!\\)\|/).length - 2;

describe('scouting pack structure', () => {
  const comparison = pinned(AUR.defense!);
  const { markdown, filename } = buildScoutingPack({ ...AUR, comparison });

  it('is named for the team and map', () => {
    expect(filename).toBe('countercall-aurora-red-gc-lotus.md');
    expect(markdown.split('\n')[0]).toBe('# CounterCall scouting pack · Aurora Red GC · Lotus');
    expect(markdown).toContain(`> **${SYNTHETIC_WATERMARK}**`);
    expect(markdown).toContain('Prep for Stratos Blue.');
  });

  it('carries every section in order', () => {
    expect([...markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual([
      'Opponent overview',
      'Walk-forward repeatability vs map meta',
      'Chronological adaptation delta',
      'Operator hazards',
      'Opening utility hazards',
      'Timeout counter-calls',
      'Execute Plan A vs Plan B (scored against their DEF habits)',
    ]);
    expect(markdown).not.toMatch(/undefined|NaN|\bnull\b|\[object/);
  });

  it('gives sample sizes and Wilson 95% CIs for both sides', () => {
    const overview = section(markdown, 'Opponent overview');
    for (const r of [AUR.defense!, AUR.attack!]) {
      expect(overview).toContain(`Sample n=${r.sample.roundsCount} rounds`);
      expect(overview).toContain(`Op rate ${ciText(r.operatorProfile.opRateCI)}`);
      expect(overview).toContain(`Round win ${ciText(r.sample.roundWinCI)}`);
    }
    expect(overview).toContain('League map meta on Lotus (all teams, both sides): Op rate');
  });

  it('scores chance, team history, map meta and the blend on the same held-out series', () => {
    const wf = section(markdown, 'Walk-forward repeatability vs map meta');
    expect(wf).toContain('| Scope | Habit | Chance | Team history | League map meta | CounterCall blend | 95% CI (blend) |');
    expect(wf).toContain('| DEF · this team | Op spot | 50% | 1/2 (50%) | 0/2 (0%) | 1/2 (50%) | 9–91% |');
    expect(wf).toContain('| DEF · this team | Utility | 58% | 2/2 (100%) | 2/2 (100%) | 2/2 (100%) | 34–100% |');
    expect(wf).toContain('| All teams | Op spot | 70% | 24/30 (80%) | 20/30 (67%) | 24/30 (80%) | 63–90% |');
    expect(wf).toContain('team history beats map meta on Op spots (80% vs 67%)');
    expect(wf).toContain('the blend of both scores 80% on Op spots');
  });

  it('compares early S1–S2 with recent S3–S4', () => {
    const delta = section(markdown, 'Chronological adaptation delta');
    expect(delta).toContain('| Habit | Early S1–S2 | Recent S3–S4 | Shift |');
    expect(delta).toContain('| Op buy | 35% (95% CI 18–57%, n=20 rds) | 30% (95% CI 15–52%, n=20 rds) | steady |');
    expect(delta).toContain('A Stairs comes from S3 alone.');
  });

  it('lists Operator and opening utility hazards with intervals, as cast origins', () => {
    const op = section(markdown, 'Operator hazards');
    expect(op).toContain('| A Door | 4/13 Op rds (CI 13–58%) | T+12–13s | 3/4 contact-timed · 1 cast-timed | 3 | 6/6 aims (CI 61–100%) |');
    expect(op).toContain('Kill, damage and death times are contact-timed.');
    const utility = section(markdown, 'Opening utility hazards');
    expect(utility).toContain('Landing points are not recorded.');
    expect(utility).toContain('| Cast | Cast origin | Rounds seen (95% CI) |');
    expect(utility).toContain('| Cypher Trapwire (setup) | C Site | 24/40 rds (CI 45–74%) |');
  });

  it('adds voice calls, counter-calls with evidence and the nine timeout states', () => {
    const calls = section(markdown, 'Timeout counter-calls');
    expect(calls).toMatch(/1\. \[vs DEF\] Their Op plays A Door.* — 4\/13 Op rds \(CI 13–58%\)/);
    const evidence = calls.split('\n').filter((l) => l.startsWith('   - '));
    expect(evidence).toHaveLength(6);
    for (const line of evidence) {
      expect(line).toContain('95% CI');
      expect(line).toContain('Walk-forward');
    }
    // The paired-cast card's engine evidence has no interval, so the pack adds it.
    expect(calls).toContain('(23% of Op rounds) · 2/3 contact-timed · 1 cast-timed · paired 3/13 Op rds (CI 8–50%)');
    expect(calls.match(/^\| Full buy \|/gm)).toHaveLength(2);
    expect(calls.match(/^\| All rounds \|/gm)).toHaveLength(2);
  });

  it('includes the pinned Execute comparison with its delta and hazard changes', () => {
    const exec = section(markdown, 'Execute Plan A vs Plan B');
    const { result } = comparison;
    expect(exec).toContain(`**${result.deltaLabel}** · ${escapeMd(result.headline)}`);
    expect(exec).toContain('| Measure | Plan A | Plan B |');
    expect(exec).toContain(`| Exposure index (lower is safer) | ${result.a.exposure} | ${result.b.exposure} |`);
    expect(exec).toContain('| A Door Op zone | −24 | 0 | avoided by B |');
    expect(exec).toContain('not a win probability');
  });

  it('leaves the comparison out unless it was pinned on this team and map', () => {
    for (const comparison of [null, pinned(AUR.defense!, 'SYN-KRN'), pinned(AUR.defense!, 'SYN-AUR', 'haven')]) {
      expect(buildScoutingPack({ ...AUR, comparison }).markdown).not.toContain('Plan A vs Plan B');
    }
  });

  it('says a side is missing instead of borrowing the other one', () => {
    const md = buildScoutingPack({ ...AUR, attack: null }).markdown;
    expect(section(md, 'Operator hazards')).toContain('**ATK · their attack**\nNo report for this side on this map.');
    expect(md).not.toContain('A Root');
  });

  it('agrees with the A4 dossier built from the same reports', () => {
    const [page] = composeDossier({ team: AUR.team, isSynthetic: true, maps: [{ mapKey: 'lotus', defense: AUR.defense, attack: AUR.attack }] }).pages;
    for (const c of page.callouts) expect(markdown).toContain(escapeMd(c.say));
    for (const s of page.defense.topSpots) expect(markdown).toContain(`| ${s.callout} | ${s.share} |`);
  });
});

describe('timeout calls in the pack', () => {
  const [def, atk] = [said(AUR.defense!), said(AUR.attack!)];
  const scope = (side: string, map = 'lotus', id = 'SYN-AUR') => reportKey(id, map, side);
  const elsewhere = { ...def[0], headline: 'Said on another map' };
  const calloutLog = logOf([
    [scope('defender'), def[1]],
    [scope('defender'), def[0]],
    [scope('attacker'), atk[2]],
    [scope('defender', 'haven'), elsewhere],
    [scope('defender', 'lotus', 'SYN-KRN'), elsewhere],
  ]);
  const { markdown } = buildScoutingPack({ ...AUR, calloutLog, comparison: pinned(AUR.defense!) });
  const calls = section(markdown, 'Called in the 60s timeout');

  it('sits between the counter-calls and the route comparison', () => {
    expect([...markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1]).slice(-3)).toEqual([
      'Timeout counter-calls',
      'Called in the 60s timeout',
      'Execute Plan A vs Plan B (scored against their DEF habits)',
    ]);
  });

  it('records what was said on each side, in the order called, with clock stamp and evidence', () => {
    const rows = (title: string) => {
      const from = calls.slice(calls.indexOf(title));
      return from.split('\n**')[0].split('\n').filter((l) => l.startsWith('| called'));
    };
    expect(rows('**DEF · their defense**')).toEqual([
      `| called at 0:42 left | UTILITY COUNTER | Full buy | ${escapeMd(def[1].headline)} | ${escapeMd(def[1].evidence)} |`,
      `| called at 0:52 left | OP ALERT | Full buy | ${escapeMd(def[0].headline)} | ${escapeMd(def[0].evidence)} |`,
    ]);
    expect(rows('**ATK · their attack**')).toEqual([
      `| called at 0:20 left | EXECUTE CALL | Full buy | ${escapeMd(atk[2].headline)} | ${escapeMd(atk[2].evidence)} |`,
    ]);
    expect(calls).toContain('| Clock | Cue | Round state | Call | Evidence |');
    expect(markdown).not.toContain('Said on another map');
  });

  it('carries a sample size and Wilson 95% CI with every recorded call', () => {
    for (const c of [...def, ...atk]) {
      expect(c.evidence).toMatch(/n=\d+|\d+\/\d+ /);
      expect(c.evidence).toContain('CI ');
    }
  });

  it('leaves the section out when nothing is ticked on this team and map', () => {
    for (const log of [undefined, {}, logOf([[scope('defender', 'haven'), def[0]]]), logOf([[scope('defender'), def[0]], [scope('defender'), def[0]]])]) {
      expect(buildScoutingPack({ ...AUR, calloutLog: log }).markdown).not.toContain('Called in the 60s timeout');
    }
  });

  it('lists only the sides that have a call', () => {
    const md = buildScoutingPack({ ...AUR, calloutLog: logOf([[scope('attacker'), atk[0]]]) }).markdown;
    const only = section(md, 'Called in the 60s timeout');
    expect(only).toContain('**ATK · their attack**');
    expect(only).not.toContain('**DEF · their defense**');
  });
});

describe('Markdown, mention and table escaping', () => {
  it('makes a hostile value inert', () => {
    expect(escapeMd('a|b')).toBe('a\\|b');
    expect(escapeMd('@everyone @here')).toBe('@\u200Beveryone @\u200Bhere');
    expect(escapeMd('<@123> <#9>')).toBe('\\<@\u200B123\\> \\<#\u200B9\\>');
    expect(escapeMd('**x** _y_ `z` ~~w~~')).toBe('\\*\\*x\\*\\* \\_y\\_ \\`z\\` \\~\\~w\\~\\~');
    expect(escapeMd('[link](http://evil.example) www.evil.example')).toBe(
      '\\[link\\](http:\u200B//evil.example) www\u200B.evil.example'
    );
    expect(escapeMd('line one\r\n# heading\tend')).toBe('line one # heading end');
    expect(escapeMd('a\u202Eb\u0007c&#64;d\\e')).toBe('abc&\u200B#\u200B64;d\\\\e');
    expect(escapeMd(null)).toBe('');
  });

  const HOSTILE = 'x | y @everyone\n@here <@123> [a](http://evil.example) <img src=x> `c` #1';
  const source = report('SYN-AUR', 'lotus', 'defender')!;
  const poisoned: TeamMapReport = {
    ...source,
    operatorProfile: {
      ...source.operatorProfile,
      holders: source.operatorProfile.holders.map((h) => ({ ...h, player: HOSTILE, agent: HOSTILE })),
    },
    operatorSpots: source.operatorSpots.map((o) => ({ ...o, callout: HOSTILE })),
    utilitySpots: source.utilitySpots.map((u) => ({ ...u, callout: HOSTILE, abilityLabel: HOSTILE })),
    pairedUtilitySyncs: source.pairedUtilitySyncs.map((p) => ({ ...p, callout: HOSTILE, linkedOpCallout: HOSTILE })),
    counterCards: source.counterCards.map((c) => ({ ...c, headline: HOSTILE, action: HOSTILE, evidence: HOSTILE })),
  };
  const hostileCall: CalledCallout = { phase: 'op_alert', headline: HOSTILE, evidence: HOSTILE, situation: HOSTILE, remainingMs: 42_000 };
  const { markdown, filename } = buildScoutingPack({
    ...AUR,
    team: { teamId: 'SYN-AUR', name: HOSTILE },
    vsTeam: { teamId: 'SYN-C9', name: HOSTILE },
    defense: poisoned,
    comparison: pinned(poisoned),
    calloutLog: logOf([[reportKey('SYN-AUR', 'lotus', 'defender'), hostileCall]]),
  });

  it('neutralizes a checked-off call in all three of its data cells', () => {
    const line = markdown.split('\n').find((l) => l.startsWith('| called at 0:42 left |'))!;
    expect(line).toBe(`| called at 0:42 left | OP ALERT | ${escapeMd(HOSTILE)} | ${escapeMd(HOSTILE)} | ${escapeMd(HOSTILE)} |`);
    expect(cells(line)).toBe(5);
  });

  it('leaves no live mention, link, HTML or extra line anywhere in the pack', () => {
    // Any @ without its zero-width break, a mention or channel tag, raw HTML, a link, a URL or code.
    for (const live of [/@(?!\u200B)/, /<[@#][!&]?\d/, /(?<!\\)</, /(?<!\\)\]\(/, /https?:\/\//, /(?<!\\)`/]) {
      expect(markdown, String(live)).not.toMatch(live);
    }
    expect(markdown).toContain('@\u200Beveryone');
    // Every unescaped pipe belongs to a table row, and newlines in values never split a line.
    for (const line of markdown.split('\n').filter((l) => /(?<!\\)\|/.test(l))) expect(line).toMatch(/^\|.*\|$/);
    expect(filename).toBe('countercall-x-y-everyone-here-123-a-http-evil-exampl-lotus.md');
  });

  it('keeps every table rectangular', () => {
    let tables = 0;
    let width = 0;
    for (const line of markdown.split('\n')) {
      if (!line.startsWith('|')) {
        width = 0;
        continue;
      }
      if (line.startsWith('|---')) continue;
      if (!width) {
        width = cells(line);
        tables += 1;
      }
      expect(cells(line), line).toBe(width);
    }
    expect(tables).toBeGreaterThanOrEqual(10);
  });

  it('keeps the filename a single safe path segment', () => {
    expect(packFilename('../../etc/passwd', 'Ha|ven')).toBe('countercall-etc-passwd-ha-ven.md');
    expect(packFilename('Équipe Zéro', 'Split')).toBe('countercall-equipe-zero-split.md');
    expect(packFilename('팀', '')).toBe('countercall-team-map.md');
    expect(packFilename(`${'a'.repeat(39)} b`, 'Split')).toBe(`countercall-${'a'.repeat(39)}-split.md`);
  });
});

describe('GRID license boundary', () => {
  // The export guard's own list (engine/export_demo.py), so no real token is copied into web/.
  const guard = readFileSync(new URL('../../../engine/export_demo.py', import.meta.url), 'utf8') as string;
  const list = guard.match(/FORBIDDEN_REAL_TOKENS = \[([\s\S]*?)\n\]/)![1];
  const FORBIDDEN = [...list.matchAll(/^\s*(['"])(.+)\1,$/gm)].map((m) => m[2]);

  it('exports every demo team and map with no real GRID token', () => {
    expect(FORBIDDEN.length).toBeGreaterThanOrEqual(7);
    let packs = 0;
    for (const t of BUNDLE.teams) {
      for (const { map } of BUNDLE.teamMaps[t.teamId]) {
        const defense = report(t.teamId, map, 'defender');
        const attack = report(t.teamId, map, 'attacker');
        const { markdown, filename } = buildScoutingPack({
          team: t,
          mapKey: map,
          defense,
          attack,
          benchmark: BENCHMARK,
          isSynthetic: true,
          comparison: defense ? pinned(defense) : null,
          calloutLog: logOf(
            [defense, attack].flatMap((r) =>
              r ? said(r).map((c): [string, CalledCallout] => [reportKey(t.teamId, map, r.side), c]) : []
            )
          ),
        });
        for (const token of FORBIDDEN) expect(`${filename}\n${markdown}`, `${t.teamId} ${map}`).not.toContain(token);
        expect(markdown).toContain(SYNTHETIC_WATERMARK);
        expect(markdown).not.toMatch(/undefined|NaN|\bnull\b/);
        packs += 1;
      }
    }
    expect(packs).toBeGreaterThanOrEqual(27);
  });
});
