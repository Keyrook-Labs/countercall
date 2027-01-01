import { fetchReport, fetchTeamMaps } from './api';
import { TIMEOUT_SITUATIONS, antiOpCallLine, timeoutCall, wfChip, type TimeoutCall } from './brief';
import { ciRange, ciText, liftsAbove, pct, plural, shortTeam, sideShort, titleCase, wilson } from './format';
import { adaptation, type Adaptation } from './lib/adaptation';
import { contactCount, isMixed } from './lib/anchors';
import { leagueRows, notScoredReason, teamRows, type WfRow } from './lib/calibration';
import { DISCORD_LIMIT, fitLines } from './lib/discord';
import { ownWatchMarkdown } from './lib/selfScout';
import { matchingPinnedExecute, type ScopedExecuteBrief, type TimeoutExecuteBrief } from './lib/timeoutExecuteHandoff';
import { EMPTY_VIEW, buildViewSearch, sanitizeMap, sanitizeTeam } from './lib/urlState';
import type { LeagueBenchmark, SelfScoutAudit, SniperHolder, TeamItem, TeamMapReport, WilsonCI } from './types';

export const SYNTHETIC_WATERMARK = 'SYNTHETIC DEMO · NOT REAL MATCH DATA';
/** Paired setups drawn and lettered on each dossier minimap. */
export const DOSSIER_SETUPS = 3;

/** A dossier prints one A4 page per map, three at most. */
export const DOSSIER_MAX_MAPS = 3;

/** The toolbar's dossier: the open map first, then the pool in order, three pages at most. */
export function dossierMaps(selected: string, ordered: string[]): string[] {
  return [selected, ...ordered.filter((m) => m !== selected)].filter(Boolean).slice(0, DOSSIER_MAX_MAPS);
}

export interface DossierParams {
  teamId: string;
  maps: string[];
  vsTeamId: string | null;
}

/**
 * A shared dossier link is untrusted input, held to the same strict rules as the `?team=…` permalink:
 * ids and map keys must be well-formed, a repeated map prints once, and at most three pages load
 * (each map costs two report fetches, so an unbounded list would fan out without limit).
 */
export function parseDossierHash(hash: string): DossierParams | null {
  const m = /^#\/dossier(?:\?(.*))?$/.exec(hash.trim());
  if (!m) return null;
  const q = new URLSearchParams(m[1] ?? '');
  const teamId = sanitizeTeam(q.get('team'));
  if (!teamId) return null;
  const maps = [...new Set((q.get('maps') ?? '').split(',').map(sanitizeMap).filter((k): k is string => !!k))]
    .slice(0, DOSSIER_MAX_MAPS);
  return { teamId, maps, vsTeamId: sanitizeTeam(q.get('vs')) };
}

export function buildDossierHash(p: DossierParams): string {
  const q = new URLSearchParams({ team: p.teamId });
  if (p.maps.length) q.set('maps', p.maps.join(','));
  if (p.vsTeamId) q.set('vs', p.vsTeamId);
  return `#/dossier?${q.toString().replace(/%2C/gi, ',')}`;
}

/** Absolute link that reopens this dossier; its workbench view points at the same team and first map. */
export function buildDossierLink(loc: { origin: string; pathname: string }, p: DossierParams): string {
  const view = buildViewSearch({ ...EMPTY_VIEW, team: p.teamId, map: p.maps[0] ?? null, own: p.vsTeamId });
  return `${loc.origin}${loc.pathname}${view}${buildDossierHash(p)}`;
}

export interface DossierSpot {
  rank: number;
  callout: string;
  count: number;
  seriesCount: number;
  window: string;
  share: string;
  /** "2/3 aims" when a sightline wedge is drawn for this perch. */
  wedge: string | null;
}

export interface DossierSetup {
  letter: string;
  name: string;
  from: string;
  /** Operator perch the casts were paired with. */
  to: string | null;
  time: string;
  share: string;
  /** Some of its sniper rounds are timed on a cast or the fallback, not on observed contact. */
  mixedTiming: boolean;
}

export interface VoiceCallout {
  side: 'DEF' | 'ATK';
  kind: 'anchor' | 'tell' | 'setup' | 'low_op';
  say: string;
  /** Sample and Wilson 95% CI behind the call. */
  evidence: string;
  /** Walk-forward status of the habit, e.g. "WF top-2 4/5". */
  wf: string;
}

export interface DossierSide {
  side: 'defender' | 'attacker';
  available: boolean;
  report: TeamMapReport | null;
  sampleLine: string;
  opRateCI: WilsonCI | null;
  /** Fewer than 3 Operator rounds: the engine pools Operator, Outlaw and Marshal buys. */
  pooledSnipers: boolean;
  topSpots: DossierSpot[];
  setups: DossierSetup[];
  walkForward: WfRow[];
  /** Why there is no walk-forward row, when there is none. */
  walkForwardNote: string | null;
  /** Early vs recent series; null without a report. */
  adaptation: Adaptation | null;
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
  callouts: VoiceCallout[];
  pinnedExecute: TimeoutExecuteBrief | null;
}

export interface Dossier {
  teamId: string;
  teamName: string;
  vsTeamName: string | null;
  isSynthetic: boolean;
  watermark: string | null;
  pages: DossierPage[];
  league: WfRow[];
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
  benchmark?: LeagueBenchmark | null;
  pinnedExecute?: ScopedExecuteBrief | null;
}

/** Rounds with at least one such cast out of the side's rounds, with its Wilson 95% CI. */
export function roundsSeen(report: TeamMapReport, u: TeamMapReport['utilitySpots'][number]): string {
  const total = report.sample.roundsCount;
  const seen = Math.min(u.roundWinCI?.n ?? u.count, total);
  return `${seen}/${total} rds (CI ${ciRange(wilson(seen, total))})`;
}

/** Recorded p25–p75 window, collapsed to one time when both round to the same second. */
export function contactWindow(p25: number, p75: number): string {
  const lo = Math.round(p25);
  const hi = Math.round(p75);
  return lo === hi ? `T+${lo}s` : `T+${lo}–${hi}s`;
}

/** Below 3 Operator rounds the engine's perches and syncs pool every sniper buy (engine/analytics.py). */
const pooled = (op: TeamMapReport['operatorProfile']) => op.operatorRounds < 3;

/** Share of those sniper buys with its Wilson 95% CI; the denominator and label follow the pooling. */
export function sniperShare(count: number, op: TeamMapReport['operatorProfile']): string {
  const opOnly = !pooled(op);
  const pool = opOnly ? op.operatorRounds : op.operatorRounds + op.outlawRounds + op.marshalRounds;
  const n = Math.max(pool, count);
  return `${count}/${n} ${opOnly ? 'Op' : 'sniper'} rds (CI ${ciRange(wilson(count, n))})`;
}

function composeSide(side: 'defender' | 'attacker', report: TeamMapReport | null): DossierSide {
  if (!report) {
    return {
      side,
      available: false,
      report: null,
      sampleLine: `No ${sideShort(side)} report for this map`,
      opRateCI: null,
      pooledSnipers: false,
      topSpots: [],
      setups: [],
      walkForward: [],
      walkForwardNote: null,
      adaptation: null,
    };
  }
  const s = report.sample;
  const walkForward = teamRows(report);
  return {
    side,
    available: true,
    report,
    sampleLine: `n=${s.roundsCount} rounds · ${plural(s.gamesCount, 'map')} · ${plural(s.seriesCount, 'series', 'series')}`,
    opRateCI: report.operatorProfile.opRateCI,
    pooledSnipers: pooled(report.operatorProfile),
    topSpots: report.operatorSpots.slice(0, 3).map((o, i) => ({
      rank: i + 1,
      callout: o.callout,
      count: o.count,
      seriesCount: o.seriesCount,
      window: contactWindow(o.p25T, o.p75T),
      share: sniperShare(o.count, report.operatorProfile),
      wedge: o.sightline ? `${o.sightline.n}/${o.sightline.total} aims` : null,
    })),
    setups: report.pairedUtilitySyncs.slice(0, DOSSIER_SETUPS).map((p, i) => ({
      letter: String.fromCharCode(65 + i),
      name: `${titleCase(p.agent)} ${p.abilityLabel}`,
      from: p.callout,
      to: p.linkedOpCallout ?? null,
      time: `T+${Math.round(p.medianT)}s`,
      share: sniperShare(p.count, report.operatorProfile),
      mixedTiming: isMixed(p.anchors),
    })),
    walkForward,
    walkForwardNote: walkForward.length ? null : `Not scored: ${notScoredReason(report)}`,
    adaptation: adaptation(report.seriesTimeline, report.operatorSpots.map((o) => o.callout)),
  };
}

/** Candidate calls for one of their sides, strongest first. Every clause comes from a recorded field. */
function sideCalls(side: 'defender' | 'attacker', report: TeamMapReport | null): VoiceCallout[] {
  if (!report) return [];
  const tag = sideShort(side);
  const defending = side === 'defender';
  const op = report.operatorProfile;
  const who = pooled(op) ? 'sniper' : 'Op';
  const opWF = wfChip(report.validation.operatorWalkForward).label;
  const utilWF = wfChip(report.validation.utilityWalkForward).label;

  const spot = report.operatorSpots[0];
  let anchor: VoiceCallout | null = null;
  if (spot && spot.count >= 2) {
    const when = contactWindow(spot.p25T, spot.p75T);
    anchor = {
      side: tag,
      kind: 'anchor',
      say: defending
        ? `Their ${who} plays ${spot.callout} at ${when}. Smoke or flash it.`
        : `Their ${who} takes ${spot.callout} at ${when}. Don't dry-peek it.`,
      evidence: `${sniperShare(spot.count, op)} · ${plural(spot.seriesCount, 'series', 'series')}`,
      wf: opWF,
    };
  }

  const sync = report.pairedUtilitySyncs[0];
  const tell: VoiceCallout | null =
    sync && sync.count >= 2
      ? {
          side: tag,
          kind: 'tell',
          say: `Tell: ${titleCase(sync.agent)} ${sync.abilityLabel} from ${sync.callout} at T+${Math.round(sync.medianT)}s comes with their ${who}.`,
          evidence: `paired ${sniperShare(sync.count, op)}${isMixed(sync.anchors) ? ` · ${contactCount(sync.anchors!)}` : ''}`,
          wf: utilWF,
        }
      : null;

  const trap = report.utilitySpots.find((u) => u.isPlaceable && (u.roundWinCI?.n ?? u.count) >= 4);
  let setup: VoiceCallout | null = null;
  if (trap) {
    const what = `${titleCase(trap.agent)} ${trap.abilityLabel}`;
    setup = {
      side: tag,
      kind: 'setup',
      say: defending ? `Clear the ${what} at ${trap.callout} before you commit.` : `Watch for their ${what} at ${trap.callout}.`,
      evidence: `${roundsSeen(report, trap)} · ${plural(trap.seriesCount, 'series', 'series')}`,
      wf: utilWF,
    };
  }

  const low: VoiceCallout | null =
    op.opRateCI.n >= 8 && op.opRateCI.high < 0.3
      ? {
          side: tag,
          kind: 'low_op',
          say: `Their ${defending ? 'defense' : 'attack'} rarely buys an Op. Play your rifle default.`,
          evidence: `Op ${op.operatorRounds}/${op.opRateCI.n} rds (CI ${ciRange(op.opRateCI)})`,
          wf: opWF,
        }
      : null;

  const ordered = defending ? [anchor, tell, setup, low] : [low, anchor, tell, setup];
  return ordered.filter((c): c is VoiceCallout => c !== null);
}

/** Up to three calls, taking their defense and their attack in turn. Never padded. */
export function voiceCallouts(defense: TeamMapReport | null, attack: TeamMapReport | null): VoiceCallout[] {
  const def = sideCalls('defender', defense);
  const atk = sideCalls('attacker', attack);
  const picked: VoiceCallout[] = [];
  for (let i = 0; i < Math.max(def.length, atk.length); i++) {
    for (const c of [def[i], atk[i]]) if (c && picked.length < 3) picked.push(c);
  }
  return picked.sort((a, b) => (a.side === b.side ? 0 : a.side === 'DEF' ? -1 : 1));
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
  if (!s.report || !s.opRateCI) return `${sideShort(s.side)}: no report`;
  const spot = s.topSpots[0];
  const spotTxt = spot ? ` · #1 ${spot.callout} (${plural(spot.count, 'rd', 'rds')}, ${spot.window})` : ' · no clustered Op anchor';
  const { roundsCount, seriesCount } = s.report.sample;
  return `${sideShort(s.side)} n=${roundsCount} rounds · ${plural(seriesCount, 'series', 'series')} · Op ${pct(s.opRateCI.rate)} (CI ${ciRange(s.opRateCI)})${spotTxt}`;
}

/** An untested habit is stated once at the foot of the brief instead of on every call. */
const UNSCORED = wfChip(null).label;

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
      .slice(0, 3);
    const callouts = voiceCallouts(m.defense, m.attack);
    const pinnedExecute = matchingPinnedExecute(input.pinnedExecute, input.team.teamId, m.mapKey);
    return { mapKey: m.mapKey, mapName, defense, attack, timeoutRows, holders, callouts, pinnedExecute };
  });

  const teamName = shortTeam(input.team.name);
  const vsTeamName = input.vsTeam ? shortTeam(input.vsTeam.name) : null;
  const dossier = {
    teamId: input.team.teamId,
    teamName,
    vsTeamName,
    isSynthetic: input.isSynthetic,
    watermark: input.isSynthetic ? SYNTHETIC_WATERMARK : null,
    pages,
    league: leagueRows(input.benchmark),
  };
  return { ...dossier, discordBrief: buildDossierBrief(dossier) };
}

/** One Discord message: fewer voice calls per map before any line is cut. */
export function buildDossierBrief(
  { teamName, vsTeamName, watermark, pages }: Omit<Dossier, 'discordBrief'>, ownWatches: SelfScoutAudit[] = [],
): string {
  const header = [`**CounterCall dossier · ${teamName}${vsTeamName ? ` (prep for ${vsTeamName})` : ''}**`];
  if (watermark) header.push(`_${watermark}_`);
  const watches = ownWatchMarkdown(ownWatches);
  if (watches.length) header.push('', ...watches);
  const calls = pages.flatMap((p) => p.pinnedExecute ? [antiOpCallLine(p.pinnedExecute)] : []);
  const suffix = calls.length ? `\n\n${calls.join('\n')}` : '';
  const limit = DISCORD_LIMIT - 1 - suffix.length;
  const render = (callsPerMap: number) => {
    const brief = [...header];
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
      p.callouts
        .slice(0, callsPerMap)
        .forEach((c, i) => brief.push(`${i + 1}. [vs ${c.side}] ${c.say} _${c.evidence}${c.wf === UNSCORED ? '' : ` · ${c.wf}`}_`));
    }
    if (pages.some((p) => p.callouts.slice(0, callsPerMap).some((c) => c.wf === UNSCORED))) {
      brief.push('', '_WF = walk-forward. Calls without a WF score have no prior series to test._');
    }
    if (pages.some((p) => p.callouts.length > callsPerMap)) brief.push('_More voice calls in Export Pack (.md)._');
    return brief.join('\n');
  };
  for (const callsPerMap of [3, 2, 1]) {
    const text = render(callsPerMap);
    if (text.length <= limit) return text + suffix;
  }
  return fitLines(render(1), limit) + suffix;
}

export async function loadDossier(
  params: DossierParams,
  teams: TeamItem[],
  isSynthetic: boolean,
  signal?: AbortSignal,
  benchmark?: LeagueBenchmark | null,
  pinnedExecute?: ScopedExecuteBrief | null,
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
  return composeDossier({ team, vsTeam, isSynthetic, maps: inputs, benchmark, pinnedExecute });
}
