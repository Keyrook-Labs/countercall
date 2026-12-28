import { fetchReport, fetchTeamMaps } from './api';
import { TIMEOUT_SITUATIONS, timeoutCall, type TimeoutCall } from './brief';
import { ciRange, ciText, liftsAbove, pct, plural, shortTeam, sideShort, titleCase } from './format';
import type { SniperHolder, TeamItem, TeamMapReport, WilsonCI } from './types';

export const SYNTHETIC_WATERMARK = 'SYNTHETIC DEMO · NOT REAL MATCH DATA';

export interface DossierParams {
  teamId: string;
  maps: string[];
  vsTeamId: string | null;
}

export function parseDossierHash(hash: string): DossierParams | null {
  const m = /^#\/dossier(?:\?(.*))?$/.exec(hash.trim());
  if (!m) return null;
  const q = new URLSearchParams(m[1] ?? '');
  const teamId = q.get('team') ?? '';
  if (!teamId) return null;
  const maps = (q.get('maps') ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return { teamId, maps, vsTeamId: q.get('vs') || null };
}

export function buildDossierHash(p: DossierParams): string {
  const q = new URLSearchParams({ team: p.teamId });
  if (p.maps.length) q.set('maps', p.maps.join(','));
  if (p.vsTeamId) q.set('vs', p.vsTeamId);
  return `#/dossier?${q.toString().replace(/%2C/gi, ',')}`;
}

export interface DossierSpot {
  rank: number;
  callout: string;
  count: number;
  seriesCount: number;
  window: string;
}

export interface DossierSide {
  side: 'defender' | 'attacker';
  available: boolean;
  report: TeamMapReport | null;
  sampleLine: string;
  opRateCI: WilsonCI | null;
  topSpots: DossierSpot[];
  topCards: { headline: string; action: string; evidence: string; confidence: string }[];
}

export interface DossierTimeoutCell {
  rounds: number;
  opProbCI: WilsonCI;
  lift: boolean;
  call: TimeoutCall;
}

export interface DossierTimeoutRow {
  key: string;
  label: string;
  defense: DossierTimeoutCell | null;
  attack: DossierTimeoutCell | null;
}

export interface DossierHolder extends SniperHolder {
  side: 'defender' | 'attacker';
}

export interface DossierPage {
  mapKey: string;
  mapName: string;
  defense: DossierSide;
  attack: DossierSide;
  timeoutRows: DossierTimeoutRow[];
  holders: DossierHolder[];
}

export interface Dossier {
  teamId: string;
  teamName: string;
  vsTeamName: string | null;
  isSynthetic: boolean;
  watermark: string | null;
  pages: DossierPage[];
  discordBrief: string;
}

export interface DossierMapInput {
  mapKey: string;
  defense: TeamMapReport | null;
  attack: TeamMapReport | null;
}

export interface DossierInput {
  team: { teamId: string; name: string };
  vsTeam?: { teamId: string; name: string } | null;
  isSynthetic: boolean;
  maps: DossierMapInput[];
}

function composeSide(side: 'defender' | 'attacker', report: TeamMapReport | null): DossierSide {
  if (!report) {
    return {
      side,
      available: false,
      report: null,
      sampleLine: `No ${sideShort(side)} report for this map`,
      opRateCI: null,
      topSpots: [],
      topCards: [],
    };
  }
  const s = report.sample;
  return {
    side,
    available: true,
    report,
    sampleLine: `n=${s.roundsCount} rounds · ${plural(s.gamesCount, 'map')} · ${plural(s.seriesCount, 'series', 'series')}`,
    opRateCI: report.operatorProfile.opRateCI,
    topSpots: report.operatorSpots.slice(0, 3).map((o, i) => ({
      rank: i + 1,
      callout: o.callout,
      count: o.count,
      seriesCount: o.seriesCount,
      window: `${Math.round(o.p25T)}–${Math.round(o.p75T)}s`,
    })),
    topCards: report.counterCards.slice(0, 3).map((c) => ({
      headline: c.headline,
      action: c.action,
      evidence: c.evidence,
      confidence: c.confidence,
    })),
  };
}

function timeoutCell(report: TeamMapReport | null, key: string, label: string): DossierTimeoutCell | null {
  const b = report?.timeoutBuckets?.[key];
  if (!report || !b) return null;
  const base = report.timeoutBuckets?.all;
  return {
    rounds: b.rounds,
    opProbCI: b.opProbCI,
    lift: key !== 'all' && b.rounds >= 4 && liftsAbove(b.opProbCI, base?.opProbCI.rate),
    call: timeoutCall(b, base, label),
  };
}

function sideBriefLine(s: DossierSide): string {
  if (!s.available || !s.opRateCI) return `${sideShort(s.side)}: no report`;
  const spot = s.topSpots[0];
  const spotTxt = spot ? ` · #1 ${spot.callout} (${spot.count} rds, contact ${spot.window})` : ' · no clustered Op anchor';
  return `${sideShort(s.side)} ${s.sampleLine} · Op ${pct(s.opRateCI.rate)} (CI ${ciRange(s.opRateCI)})${spotTxt}`;
}

export function composeDossier(input: DossierInput): Dossier {
  const pages: DossierPage[] = input.maps.map((m) => {
    const defense = composeSide('defender', m.defense);
    const attack = composeSide('attacker', m.attack);
    const mapName = m.defense?.map.name ?? m.attack?.map.name ?? titleCase(m.mapKey);
    const timeoutRows = TIMEOUT_SITUATIONS.map((sit) => ({
      key: sit.key,
      label: sit.label,
      defense: timeoutCell(m.defense, sit.key, sit.label),
      attack: timeoutCell(m.attack, sit.key, sit.label),
    }));
    const holders: DossierHolder[] = [
      ...(m.defense?.operatorProfile.holders ?? []).map((h) => ({ ...h, side: 'defender' as const })),
      ...(m.attack?.operatorProfile.holders ?? []).map((h) => ({ ...h, side: 'attacker' as const })),
    ]
      .sort((a, b) => b.rounds - a.rounds)
      .slice(0, 4);
    return { mapKey: m.mapKey, mapName, defense, attack, timeoutRows, holders };
  });

  const teamName = shortTeam(input.team.name);
  const vsTeamName = input.vsTeam ? shortTeam(input.vsTeam.name) : null;
  const brief: string[] = [`**CounterCall dossier · ${teamName}${vsTeamName ? ` (prep for ${vsTeamName})` : ''}**`];
  if (input.isSynthetic) brief.push(`_${SYNTHETIC_WATERMARK}_`);
  for (const p of pages) {
    brief.push('', `__${p.mapName}__`, sideBriefLine(p.defense), sideBriefLine(p.attack));
    const lifts = p.timeoutRows.flatMap((r) =>
      (
        [
          ['DEF', r.defense],
          ['ATK', r.attack],
        ] as const
      )
        .filter(([, c]) => c?.lift)
        .map(([s, c]) => `${r.label} ${s} ${ciText(c!.opProbCI)}`)
    );
    brief.push(lifts.length ? `Op lift vs baseline: ${lifts.join('; ')}` : 'Op lift vs baseline: none separated at 95%');
  }

  return {
    teamId: input.team.teamId,
    teamName,
    vsTeamName,
    isSynthetic: input.isSynthetic,
    watermark: input.isSynthetic ? SYNTHETIC_WATERMARK : null,
    pages,
    discordBrief: brief.join('\n'),
  };
}

export async function loadDossier(
  params: DossierParams,
  teams: TeamItem[],
  isSynthetic: boolean,
  signal?: AbortSignal
): Promise<Dossier> {
  const team = teams.find((t) => t.teamId === params.teamId) ?? { teamId: params.teamId, name: params.teamId };
  const vsTeam = params.vsTeamId ? teams.find((t) => t.teamId === params.vsTeamId) ?? null : null;
  let maps = params.maps;
  if (maps.length === 0) {
    const tm = await fetchTeamMaps(params.teamId, signal);
    maps = [...tm].sort((a, b) => b.games - a.games || b.opRounds - a.opRounds).slice(0, 3).map((m) => m.map);
  }
  const inputs = await Promise.all(
    maps.map(async (mapKey) => {
      const [defense, attack] = await Promise.all([
        fetchReport(params.teamId, mapKey, 'defender', 35, signal),
        fetchReport(params.teamId, mapKey, 'attacker', 35, signal),
      ]);
      return { mapKey, defense, attack };
    })
  );
  return composeDossier({ team, vsTeam, isSynthetic, maps: inputs });
}
