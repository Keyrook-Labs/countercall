import { describe, expect, it } from 'vitest';
import {
  closestSegment,
  deriveMapPool,
  evaluateExecutePlanClient,
  fetchMapPool,
  fetchReport,
  reportKey,
  safetyFormula,
  staticMapPool,
  type SyntheticBundle,
} from './api';
import { timeoutCall } from './brief';
import { buildDossierHash, composeDossier, parseDossierHash, SYNTHETIC_WATERMARK } from './dossier';
import { wilson } from './format';
import { buildPresetRoutes } from './presets';
import { pickDefaultTeams } from './selection';
import syntheticBundle from './data/synthetic-bundle.json';
import goldenStress from '../../tests/golden_stress_test.json';
import goldenCounter from '../../tests/golden_counter_utility.json';
import type { CounterUtility } from './types';
import type { TeamItem, TeamMapReport, TimeoutBucket, WilsonCI } from './types';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORTS = Object.values(BUNDLE.reports);
const FABRICATED = ['~18s', 'primary main', 'early opening utility'];

describe('Synthetic demo bundle contract & GRID license boundary', () => {
  it('contains strictly synthetic teams and zero real GRID names', () => {
    const raw = JSON.stringify(syntheticBundle);
    expect(syntheticBundle.isSyntheticDemo).toBe(true);
    expect(syntheticBundle.teams.length).toBe(5);
    for (const realName of ['Cloud9 Kia', 'G2 Esports', 'Sentinels', 'FlyQuest Red', 'VCT Americas']) {
      expect(raw.includes(realName)).toBe(false);
    }
  });

  it('includes counter cards, timeout buckets, operator spots, and spatial honesty note', () => {
    expect(REPORTS.length).toBeGreaterThanOrEqual(20);
    for (const r of REPORTS) {
      expect(r.counterCards.length).toBeGreaterThanOrEqual(2);
      expect(r.validation.spatialHonestyNote).toContain('never fabricated');
      expect(r.timeoutBuckets).toBeDefined();
      expect(r.timeoutBuckets?.all.rounds).toBe(r.sample.roundsCount);
      for (const k of ['full_buy', 'half_force', 'eco', 'pistol', 'post_loss', 'post_win', 'late_clutch']) {
        expect(r.timeoutBuckets?.[k]).toBeDefined();
      }
    }
  });

  it('frontend sources carry no hardcoded real team names/IDs or fabricated fallbacks', () => {
    const sources = import.meta.glob(['./**/*.{ts,tsx,css}', '!./**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    expect(Object.keys(sources).length).toBeGreaterThan(5);
    for (const [file, src] of Object.entries(sources)) {
      expect(src.includes('G2 Esports'), file).toBe(false);
      expect(/teamId\s*===\s*'79'/.test(src), file).toBe(false);
      for (const s of FABRICATED) expect(src.includes(s), `${file}: ${s}`).toBe(false);
      if (file.endsWith('.css')) expect(/border-left\s*:\s*[2-9]px/.test(src), file).toBe(false);
    }
  });
});

describe('static fallback never substitutes another map or side', () => {
  it('returns the exact report or null', async () => {
    const r = await fetchReport('SYN-VPR', 'bind', 'attacker');
    expect(r?.team.teamId).toBe('SYN-VPR');
    expect(r?.map.key).toBe('bind');
    expect(r?.side).toBe('attacker');
    expect(await fetchReport('SYN-VPR', 'icebox', 'defender')).toBeNull();
    expect(await fetchReport('SYN-NOPE', 'bind', 'defender')).toBeNull();
  });
});

/* ---------------- Execute evaluator ---------------- */

function ci(k: number, n: number): WilsonCI {
  return wilson(k, n);
}

function fixtureReport(over: Partial<TeamMapReport> = {}, rounds = 20): TeamMapReport {
  const base = REPORTS[0];
  return {
    ...base,
    sample: { ...base.sample, roundsCount: rounds },
    operatorSpots: [],
    pairedUtilitySyncs: [],
    utilitySpots: [],
    ...over,
  };
}

const op = (callout: string, u: number, v: number, count: number, medianT = 20, p75T = 25) => ({
  callout,
  x: 0,
  y: 0,
  u,
  v,
  radiusCm: 100,
  count,
  share: 0.5,
  seriesCount: 2,
  medianT,
  p25T: medianT - 3,
  p75T,
});

const ROUTE: [number, number][] = [
  [0.1, 0.9],
  [0.1, 0.1],
  [0.9, 0.1],
];

describe('evaluateExecutePlanClient (integer parity with engine)', () => {
  it('returns INSUFFICIENT_DATA when the sample has fewer than 3 rounds', () => {
    const res = evaluateExecutePlanClient(fixtureReport({ operatorSpots: [op('A Long', 0.1, 0.5, 9)] }, 2), ROUTE, 18);
    expect(res).toEqual({
      safetyScore: null,
      exposureIndex: null,
      verdict: 'INSUFFICIENT_DATA',
      verdictLabel: 'Insufficient data for route scoring',
      executePaceSec: 18,
      waypointsCount: 3,
      hazardsCount: 0,
      totalHazardsFound: 0,
      hazards: [],
      preClearChecklist: [],
      penaltyFormula: 'Insufficient sample (n < 3)',
      honestyNote: res.honestyNote,
    });
    expect(res.honestyNote.length).toBeGreaterThan(10);
  });

  it('applies exact integer Operator penalties incl. the 7/10 floor outside the timing window', () => {
    const rep = fixtureReport({
      operatorSpots: [
        op('Crit In', 0.5, 0.15, 4, 65, 75),
        op('Crit Out', 0.85, 0.15, 4, 30, 35),
        op('High Out', 0.78, 0.22, 2, 30, 35),
      ],
    });
    const res = evaluateExecutePlanClient(rep, ROUTE, 90);
    const by = Object.fromEntries(res.hazards.map((h) => [h.callout, h]));
    expect(by['Crit In'].penalty).toBe(24);
    expect(by['Crit In'].severity).toBe('CRITICAL');
    expect(by['Crit Out'].penalty).toBe(16);
    expect(by['High Out'].penalty).toBe(10);
    expect(by['High Out'].severity).toBe('HIGH');
    expect(res.safetyScore).toBe(100 - 24 - 16 - 10);
    expect(res.exposureIndex).toBe(50);
    expect(res.penaltyFormula).toBe('100 − 50 = 50');
    expect(res.verdict).toBe('AMBER_CONTESTED');
    expect(res.verdictLabel).toBe('Contested lane — bring counter-utility');
  });

  it('scores an early aim-wedge crossing on a 60s slow route by crossing time, not finish time', () => {
    const rep = fixtureReport({
      operatorSpots: [
        {
          ...op('Early Wedge', 0.15, 0.5, 4, 6, 9),
          u: 0.4,
          v: 0.8,
          sightline: {
            du: -0.22,
            dv: 0,
            halfAngleDeg: 15,
            n: 4,
            total: 4,
            kills: 3,
            casts: 1,
            seriesCount: 2,
          },
        },
      ],
    });
    const res = evaluateExecutePlanClient(rep, [[0.2, 0.9], [0.2, 0.1]], 60);
    const wedge = res.hazards.find((h) => h.kind === 'OP_SIGHTLINE');
    expect(wedge).toBeDefined();
    // Crosses early (~T+5s) inside the 6–9s window -> full 10 penalty, never discounted to 7,
    // and never tells the coach to smoke at T+57s.
    expect(wedge!.penalty).toBe(10);
    expect(wedge!.counterAction).not.toContain('T+57s');
    expect(wedge!.counterAction).toMatch(/before T\+[2-6]s/);
  });

  it('tags each hazard with the 0-based closest segment', () => {
    const rep = fixtureReport({
      operatorSpots: [op('Top', 0.5, 0.15, 4), op('Left', 0.15, 0.5, 4)],
      pairedUtilitySyncs: [
        {
          agent: 'omen',
          ability: 'dark-cover',
          abilityLabel: 'Dark Cover',
          category: 'smoke',
          callout: 'Sync Left',
          count: 3,
          shareOfOpRounds: 0.5,
          medianT: 12,
          u: 0.12,
          v: 0.6,
          du: 0,
          dv: 0,
        },
      ],
    });
    const res = evaluateExecutePlanClient(rep, ROUTE, 18);
    const seg = Object.fromEntries(res.hazards.map((h) => [h.callout, h.segmentIndex]));
    expect(seg).toEqual({ Top: 1, Left: 0, 'Sync Left': 0 });
    expect(res.hazards.find((h) => h.callout === 'Sync Left')?.penalty).toBe(11);
    expect(closestSegment(0.8, 0.12, ROUTE)).toEqual({ dist: expect.closeTo(0.02, 6), index: 1 });
  });

  it('scores placeables, aim rays, sorts deterministically and caps at the top 8', () => {
    const util = (callout: string, u: number, v: number, du: number, dv: number, count: number, isPlaceable: boolean) => ({
      agent: 'killjoy',
      ability: `${callout}-ab`,
      abilityLabel: 'Tool',
      category: isPlaceable ? 'trap' : 'flash',
      isPlaceable,
      callout,
      x: 0,
      y: 0,
      u,
      v,
      du,
      dv,
      radiusCm: 100,
      aimCoherence: 0.9,
      count,
      seriesCount: 2,
      medianT: 15,
      p25T: 12,
      p75T: 18,
      roundWinRate: 0.5,
      opPairedCount: 0,
    });
    const rep = fixtureReport({
      utilitySpots: [util('Trap', 0.15, 0.3, 0, 0, 5, true), util('Ray', 0.4, 0.4, -0.25, 0, 4, false)],
    });
    const res = evaluateExecutePlanClient(rep, ROUTE, 18);
    expect(res.hazards.map((h) => [h.kind, h.penalty])).toEqual([
      ['PLACEABLE_SETUP', 12],
      ['UTILITY_RAY', 6],
    ]);
    expect(res.penaltyFormula).toBe('100 − 18 = 82');
    expect(res.verdict).toBe('GREEN_LOW_EXPOSURE');
    expect(res.verdictLabel).toBe('Low historical exposure');

    const many = fixtureReport({
      operatorSpots: Array.from({ length: 10 }, (_, i) => op(`Z${9 - i}`, 0.1, 0.2 + i * 0.06, 5)),
    });
    const capped = evaluateExecutePlanClient(many, ROUTE, 18);
    expect(capped.totalHazardsFound).toBe(10);
    expect(capped.hazards.length).toBe(8);
    expect(capped.hazardsCount).toBe(8);
    expect(capped.safetyScore).toBe(5);
    expect(capped.exposureIndex).toBe(95);
    expect(capped.verdict).toBe('RED_HIGH_EXPOSURE');
    expect(capped.penaltyFormula).toBe('max(5, 100 − 192) = 5 (floor 5)');
    const callouts = capped.hazards.map((h) => h.callout);
    expect(callouts).toEqual([...callouts].sort());
    expect(capped.preClearChecklist).toEqual(capped.hazards.slice(0, 4).map((h) => h.counterAction));
  });

  it('matches Python engine bit-for-bit on shared golden_stress_test.json fixture', () => {
    for (const c of [goldenStress, goldenStress.floorCase, goldenStress.sightlineCase]) {
      const res = evaluateExecutePlanClient(
        c.report as unknown as TeamMapReport,
        c.waypointsUv as [number, number][],
        c.executePaceSec
      );
      expect(res.safetyScore).toBe(c.expected.safetyScore);
      expect(res.exposureIndex).toBe(100 - c.expected.safetyScore);
      expect(res.verdict).toBe(c.expected.verdict);
      expect(res.penaltyFormula).toBe(c.expected.penaltyFormula);
      expect(res.hazards.map((h) => h.segmentIndex)).toEqual(c.expected.segmentIndices);
      // Every field, string for string, is the result tests/test_engine.py holds Python to.
      expect(res).toStrictEqual(c.result);
    }
  });

  it.each(goldenCounter.cases)('matches every Python counter-utility field for $name', (c) => {
    const report = goldenCounter.reports[c.report as keyof typeof goldenCounter.reports] as unknown as TeamMapReport;
    const route = goldenCounter.waypointsUv as [number, number][];
    const result = evaluateExecutePlanClient(report, route, c.executePaceSec, c.counters as CounterUtility[]);
    expect(result).toStrictEqual(c.result);
    if (result.mitigation) {
      const m = result.mitigation;
      expect(m.credit).toBe(m.counters.reduce((sum, read) => sum + read.wedgeCredit + read.zoneCredit, 0));
      expect(m.rawPenalty - m.credit).toBe(m.finalPenalty);
      expect(result.hazards.map((h) => h.title)).toEqual(
        evaluateExecutePlanClient(report, route, c.executePaceSec).hazards.map((h) => h.title)
      );
    }
  });

  it('prints true arithmetic on both sides of the floor', () => {
    expect([0, 42, 95, 96, 104].map(safetyFormula)).toEqual([
      '100 − 0 = 100',
      '100 − 42 = 58',
      '100 − 95 = 5',
      'max(5, 100 − 96) = 5 (floor 5)',
      'max(5, 100 − 104) = 5 (floor 5)',
    ]);
  });

  it('prints a hand-checkable formula for every preset on every demo map side, floored routes included', () => {
    let routes = 0;
    let floored = 0;
    for (const rep of REPORTS) {
      for (const p of buildPresetRoutes(rep)) {
        const r = evaluateExecutePlanClient(rep, p.waypoints, p.pace);
        if (r.safetyScore === null) continue;
        const total = r.hazards.reduce((s, h) => s + h.penalty, 0);
        const m = /^(max\(5, )?100 − (\d+)\)? = (\d+)( \(floor 5\))?$/.exec(r.penaltyFormula)!;
        expect(m, r.penaltyFormula).not.toBeNull();
        const [, max, x, result, note] = m;
        expect(Number(x)).toBe(total);
        // The printed result is the arithmetic on the left, and the floor is named exactly when it applies.
        expect(Number(result)).toBe(max ? Math.max(5, 100 - total) : 100 - total);
        expect(Number(result)).toBe(r.safetyScore);
        expect(!!max && !!note).toBe(100 - total < 5);
        routes++;
        floored += max ? 1 : 0;
      }
    }
    expect(routes).toBeGreaterThan(150);
    expect(floored).toBeGreaterThan(0);
  });

  it('bundle reports produce integer penalties and a formula that adds up', () => {
    const rep = REPORTS.find((r) => r.operatorSpots.length > 0 && r.side === 'defender')!;
    const o = rep.operatorSpots[0];
    const hot = evaluateExecutePlanClient(
      rep,
      [
        [o.u - 0.08, o.v - 0.08],
        [o.u, o.v],
        [o.u + 0.08, o.v + 0.08],
      ],
      Math.max(6, o.medianT)
    );
    expect(hot.hazards.some((h) => h.kind === 'OPERATOR_ZONE')).toBe(true);
    for (const h of hot.hazards) {
      expect(Number.isInteger(h.penalty)).toBe(true);
      expect([24, 16, 15, 10, 11, 7, 12, 8, 6, 4]).toContain(h.penalty);
      expect(h.segmentIndex).toBeGreaterThanOrEqual(0);
      expect(h.segmentIndex).toBeLessThanOrEqual(1);
    }
    const sum = hot.hazards.reduce((s, h) => s + h.penalty, 0);
    expect(hot.safetyScore).toBe(Math.max(5, 100 - sum));
    const clean = evaluateExecutePlanClient(rep, [[0.01, 0.01], [0.02, 0.02]], 18);
    expect(clean.penaltyFormula).toBe('100 − 0 = 100');
    expect(clean.safetyScore!).toBeGreaterThan(hot.safetyScore!);
  });
});

/* ---------------- Timeout call honesty ---------------- */

function bucket(key: string, k: number, n: number, extra: Partial<TimeoutBucket> = {}): TimeoutBucket {
  return {
    key,
    rounds: n,
    seriesCount: 3,
    confidence: 'HIGH',
    winCI: ci(Math.floor(n / 2), n),
    opProbCI: ci(k, n),
    outlawProbCI: ci(0, n),
    firstKillCI: ci(Math.floor(n / 2), n),
    medianFirstKillT: null,
    topOpCallouts: [],
    topOpeningTells: [],
    plantSites: {},
    ...extra,
  };
}

describe('timeoutCall', () => {
  const base = bucket('all', 20, 100);
  it('raises High Op alert only when the CI lower bound clears the baseline', () => {
    const hi = timeoutCall(bucket('full_buy', 18, 30), base, 'Full buy');
    expect(ci(18, 30).low).toBeGreaterThan(0.2);
    expect(hi.level).toBe('lift');
    expect(hi.headline).toMatch(/^High Op alert/);

    const wide = timeoutCall(bucket('eco', 3, 6), base, 'Eco');
    expect(wide.level).toBe('no_lift');
    expect(wide.headline).toMatch(/^No clear lift vs baseline/);
  });

  it('never invents timings, anchors, or tells when fields are null/empty', () => {
    for (const b of [bucket('full_buy', 18, 30), bucket('eco', 0, 10), bucket('pistol', 1, 2), bucket('all', 20, 100)]) {
      const call = timeoutCall(b, base, 'X');
      for (const s of FABRICATED) expect(call.text.includes(s)).toBe(false);
      expect(call.lines).toEqual([]);
    }
    const withData = timeoutCall(
      bucket('full_buy', 18, 30, { medianFirstKillT: 11.3, topOpCallouts: [{ callout: 'B Long', count: 9 }] }),
      base,
      'Full buy'
    );
    expect(withData.lines).toEqual(['Op anchor B Long (9 of 18 Op rounds)', 'First kill median 11.3s']);
  });
});

/* ---------------- Dossier ---------------- */

describe('composeDossier', () => {
  const teamId = 'SYN-VPR';
  const maps = BUNDLE.teamMaps[teamId].map((m) => m.map);
  const input = {
    team: { teamId, name: 'Apex Meridian (Demo)' },
    vsTeam: { teamId: 'SYN-C9', name: 'Stratos Blue (Demo)' },
    isSynthetic: true,
    maps: maps.map((mapKey) => ({
      mapKey,
      defense: BUNDLE.reports[reportKey(teamId, mapKey, 'defender')] ?? null,
      attack: BUNDLE.reports[reportKey(teamId, mapKey, 'attacker')] ?? null,
    })),
  };

  it('returns both sides per map, timeout rows for all 9 states, and the synthetic watermark', () => {
    const d = composeDossier(input);
    expect(d.isSynthetic).toBe(true);
    expect(d.watermark).toBe(SYNTHETIC_WATERMARK);
    expect(d.discordBrief).toContain(SYNTHETIC_WATERMARK);
    expect(d.pages.map((p) => p.mapKey)).toEqual(maps);
    for (const p of d.pages) {
      expect(p.defense.side).toBe('defender');
      expect(p.attack.side).toBe('attacker');
      expect(p.defense.available && p.attack.available).toBe(true);
      expect(p.defense.report?.side).toBe('defender');
      expect(p.attack.report?.side).toBe('attacker');
      expect(p.timeoutRows.length).toBe(9);
      expect(p.timeoutRows.find((r) => r.key === 'all')?.defense?.lift).toBe(false);
    }
    const json = JSON.stringify({ ...d, pages: d.pages.map((p) => ({ ...p, defense: { ...p.defense, report: null }, attack: { ...p.attack, report: null } })) });
    for (const s of FABRICATED) expect(json.includes(s)).toBe(false);
    for (const s of FABRICATED) expect(d.discordBrief.includes(s)).toBe(false);
  });

  it('marks a missing side unavailable instead of substituting another side', () => {
    const d = composeDossier({ ...input, isSynthetic: false, maps: [{ mapKey: 'bind', defense: input.maps[0].defense, attack: null }] });
    expect(d.watermark).toBeNull();
    expect(d.pages[0].attack.available).toBe(false);
    expect(d.pages[0].attack.report).toBeNull();
    expect(d.pages[0].timeoutRows.every((r) => r.attack === null)).toBe(true);
    expect(d.discordBrief).toContain('ATK: no report');
  });

  it('round-trips the dossier hash route', () => {
    const h = buildDossierHash({ teamId: 'SYN-VPR', maps: ['haven', 'bind'], vsTeamId: 'SYN-C9' });
    expect(h).toBe('#/dossier?team=SYN-VPR&maps=haven,bind&vs=SYN-C9');
    expect(parseDossierHash(h)).toEqual({ teamId: 'SYN-VPR', maps: ['haven', 'bind'], vsTeamId: 'SYN-C9' });
    expect(parseDossierHash('#/other')).toBeNull();
    expect(parseDossierHash('#/dossier?maps=bind')).toBeNull();
  });
});

/* ---------------- Map pool ---------------- */

function checkCI(c: WilsonCI | null) {
  if (!c) return;
  expect(c.low).toBeGreaterThanOrEqual(0);
  expect(c.high).toBeLessThanOrEqual(1);
  expect(c.low).toBeLessThanOrEqual(c.rate);
  expect(c.rate).toBeLessThanOrEqual(c.high);
}

describe('map pool', () => {
  it('derives per-side Op CIs from reports and a vs signal from the other team', () => {
    const pool = deriveMapPool('SYN-VPR', 'SYN-C9', BUNDLE.teamMaps, BUNDLE.reports);
    expect(pool.source).toBe('derived');
    expect(pool.maps.length).toBe(BUNDLE.teamMaps['SYN-VPR'].length);
    const vsMaps = new Set(BUNDLE.teamMaps['SYN-C9'].map((m) => m.map));
    for (const m of pool.maps) {
      const def = BUNDLE.reports[reportKey('SYN-VPR', m.map, 'defender')];
      expect(m.defense.reportAvailable).toBe(!!def);
      if (def) {
        expect(m.defense.opRateCI).toEqual(def.operatorProfile.opRateCI);
        expect(m.defense.rounds).toBe(def.operatorProfile.totalRounds);
      }
      checkCI(m.defense.opRateCI);
      checkCI(m.attack.opRateCI);
      expect(m.vs !== null).toBe(vsMaps.has(m.map));
    }
    for (let i = 1; i < pool.maps.length; i++) expect(pool.maps[i - 1].games).toBeGreaterThanOrEqual(pool.maps[i].games);
  });

  it('prefers bundle.mapPools when present and falls back to derivation otherwise', async () => {
    expect(staticMapPool('SYN-VPR').source).toBe(BUNDLE.mapPools ? 'bundle' : 'derived');
    const derived = deriveMapPool('SYN-VPR', null, BUNDLE.teamMaps, BUNDLE.reports);
    const withPools: SyntheticBundle = { ...BUNDLE, mapPools: { 'SYN-VPR': derived.maps } };
    const fromBundle = staticMapPool('SYN-VPR', 'SYN-C9', withPools);
    expect(fromBundle.source).toBe('bundle');
    expect(fromBundle.vsTeamId).toBe('SYN-C9');
    expect(fromBundle.maps.some((m) => m.vs !== null)).toBe(true);
    const fetched = await fetchMapPool('SYN-VPR', null);
    expect(fetched.maps.map((m) => m.map)).toEqual(staticMapPool('SYN-VPR').maps.map((m) => m.map));
  });

  it('missing reports yield null CIs, never borrowed ones', () => {
    const pool = deriveMapPool('SYN-VPR', null, BUNDLE.teamMaps, {});
    for (const m of pool.maps) {
      expect(m.defense.opRateCI).toBeNull();
      expect(m.attack.reportAvailable).toBe(false);
    }
  });
});

/* ---------------- Defaults & stats ---------------- */

describe('default team selection', () => {
  const t = (teamId: string, circuit: string, gamesPlayed: number, isCloud9 = false): TeamItem => ({
    teamId,
    name: teamId,
    circuit,
    seriesCount: 1,
    gamesPlayed,
    teamRounds: 0,
    opRounds: 0,
    outlawRounds: 0,
    opRate: 0,
    roundWinRate: 0,
    isCloud9,
  });

  it('uses isCloud9 for the squad and the busiest same-circuit non-C9 team as opponent', () => {
    const teams = [t('gc1', 'Game Changers', 30), t('c9', 'VCT', 10, true), t('v1', 'VCT', 8), t('v2', 'VCT', 12), t('c9w', 'Game Changers', 5, true)];
    expect(pickDefaultTeams(teams)).toEqual({ squadId: 'c9', scoutId: 'v2' });
    expect(pickDefaultTeams(teams, 'c9w')).toEqual({ squadId: 'c9w', scoutId: 'gc1' });
    expect(pickDefaultTeams(teams, 'gone')).toEqual({ squadId: 'c9', scoutId: 'v2' });
  });

  it('leaves the squad empty when no team is flagged Cloud9', () => {
    const d = pickDefaultTeams(BUNDLE.teams.map((x) => ({ ...x, isCloud9: false })));
    expect(d.squadId).toBeNull();
    expect(d.scoutId).not.toBeNull();
  });

  it('wilson() matches engine rounding', () => {
    expect(wilson(2, 16)).toEqual({ k: 2, n: 16, rate: 0.125, low: 0.035, high: 0.3602 });
    expect(wilson(0, 16).low).toBe(0);
    expect(wilson(0, 0)).toEqual({ k: 0, n: 0, rate: 0, low: 0, high: 0 });
  });
});
