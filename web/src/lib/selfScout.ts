/**
 * Self-Scout predictability audit and head-to-head matchup delta: the browser's copy of
 * engine/selfscout.py. Pure functions over a team map report; tests/golden_self_scout.json holds both
 * implementations to identical results, strings included.
 */
import { newcombeDiff, shortTeam, sideShort, titleCase, wilson } from '../format';
import type {
  HabitEvidenceRound,
  HabitLedgerEntry,
  MatchupCall,
  MatchupDelta,
  OpeningClash,
  OpGap,
  RoundReplay,
  SelfScoutAudit,
  SelfScoutHabit,
  TeamItem,
  TeamMapReport,
  WilsonCI,
} from '../types';
import { anchorText } from './anchors';
import { escapeMd } from './markdown';

export const READABLE_BAR = 1 / 3;
export const READABLE_MIN_OPPORTUNITIES = 4;
export const READABLE_MIN_SERIES = 2;
export const READABLE_FLAG = 'READABLE BY OPPONENT · BREAK HABIT';
/** Opening casts this close together clash. */
export const CLASH_WINDOW_S = 2;
/** A cast window this narrow (p75 − p25) is itself a tell. */
export const TIGHT_TIMING_S = 2;

const SIDE_TAG: Record<string, string> = { defender: 'DEF', attacker: 'ATK' };

/** (next-series score, team weight, league rate), as engine/stats.py:habit_predictability. */
export function habitPredictability(
  rounds: number,
  opportunities: number,
  leagueRounds: number,
  leagueOpportunities: number,
  priorStrength: number | null
): { score: number; teamWeight: number; leagueRate: number } {
  const leagueRate = leagueOpportunities > 0 ? leagueRounds / leagueOpportunities : 0;
  if (opportunities <= 0) return { score: leagueRate, teamWeight: 0, leagueRate };
  const teamWeight = priorStrength === null ? 0 : opportunities / (opportunities + priorStrength);
  return { score: teamWeight * (rounds / opportunities) + (1 - teamWeight) * leagueRate, teamWeight, leagueRate };
}

export function isReadable(rounds: number, opportunities: number, seriesSeen: number, score: number): boolean {
  return (
    opportunities >= READABLE_MIN_OPPORTUNITIES &&
    seriesSeen >= READABLE_MIN_SERIES &&
    rounds >= READABLE_BAR * opportunities - 1e-9 &&
    score >= READABLE_BAR - 1e-9
  );
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;
const ciRange = (ci: WilsonCI): string => (ci.n ? `${Math.round(ci.low * 100)}–${Math.round(ci.high * 100)}%` : 'n=0');
const rateText = (ci: WilsonCI): string => `${pct(ci.rate)}, 95% CI ${ciRange(ci)}`;
const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/** Recorded p25–p75 window, collapsed to one time when both round to the same second. */
function castWindow(p25: number | null, p75: number | null): string | null {
  if (p25 === null || p75 === null) return null;
  const lo = Math.round(p25);
  const hi = Math.round(p75);
  return lo === hi ? `T+${lo}s` : `T+${lo}–${hi}s`;
}

const noun = (habit: SelfScoutHabit): string => (habit.kind === 'OP_PERCH' ? 'Op rounds' : 'rounds');
const castName = (agent: string, label: string): string => `${titleCase(agent)} ${label}`;

type Scored = Omit<SelfScoutHabit, 'adjustment' | 'shortAdjustment' | 'evidence'>;

export function evidenceReplayPool(report: TeamMapReport): RoundReplay[] {
  return [...report.replays, ...(report.evidenceReplays ?? [])];
}

export function matchesEvidenceRound(replay: RoundReplay, round: HabitEvidenceRound): boolean {
  return replay.gameId === round.gameId && replay.seriesId === round.seriesId && replay.roundNum === round.roundNumber
    && replay.events.length > 0;
}

function evidenceRounds(entry: Pick<HabitLedgerEntry, 'evidenceRounds'>, replays: Map<number, RoundReplay>): HabitEvidenceRound[] {
  return (entry.evidenceRounds ?? []).slice(0, 3).map((round) => {
    const evidence = { ...round, seekSec: Math.max(0, round.anchorSec - 2) };
    const replay = evidence.replayId === null ? undefined : replays.get(evidence.replayId);
    if (!replay || !matchesEvidenceRound(replay, evidence)) evidence.replayId = null;
    return evidence;
  });
}

/** Every ledger habit with its interval, next-series score and READABLE flag, most readable first. */
function scoredHabits(report: TeamMapReport): Scored[] {
  const ledger = report.habitLedger;
  const spots = new Map((report.operatorProfile.operatorRounds >= 3 ? [...report.operatorSpots].reverse() : [])
    .map((s) => [s.callout, s]));
  const callouts = new Map(report.map.callouts.map((c) => [c.label, c]));
  const replays = new Map(evidenceReplayPool(report).map((r) => [r.id, r]));
  const out = (ledger?.habits ?? []).map((entry: HabitLedgerEntry): Scored => {
    const op = entry.kind === 'op';
    const opportunities = (op ? ledger!.opOpportunities : ledger!.castOpportunities) ?? 0;
    const { score, teamWeight, leagueRate } = habitPredictability(
      entry.rounds,
      opportunities,
      entry.leagueRounds,
      entry.leagueOpportunities,
      entry.priorStrength
    );
    const readable = isReadable(entry.rounds, opportunities, entry.seriesSeen, score);
    const spot = op ? spots.get(entry.callout) : undefined;
    const at = op && entry.u === undefined ? spot ?? callouts.get(entry.callout) : spot ?? entry;
    return {
      id: op ? `op|${entry.callout}` : `cast|${entry.ability}|${entry.callout}`,
      kind: op ? 'OP_PERCH' : entry.isPlaceable ? 'SETUP' : 'UTILITY',
      name: op ? `${entry.callout} Op perch` : `${castName(entry.agent!, entry.abilityLabel!)} from ${entry.callout}`,
      callout: entry.callout,
      agent: entry.agent,
      ability: entry.ability,
      abilityLabel: entry.abilityLabel,
      category: entry.category,
      rounds: entry.rounds,
      opportunities,
      ci: wilson(entry.rounds, opportunities),
      seriesSeen: entry.seriesSeen,
      seriesTotal: (op ? ledger!.opSeries : ledger!.castSeries) ?? 0,
      laterRepeats: entry.laterRepeats,
      laterSeries: entry.laterSeries,
      score,
      teamWeight,
      leagueRate,
      aimCoherence: entry.aimCoherence,
      aimN: entry.aimN,
      medianT: entry.medianT,
      p25T: entry.p25T,
      p75T: entry.p75T,
      roundNums: entry.roundNums,
      evidenceRounds: evidenceRounds(entry, replays),
      readable,
      flag: readable ? READABLE_FLAG : null,
      u: at?.u ?? null,
      v: at?.v ?? null,
      sightline: spot?.sightline ?? entry.sightline ?? null,
      du: entry.du ?? null,
      dv: entry.dv ?? null,
    };
  });
  return out.sort(
    (a, b) => Number(b.readable) - Number(a.readable) || b.score - a.score || b.rounds - a.rounds || cmp(a.id, b.id)
  );
}

function habitEvidence(habit: Scored | SelfScoutHabit): string {
  const parts = [
    `${habit.rounds}/${habit.opportunities} ${habit.kind === 'OP_PERCH' ? 'Op rounds' : 'rounds'} (${rateText(habit.ci)})`,
    `${habit.seriesSeen}/${habit.seriesTotal} series`,
  ];
  if (habit.laterSeries > 0) parts.push(`repeated in ${habit.laterRepeats}/${habit.laterSeries} later series`);
  parts.push(`next-series score ${pct(habit.score)}`);
  if (habit.aimCoherence !== null) parts.push(`aim R ${habit.aimCoherence.toFixed(2)} (n=${habit.aimN})`);
  return parts.join(' · ');
}

type Advice = { adjustment: string; shortAdjustment: string };

/** Full and short advice for a perch, naming only spots and casts the team has on record. */
function opAdjustment(habit: Scored, habits: Scored[], report: TeamMapReport): Advice {
  const callout = habit.callout;
  const readable = new Set(habits.filter((h) => h.kind === 'OP_PERCH' && h.readable).map((h) => h.callout));
  const others = habits.filter((h) => h.kind === 'OP_PERCH' && h.callout !== callout && !h.readable);
  const spots = report.operatorSpots.map((s) => s.callout).filter((c) => c !== callout && !readable.has(c));
  const alternative = others.length
    ? [...others].sort((a, b) => a.score - b.score || a.rounds - b.rounds || cmp(a.callout, b.callout))[0].callout
    : spots.at(-1) ?? null;
  const sync = report.pairedUtilitySyncs.find((p) => p.linkedOpCallout === callout && p.count >= 2);
  const parts = [
    alternative
      ? `Rotate first contact to ${alternative}`
      : `Script an off-angle away from ${callout}`,
  ];
  if (sync) parts.push(`fake it with ${castName(sync.agent, sync.abilityLabel)} from ${sync.callout} and hold elsewhere`);
  let adjustment = `${parts.join(', or ')}.`;
  if (habit.roundNums.length) {
    adjustment += ` Break it on ${habit.roundNums.map((n) => `R${n}`).join(' and ')}, where you showed it most.`;
  }
  return { adjustment, shortAdjustment: alternative ? `rotate to ${alternative}` : 'script a second spot' };
}

function castAdjustment(habit: Scored, habits: Scored[], report: TeamMapReport): Advice {
  const { callout } = habit;
  const label = habit.abilityLabel!;
  const same = habits.filter((h) => h.ability === habit.ability && h.callout !== callout);
  const others = same.filter((h) => !h.readable);
  let alternative: string | null;
  if (others.length) {
    alternative = [...others].sort((a, b) => b.rounds - a.rounds || cmp(a.callout, b.callout))[0].callout;
  } else {
    const readable = new Set(same.filter((h) => h.readable).map((h) => h.callout));
    alternative =
      report.utilitySpots.find((s) => s.ability === habit.ability && s.callout !== callout && !readable.has(s.callout))
        ?.callout ?? null;
  }
  let adjustment = alternative
    ? `Move the ${label} off ${callout} on some rounds: you already cast it from ${alternative}.`
    : `Give the ${label} a second origin: ${callout} is the one your rounds repeat.`;
  if (habit.p25T !== null && habit.p75T! - habit.p25T <= TIGHT_TIMING_S) {
    adjustment += ` The middle half of casts fall at ${castWindow(habit.p25T, habit.p75T)}: vary the timing.`;
  }
  return { adjustment, shortAdjustment: alternative ? `move it to ${alternative}` : 'add a second origin' };
}

/** How often the walk-forward predictor, reading only earlier series, has called this team. */
function opponentReadText(report: TeamMapReport): string {
  const parts: string[] = [];
  for (const [label, wf] of [
    ['Op spot', report.validation.operatorWalkForward],
    ['utility', report.validation.utilityWalkForward],
  ] as const) {
    const n = wf?.evaluatedSeries ?? 0;
    if (!n) continue;
    const pick = wf.blend ?? wf;
    parts.push(`${label} ${pick.top2Hits}/${n} (95% CI ${ciRange(pick.top2Wilson)})`);
  }
  if (!parts.length) return 'Walk-forward: not scored, needs 3+ series on this map-side.';
  return `Held out, a top-2 read of your earlier series and map meta hit your next one: ${parts.join(' · ')}.`;
}

const lead = (habits: SelfScoutHabit[], op: boolean): SelfScoutHabit | null =>
  habits.find((h) => (h.kind === 'OP_PERCH') === op) ?? null;

/** Where one team's map-side is predictable, with a counter-adjustment for every habit. */
export function selfScoutAudit(report: TeamMapReport): SelfScoutAudit {
  const scored = scoredHabits(report);
  const habits: SelfScoutHabit[] = scored.map((habit) => ({
    ...habit,
    ...(habit.kind === 'OP_PERCH' ? opAdjustment : castAdjustment)(habit, scored, report),
    evidence: habitEvidence(habit),
  }));

  const mapName = report.map.name;
  const tag = SIDE_TAG[report.side] ?? report.side;
  const rounds = report.sample.roundsCount;
  const readable = habits.filter((h) => h.readable);
  let verdict: SelfScoutAudit['verdict'];
  let headline: string;
  if (rounds < READABLE_MIN_OPPORTUNITIES || !habits.length) {
    verdict = 'THIN_SAMPLE';
    headline = `Too few repeated rounds to audit ${mapName} ${tag} (n=${rounds}).`;
  } else if (readable.length) {
    verdict = 'READABLE';
    headline = `${readable.length} ${readable.length === 1 ? 'habit' : 'habits'} an opponent can read on ${mapName} ${tag}. Break ${readable[0].name} first.`;
  } else {
    verdict = 'MIXED';
    headline = `No habit clears the readability bar on ${mapName} ${tag}. Keep the mix.`;
  }

  const watchLine = (h: SelfScoutHabit) =>
    `${h.name}: ${h.rounds}/${h.opportunities} ${noun(h)} (${pct(h.ci.rate)}, CI ${ciRange(h.ci)}), score ${pct(h.score)} → ${h.shortAdjustment}`;

  let watch: string[];
  if (verdict === 'THIN_SAMPLE') {
    watch = [headline];
  } else if (readable.length) {
    // The top perch and the top cast, so one kind never crowds out the other; a single kind gives its top two.
    const perch = lead(readable, true);
    const cast = lead(readable, false);
    const named = perch && cast ? [perch, cast] : readable.slice(0, 2);
    watch = named.sort((a, b) => readable.indexOf(a) - readable.indexOf(b)).map(watchLine);
  } else {
    const closest = habits[0];
    watch = [
      `Nothing readable. Closest: ${closest.name} ${closest.rounds}/${closest.opportunities} (${pct(closest.ci.rate)}, CI ${ciRange(closest.ci)})`,
    ];
  }

  return {
    team: report.team,
    map: report.map.key,
    mapName,
    side: report.side,
    rounds,
    seriesCount: report.sample.seriesCount,
    habits,
    readableCount: readable.length,
    verdict,
    headline,
    opponentRead: opponentReadText(report),
    watch,
  };
}

/** Our Op buy rate minus theirs, with the Newcombe 95% interval of the difference. */
function opGap(ours: TeamMapReport, theirs: TeamMapReport): OpGap {
  const a = ours.operatorProfile;
  const b = theirs.operatorProfile;
  const diff = newcombeDiff(a.operatorRounds, a.totalRounds, b.operatorRounds, b.totalRounds);
  let verdict: OpGap['verdict'] = 'NO_CLEAR_GAP';
  let words = 'no clear gap';
  if (!a.totalRounds || !b.totalRounds) [verdict, words] = ['NO_SAMPLE', 'no sample'];
  else if (diff.low > 0) [verdict, words] = ['WE_BUY_MORE', 'we buy it more'];
  else if (diff.high < 0) [verdict, words] = ['THEY_BUY_MORE', 'they buy it more'];
  const points = (x: number) => {
    const value = Math.round(x * 100);
    return value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0';
  };
  return {
    ours: wilson(a.operatorRounds, a.totalRounds),
    theirs: wilson(b.operatorRounds, b.totalRounds),
    diff,
    verdict,
    summary: verdict === 'NO_SAMPLE'
      ? 'Op rate delta unavailable: both sides need recorded rounds.'
      : `${points(diff.diff)} pp (95% CI ${points(diff.low)} to ${points(diff.high)} pp): ${words}`,
  };
}

function openingClash(ours: SelfScoutHabit | null, theirs: SelfScoutHabit | null): OpeningClash {
  if (!ours || !theirs || ours.medianT === null || theirs.medianT === null) {
    return { ours, theirs, deltaSec: null, verdict: 'NO_SAMPLE', summary: 'No repeated opening cast on one of the sides.' };
  }
  const delta = Math.round((ours.medianT - theirs.medianT) * 10) / 10;
  const ourCast = `our ${castName(ours.agent!, ours.abilityLabel!)} (T+${Math.round(ours.medianT)}s)`;
  const theirCast = `their ${castName(theirs.agent!, theirs.abilityLabel!)} (T+${Math.round(theirs.medianT)}s)`;
  const gap = Math.abs(delta).toFixed(1);
  let verdict: OpeningClash['verdict'];
  let summary: string;
  if (Math.abs(delta) <= CLASH_WINDOW_S) {
    verdict = 'CLASH';
    summary = `Clash: ${theirCast} and ${ourCast} are cast within ${Math.round(CLASH_WINDOW_S)}s of each other.`;
  } else if (delta > 0) {
    verdict = 'THEIRS_FIRST';
    summary = `${titleCase(theirCast)} is cast ${gap}s before ${ourCast}.`;
  } else {
    verdict = 'OURS_FIRST';
    summary = `${titleCase(ourCast)} is cast ${gap}s before ${theirCast}.`;
  }
  return { ours, theirs, deltaSec: delta, verdict, summary };
}

type Spot = { callout: string; u: number | null; v: number | null };

function call(
  rank: number,
  kind: MatchupCall['kind'],
  title: string,
  action: string,
  evidence: string,
  habit: Spot | null = null
): MatchupCall {
  return { rank, kind, title, action, evidence, callout: habit?.callout ?? null, u: habit?.u ?? null, v: habit?.v ?? null };
}

function exploitCall(audit: SelfScoutAudit): MatchupCall {
  const h = audit.habits[0];
  if (!h) {
    return call(1, 'EXPLOIT', 'No habit to exploit yet', 'No repeated habit on record for this half: play your default.', `n=${audit.rounds} rounds`);
  }
  const theyDefend = audit.side === 'defender';
  const window = castWindow(h.p25T, h.p75T);
  const at = window ? ` at ${window}` : '';
  let action: string;
  if (h.kind === 'OP_PERCH') {
    if (theyDefend) {
      const early = h.p25T !== null ? ` before T+${Math.max(2, Math.round(h.p25T) - 2)}s` : '';
      action = `Smoke or flash ${h.callout}${early}, or hit away from it.`;
    } else {
      action = `Expect their Op at ${h.callout}${at}. Hold it with utility ready and never dry-peek.`;
    }
  } else if (h.kind === 'SETUP') {
    action = theyDefend
      ? `Clear the ${h.abilityLabel} cast from ${h.callout}${at} before you commit.`
      : `Their ${h.abilityLabel} comes from ${h.callout}${at}: shift your setup before it.`;
  } else {
    const cast = castName(h.agent!, h.abilityLabel!);
    action = theyDefend
      ? `Bait their ${cast} from ${h.callout}${at}, then hit once it is spent.`
      : `Expect ${cast} from ${h.callout}${at}: answer with counter-utility on that cue.`;
  }
  const evidence = habitEvidence(h) + (h.readable ? '' : ' · below the readability bar');
  return call(1, 'EXPLOIT', `Exploit their ${h.name}`, action, evidence, h);
}

function denyCall(report: TeamMapReport, audit: SelfScoutAudit): MatchupCall {
  const op = report.operatorProfile;
  const sync = report.pairedUtilitySyncs.find((p) => p.count >= 2);
  if (sync) {
    // Below 3 Operator rounds the engine pairs casts with every sniper buy.
    const pooled = sync.sampleWeapon ? sync.sampleWeapon === 'sniper' : op.operatorRounds < 3;
    const pool = pooled ? op.operatorRounds + op.outlawRounds + op.marshalRounds : op.operatorRounds;
    const total = sync.sampleRounds ?? Math.max(pool, sync.count);
    const who = pooled ? 'sniper' : 'Op';
    const cast = castName(sync.agent, sync.abilityLabel);
    const linked = sync.linkedOpCallout ? ` at ${sync.linkedOpCallout}` : '';
    const timing = sync.anchors ? ` · ${anchorText(sync.anchors)}` : '';
    const later = sync.laterSeries ? ` · repeated in ${sync.laterRepeats}/${sync.laterSeries} later series` : '';
    return call(
      2,
      'DENY_SYNC',
      `Deny their ${who} + ${cast}`,
      `${cast} from ${sync.callout} at ~T+${Math.round(sync.medianT)}s is the cue for their ${who}${linked}. ` +
        'Answer it with utility before you peek.',
      `paired on ${sync.count}/${total} ${who} rounds (${rateText(wilson(sync.count, total))})${timing}${later}`,
      { callout: sync.callout, u: sync.u, v: sync.v }
    );
  }
  const perch = lead(audit.habits, true);
  if (perch) {
    const window = castWindow(perch.p25T, perch.p75T);
    const during = window ? ` during ${window}` : '';
    return call(
      2,
      'DENY_SYNC',
      'Deny their Op window',
      `No recurring cast pairs with their Op here: contest ${perch.callout}${during}.`,
      habitEvidence(perch),
      perch
    );
  }
  return call(
    2,
    'DENY_SYNC',
    'No Op setup to deny',
    'No Op spot or paired cast repeats in this half: play your rifle default.',
    `Op on ${op.operatorRounds}/${op.totalRounds} rounds (${rateText(wilson(op.operatorRounds, op.totalRounds))})`
  );
}

function breakCall(audit: SelfScoutAudit): MatchupCall {
  const readable = audit.habits.find((h) => h.readable);
  if (readable) return call(3, 'BREAK_OWN', `Break our ${readable.name}`, readable.adjustment, readable.evidence, readable);
  const closest = audit.habits[0] ?? null;
  return call(
    3,
    'BREAK_OWN',
    'Nothing of ours to break yet',
    'No habit of ours clears the readability bar in this half: keep the mix.',
    closest ? `closest: ${closest.name}, ${closest.evidence}` : `n=${audit.rounds} rounds`,
    closest
  );
}

/**
 * Our half against theirs on one map, e.g. our defense report against their attack report.
 * `theirsSameSide` (their report on our side) adds a like-for-like Op rate comparison.
 */
export function matchupDelta(ours: TeamMapReport, theirs: TeamMapReport, theirsSameSide: TeamMapReport | null = null): MatchupDelta {
  const ourAudit = selfScoutAudit(ours);
  const theirAudit = selfScoutAudit(theirs);
  const theirPerch = lead(theirAudit.habits, true);
  let pairedOpening: MatchupDelta['pairedOpening'] = null;
  if (theirPerch) {
    const entries = new Map(theirs.habitLedger?.habits.map((entry) => [`cast|${entry.ability}|${entry.callout}`, entry]));
    const replays = new Map(evidenceReplayPool(theirs).map((replay) => [replay.id, replay]));
    for (const habit of theirAudit.habits) {
      const pair = entries.get(habit.id)?.pairedOpenings?.[theirPerch.callout];
      if (pair && pair.rounds > (pairedOpening?.ci.k ?? 0)) {
        const { u, v, du, dv } = pair;
        pairedOpening = {
          habit: { ...habit, u, v, du, dv, evidenceRounds: evidenceRounds(pair, replays) },
          ci: wilson(pair.rounds, theirPerch.rounds),
        };
      }
    }
  }
  return {
    map: ours.map.key,
    mapName: ours.map.name,
    ourSide: ours.side,
    theirSide: theirs.side,
    ourTeam: ours.team,
    theirTeam: theirs.team,
    ourRounds: ours.sample.roundsCount,
    theirRounds: theirs.sample.roundsCount,
    opRate: opGap(ours, theirs),
    sameSide: theirsSameSide ? opGap(ours, theirsSameSide) : null,
    opPerch: { ours: lead(ourAudit.habits, true), theirs: theirPerch },
    opening: openingClash(lead(ourAudit.habits, false), lead(theirAudit.habits, false)),
    pairedOpening,
    calls: [exploitCall(theirAudit), denyCall(theirs, theirAudit), breakCall(ourAudit)],
  };
}

const isOurs = (t: TeamItem): boolean => !!t.isOwnSquad || t.isCloud9;

/**
 * Whose habits Self-Scout audits: a `?own=` link, else the chosen squad, else our squad in the scouted
 * team's circuit (never the scouted team itself), else none.
 */
export function pickOwnTeam(
  teams: TeamItem[],
  opts: { own?: string | null; squadId?: string | null; scoutedId?: string | null }
): string | null {
  const known = (id: string | null | undefined) =>
    id ? teams.find((t) => t.teamId.toLowerCase() === id.toLowerCase())?.teamId ?? null : null;
  const chosen = known(opts.own) ?? known(opts.squadId);
  if (chosen) return chosen;
  const circuit = teams.find((t) => t.teamId === opts.scoutedId)?.circuit;
  const squads = teams
    .filter((t) => isOurs(t) && t.teamId !== opts.scoutedId)
    .sort((a, b) => b.gamesPlayed - a.gamesPlayed || cmp(a.teamId, b.teamId));
  return (squads.find((t) => t.circuit === circuit) ?? squads[0])?.teamId ?? null;
}

export function ownWatchMarkdown(audits: SelfScoutAudit[], heading = '###'): string[] {
  if (!audits.length) return [];
  return [
    `${heading} Our Own Predictability Watch`,
    ...audits.flatMap((audit) => [
      `**${escapeMd(shortTeam(audit.team.name))} · ${escapeMd(sideShort(audit.side))}** · n=${audit.rounds} rounds · ${audit.seriesCount} series`,
      ...audit.watch.map((line) => `- ${escapeMd(line)}`),
      `_${escapeMd(audit.opponentRead)}_`,
    ]),
  ];
}
