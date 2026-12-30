import type { CounterCard, StressTestResult, TeamMapReport, TimeoutBucket, WalkForwardResult } from './types';
import { reportKey } from './api';
import { ciRange, ciText, dropsBelow, liftsAbove, money, pct, plural, secs, shortTeam, sideShort, timingWindow, titleCase } from './format';
import { calledIn, calledStamp, phaseLabel, type CalloutLog } from './lib/calloutLog';
import { DISCORD_LIMIT, fitLines } from './lib/discord';
import { ownWatchMarkdown } from './lib/selfScout';
import type { MatchupDelta, SelfScoutAudit } from './types';
import { escapeMd } from './lib/markdown';
import { executeEconomyLabel, executeTime, matchingPinnedExecute, type TimeoutExecuteBrief } from './lib/timeoutExecuteHandoff';

export interface Situation {
  key: string;
  label: string;
  hint: string;
}

/** Order defines the 1–9 keyboard shortcuts. */
export const TIMEOUT_SITUATIONS: Situation[] = [
  { key: 'full_buy', label: 'Full buy', hint: 'Rifle / Operator economy' },
  { key: 'half_force', label: 'Half / force', hint: 'Outlaw and force-buy rounds' },
  { key: 'eco', label: 'Eco', hint: 'Save rounds' },
  { key: 'pistol', label: 'Pistol', hint: 'Rounds 1 and 13' },
  { key: 'post_loss', label: 'After loss', hint: 'Round after a lost round' },
  { key: 'post_win', label: 'After win', hint: 'Round after a won round' },
  { key: 'late_clutch', label: 'Late / clutch', hint: 'Rounds 9–12 and 20+' },
  { key: 'op_saved_prev', label: 'Op saved', hint: 'Operator carried over from the previous round' },
  { key: 'all', label: 'All rounds', hint: 'Map-side baseline' },
];

export type TimeoutLevel = 'empty' | 'thin' | 'baseline' | 'lift' | 'below' | 'no_lift';

export interface TimeoutCall {
  level: TimeoutLevel;
  headline: string;
  lines: string[];
  text: string;
}

const MIN_TIMEOUT_ROUNDS = 4;

/** Voice call for a timeout bucket. Every clause is backed by a non-null field; nothing is defaulted. */
export function timeoutCall(
  bucket: TimeoutBucket | null | undefined,
  baseline: TimeoutBucket | null | undefined,
  situationLabel: string
): TimeoutCall {
  if (!bucket || bucket.rounds === 0) {
    const headline = `No ${situationLabel.toLowerCase()} rounds recorded for this map side`;
    return { level: 'empty', headline, lines: [], text: headline };
  }

  const op = bucket.opProbCI;
  const baseRate = baseline && baseline.rounds > 0 ? baseline.opProbCI.rate : null;
  let level: TimeoutLevel;
  let headline: string;

  if (bucket.rounds < MIN_TIMEOUT_ROUNDS) {
    level = 'thin';
    headline = `Thin sample (n=${bucket.rounds}). Lean on the full-map brief`;
  } else if (bucket.key === 'all' || baseRate === null) {
    level = 'baseline';
    headline = `Baseline: Op on ${ciText(op)}`;
  } else if (liftsAbove(op, baseRate)) {
    level = 'lift';
    headline = `High Op alert: ${pct(op.rate)} Op (CI ${ciRange(op)}) vs ${pct(baseRate)} baseline`;
  } else if (dropsBelow(op, baseRate)) {
    level = 'below';
    headline = `Op below baseline: ${pct(op.rate)} (CI ${ciRange(op)}) vs ${pct(baseRate)}`;
  } else {
    level = 'no_lift';
    headline = `No clear lift vs baseline: ${pct(op.rate)} Op (CI ${ciRange(op)}) vs ${pct(baseRate)}`;
  }

  const lines: string[] = [];
  const topOp = bucket.topOpCallouts[0];
  if (topOp && op.k > 0) lines.push(`Op anchor ${topOp.callout} (${topOp.count} of ${op.k} Op rounds)`);
  const fk = secs(bucket.medianFirstKillT);
  if (fk) lines.push(`First kill median ${fk}`);
  if (baseline && bucket.key !== 'all' && liftsAbove(bucket.outlawProbCI, baseline.outlawProbCI.rate)) {
    lines.push(`Outlaw above baseline: ${pct(bucket.outlawProbCI.rate)} (CI ${ciRange(bucket.outlawProbCI)})`);
  }
  const tell = bucket.topOpeningTells[0];
  if (tell) lines.push(`Opening tell ${tell.tell} (${tell.count} rounds)`);

  const text = [headline, ...lines].join('. ') + '.';
  return { level, headline, lines, text };
}

export function wfChip(wf: WalkForwardResult | null | undefined): { label: string; validated: boolean } {
  if (!wf || wf.evaluatedSeries === 0) return { label: 'WF: no prior series', validated: false };
  const label = `WF top-2 ${wf.top2Hits}/${wf.evaluatedSeries}`;
  return { label, validated: wf.status === 'VALIDATED' };
}

export function wfForTag(report: TeamMapReport, tag: string): WalkForwardResult | null {
  const t = tag.toUpperCase();
  if (t.includes('UTILITY') || t.includes('SETUP')) return report.validation.utilityWalkForward;
  if (t.includes('OP')) return report.validation.operatorWalkForward;
  return null;
}

export function wfScore(wf: WalkForwardResult | null | undefined): string {
  if (!wf || wf.evaluatedSeries === 0) return 'Walk-forward: no prior series to test';
  const ci = wf.top2Wilson;
  const status = wf.status.replace(/_/g, ' ').toLowerCase();
  return `Walk-forward top-2 ${wf.top2Hits}/${wf.evaluatedSeries} next series (95% CI ${ciRange(ci)}) · ${status}`;
}

/** Timing window, anchor and utility tell for a counter card, each taken from a recorded field or omitted. */
export function cardDetails(report: TeamMapReport, card: CounterCard): string[] {
  const anchor = card.focusCallout;
  const out: string[] = [];
  const opSpot = anchor ? report.operatorSpots.find((s) => s.callout === anchor) : undefined;
  // Several abilities can share a callout: prefer the one the card names.
  const atAnchor = anchor ? report.utilitySpots.filter((s) => s.callout === anchor) : [];
  const utilSpot = atAnchor.find((s) => card.headline.includes(s.abilityLabel)) ?? atAnchor[0];
  const window = opSpot
    ? timingWindow(opSpot.p25T, opSpot.p75T, opSpot.medianT)
    : utilSpot
      ? timingWindow(utilSpot.p25T, utilSpot.p75T, utilSpot.medianT)
      : null;
  const where = [window ? `Window ${window}` : null, anchor ? `Anchor ${anchor}` : null].filter(Boolean);
  if (where.length) out.push(where.join(' · '));
  const sync = anchor
    ? report.pairedUtilitySyncs.find((p) => p.linkedOpCallout === anchor) ??
      report.pairedUtilitySyncs.find((p) => p.callout === anchor)
    : undefined;
  if (sync) {
    const t = secs(sync.medianT);
    out.push(
      `Tell ${titleCase(sync.agent)} ${sync.abilityLabel} @ ${sync.callout}${t ? ` ~${t}` : ''} (${pct(sync.shareOfOpRounds)} of Op rounds, n=${sync.count})`
    );
  }
  return out;
}

export interface BriefContext {
  mode: 'scout' | 'self-scout' | 'timeout' | 'execute';
  timeoutKey?: string;
  stress?: StressTestResult | null;
  synthetic?: boolean;
  /** Callouts checked off in the 60s timeout. Only this report's team, map and side are listed. */
  calloutLog?: CalloutLog;
  ownAudit?: SelfScoutAudit | null;
  delta?: MatchupDelta | null;
  pinnedExecute?: TimeoutExecuteBrief | null;
}

export function pinnedExecuteMarkdown(pin: TimeoutExecuteBrief): string[] {
  const { safetyDelta } = pin.economy;
  const delta = `${safetyDelta > 0 ? '+' : ''}${safetyDelta}`;
  return [
    '## Pinned Anti-Op Execute',
    '',
    `${escapeMd(pin.mapName)} · vs ${sideShort(pin.side)} · **Plan ${escapeMd(pin.routeLabel)}** · Hit ${executeTime(pin.paceSec)}`,
    `Heuristic safety ${pin.safetyScore} (${delta} vs same route without utility) · ${executeEconomyLabel(pin.economy)}`,
    ...(pin.rawPenalty === null ? [] : [`Penalty: ${pin.rawPenalty} raw − ${pin.credit} counter credit = ${pin.finalPenalty} net`]),
    '',
    ...(pin.cues.length ? pin.cues.map((cue) => `- ${escapeMd(cue.summary)}`) : ['No counter-utility casts.']),
    '',
    `**Comms:** ${escapeMd(pin.commsLine)}`,
  ];
}

export function antiOpCallLine(pin: TimeoutExecuteBrief): string {
  const prefix = `Anti-Op Call: vs ${sideShort(pin.side)} · `;
  const full = prefix + escapeMd(pin.commsLine);
  if (full.length <= 500) return full;
  const short = (label: string) => escapeMd(label.length > 28 ? label.slice(0, 28) + '…' : label);
  const cues = pin.cues.map((c) => `${executeTime(c.startSec)} ${c.kind === 'smoke' ? 'Smoke' : 'Flash'} ${short(c.callout)}`);
  return prefix + [`${short(pin.mapName)} · ${short(pin.routeLabel)}`, ...cues,
    `Hit ${executeTime(pin.paceSec)} · ${pin.economy.totalCostCredits} cr`].join(' → ');
}

interface BriefBudget {
  /** Window, anchor and tell lines under each counter-call. */
  details: boolean;
  cards: number;
  hazards: number;
  calls: number;
}

/**
 * Smaller and smaller layouts, tried in order until one fits a Discord message. Whole items are dropped,
 * never the evidence of an item that stays. The open mode's section and the latest calls last longest.
 */
function briefBudgets(calls: number): BriefBudget[] {
  let budget: BriefBudget = { details: true, cards: 3, hazards: 3, calls };
  const steps: Partial<BriefBudget>[] = [
    {},
    { details: false },
    { cards: 2 },
    { cards: 1 },
    { calls: Math.min(calls, 3) },
    { hazards: 1 },
    { cards: 0 },
    { calls: Math.min(calls, 1) },
  ];
  return steps.map((step) => (budget = { ...budget, ...step }));
}

function renderBrief(report: TeamMapReport, ctx: BriefContext, budget: BriefBudget): string {
  const op = report.operatorProfile;
  const s = report.sample;
  const team = shortTeam(report.team.name);
  const lines: string[] = [`## CounterCall brief · ${team} · ${report.map.name} ${sideShort(report.side)}`];
  if (ctx.synthetic) lines.push('> Synthetic demo data, not real match results');
  lines.push(
    `**Sample** n=${s.roundsCount} rounds · ${plural(s.gamesCount, 'map')} · ${plural(s.seriesCount, 'series', 'series')} (${s.confidenceTier.toLowerCase()})`,
    `**Op rate** ${ciText(op.opRateCI)}`,
    `**Op round WR** ${ciText(op.opRoundWinCI)} vs **rifle WR** ${ciText(op.nonOpFullBuyWinCI)}`
  );
  const buy = op.operatorRounds > 0 ? money(op.medianTeamLoadoutOnOp) : null;
  if (buy) lines.push(`**Median Op buy** ${buy} team loadout`);
  if (ctx.ownAudit) lines.push('', ...ownWatchMarkdown([ctx.ownAudit]));

  const called = calledIn(ctx.calloutLog ?? {}, reportKey(report.team.teamId, report.map.key, report.side));
  if (called.length) {
    lines.push('', '### Called in the 60s timeout');
    const shown = called.slice(called.length - budget.calls);
    if (shown.length < called.length) lines.push(`_+${plural(called.length - shown.length, 'earlier call')} in Export Pack (.md)_`);
    for (const c of shown) {
      lines.push(
        `- ✓ **${phaseLabel(c.phase)}** ${calledStamp(c.remainingMs)} · ${escapeMd(c.situation)}: ${escapeMd(c.headline)}`,
        `  _${escapeMd(c.evidence)}_`
      );
    }
  }

  if (ctx.mode === 'self-scout' && ctx.delta) {
    lines.push('', '### Head-to-Head Matchup Delta', escapeMd(ctx.delta.opRate.summary), escapeMd(ctx.delta.opening.summary));
    for (const c of ctx.delta.calls.slice(0, budget.cards)) {
      lines.push(`${c.rank}. **${escapeMd(c.title)}** · ${escapeMd(c.action)}`, `   _${escapeMd(c.evidence)}_`);
    }
    if (budget.cards < ctx.delta.calls.length) lines.push('_Full matchup actions are in Self-Scout._');
  } else {
    lines.push('', '### Top counter-calls');
    const top = report.counterCards.slice(0, 3);
    if (top.length === 0) lines.push('_No counter-call clears the evidence bar for this map side._');
    const cards = top.slice(0, budget.cards);
    cards.forEach((c, i) => {
      lines.push(`${i + 1}. **${c.headline}**`, `   ${c.action}`);
      if (budget.details) for (const d of cardDetails(report, c)) lines.push(`   ${d}`);
      lines.push(`   _${c.evidence} · ${c.confidence.toLowerCase()} · ${wfScore(wfForTag(report, c.tag))}_`);
    });
    if (cards.length < top.length) lines.push(`_+${plural(top.length - cards.length, 'more counter-call')} in Export Pack (.md)_`);
  }

  if (ctx.mode === 'timeout' && ctx.timeoutKey) {
    const bucket = report.timeoutBuckets?.[ctx.timeoutKey];
    const sit = TIMEOUT_SITUATIONS.find((x) => x.key === ctx.timeoutKey);
    const label = sit?.label ?? ctx.timeoutKey;
    lines.push('', `### Timeout call · ${label}`);
    if (!bucket) {
      lines.push(`_No ${label.toLowerCase()} bucket for this map side._`);
    } else {
      const call = timeoutCall(bucket, report.timeoutBuckets?.all, label);
      lines.push(
        `**${call.headline}**`,
        `n=${bucket.rounds} rounds · ${bucket.seriesCount} series · round WR ${ciText(bucket.winCI)}`,
        ...call.lines.map((l) => `- ${l}`)
      );
    }
  }

  if (ctx.mode === 'execute') {
    const r = ctx.stress;
    lines.push('', '### Execute exposure');
    if (!r) {
      lines.push('_No route scored yet._');
    } else {
      lines.push(
        `**Exposure index (heuristic)** ${r.exposureIndex ?? 'n/a'} · ${r.verdictLabel}`,
        `${r.waypointsCount}-point route at T+${r.executePaceSec}s · safety score ${r.penaltyFormula}`,
        ...r.hazards.slice(0, budget.hazards).map((h, i) => `${i + 1}. ${h.title} → ${h.counterAction}`)
      );
    }
  }

  lines.push('', '_Wilson 95% CIs · walk-forward = next-series top-2 hit rate · utility shown as cast origin & aim ray, not landing spots_');
  return lines.join('\n');
}

/**
 * Discord / coach-channel Markdown. Reserve space for the pinned call even in the fallback layout.
 */
export function coachBriefMarkdown(report: TeamMapReport, ctx: BriefContext): string {
  const calls = calledIn(ctx.calloutLog ?? {}, reportKey(report.team.teamId, report.map.key, report.side)).length;
  const pin = matchingPinnedExecute(ctx.pinnedExecute, report.team.teamId, report.map.key, report.side);
  const suffix = pin ? `\n\n${antiOpCallLine(pin)}` : '';
  const limit = DISCORD_LIMIT - 1 - suffix.length;
  let md = '';
  for (const budget of briefBudgets(calls)) {
    md = renderBrief(report, ctx, budget);
    if (md.length <= limit) return md + suffix;
  }
  return fitLines(md, limit) + suffix;
}

export type CopyState = 'idle' | 'copied' | 'failed';
export const COPY_CONFIRM_MS = 1800;
export const COPY_LABELS: Record<CopyState, string> = { idle: 'Copy brief', copied: 'Copied brief', failed: 'Copy failed' };

/** Copy with a timed confirmation. Each copy restarts the timer, so the label never flips back early. */
export function createCopyFeedback(onState: (s: CopyState) => void, ms = COPY_CONFIRM_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (state: CopyState) => {
    if (timer) clearTimeout(timer);
    onState(state);
    timer = setTimeout(() => {
      timer = null;
      onState('idle');
    }, ms);
  };
  return {
    async copy(text: string, write: (t: string) => Promise<void>): Promise<boolean> {
      try {
        await write(text);
        arm('copied');
        return true;
      } catch {
        arm('failed');
        return false;
      }
    },
    dispose() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

/** Save Markdown as a file through a temporary object URL. */
export function downloadTextFile(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked late so the browser has read the blob.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Async Clipboard API when available (secure context); textarea fallback for plain-http LAN hosts. */
export async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('copy rejected');
}
