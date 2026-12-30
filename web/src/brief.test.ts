import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateExecutePlanClient, reportKey, type SyntheticBundle } from './api';
import {
  COPY_CONFIRM_MS,
  COPY_LABELS,
  TIMEOUT_SITUATIONS,
  cardDetails,
  coachBriefMarkdown,
  createCopyFeedback,
  wfScore,
  type BriefContext,
  type CopyState,
} from './brief';
import { ciText, money, plural, timingWindow } from './format';
import syntheticBundle from './data/synthetic-bundle.json';
import { callRecord, calledIn, toggleCalled, type CalledCallout, type CalloutLog } from './lib/calloutLog';
import { suggestCounter } from './lib/counterWhiteboard';
import { DISCORD_LIMIT, TRIMMED_NOTE, fitLines } from './lib/discord';
import { escapeMd } from './lib/markdown';
import { buildScoutingPack } from './lib/scoutingPack';
import { buildCadence } from './lib/timeoutCadence';
import { TIMEOUT_PHASES, clockView, initialClock, startClock } from './lib/timeoutClock';
import { buildTimeoutExecuteBrief } from './lib/timeoutExecuteHandoff';
import { buildPresetRoutes } from './presets';
import type { TeamMapReport } from './types';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORTS = Object.values(BUNDLE.reports) as TeamMapReport[];
const REPORT = REPORTS.find((r) => r.operatorProfile.operatorRounds > 0 && r.pairedUtilitySyncs.length > 0)!;

describe('pinned Anti-Op execute in coaching exports', () => {
  const defense = BUNDLE.reports['SYN-AUR|haven|defender'];
  const attack = BUNDLE.reports['SYN-AUR|haven|attacker'];
  const route = buildPresetRoutes(defense).find((p) => p.label === 'C Long')!;
  const baseline = evaluateExecutePlanClient(defense, route.waypoints, route.pace);
  const smoke = suggestCounter(defense, route.waypoints, route.pace, [], baseline)!;
  const scored = evaluateExecutePlanClient(defense, route.waypoints, route.pace, [smoke]);
  const pin = buildTimeoutExecuteBrief({ report: defense, routeLabel: route.label, paceSec: route.pace, result: scored });

  it('exports the matching map and side with the score, costs, ordered casts and comms', () => {
    const input = { team: defense.team, mapKey: 'haven', defense, attack, isSynthetic: true };
    const pack = buildScoutingPack({ ...input, pinnedExecute: pin });
    const section = pack.markdown.split('## Pinned Anti-Op Execute\n')[1];
    expect(section).toContain('Haven · vs DEF · **Plan C Long**');
    expect(section).toContain('safety 76 (+22 vs same route without utility) · 200 cr · +11.0 safety/100cr');
    expect(section).toContain('46 raw − 22 counter credit = 24 net');
    expect(section).toContain('- T+14.9s Smoke LoS Block C Site');
    expect(section).toContain(`**Comms:** ${escapeMd(pin.commsLine)}`);
    expect(buildScoutingPack({ ...input, pinnedExecute: null }).markdown).not.toContain('## Pinned Anti-Op Execute');
    expect(buildScoutingPack({ ...input, pinnedExecute: { ...pin, teamId: 'SYN-KRN' } }).markdown).not.toContain('## Pinned Anti-Op Execute');
  });

  it('preserves the call below 2,000 characters even when the fallback budget is needed', () => {
    const crowded = { ...defense, team: { ...defense.team, name: 'Synthetic '.repeat(400) } };
    const longPin = buildTimeoutExecuteBrief({ report: defense, routeLabel: '@everyone\n' + 'Synthetic route '.repeat(100),
      paceSec: route.pace, result: scored });
    const md = coachBriefMarkdown(crowded, { mode: 'execute', stress: scored, pinnedExecute: longPin });
    expect(md.length).toBeLessThan(DISCORD_LIMIT);
    expect(md).toContain(TRIMMED_NOTE);
    const call = md.split('\n').at(-1);
    expect(call).toMatch(/^Anti-Op Call: vs DEF/);
    expect(call).toContain('T+14.9s Smoke C Site');
    expect(call).toContain('200 cr');
    expect(call).not.toMatch(/@(?!\u200B)/);
    expect(coachBriefMarkdown(attack, { mode: 'timeout', pinnedExecute: pin })).not.toContain('Anti-Op Call:');
  });
});

describe('coach brief markdown', () => {
  it('carries team, map, side, sample, Op CIs and median Op buy', () => {
    const md = coachBriefMarkdown(REPORT, { mode: 'scout', synthetic: true });
    const op = REPORT.operatorProfile;
    expect(md.startsWith(`## CounterCall brief · `)).toBe(true);
    expect(md).toContain(REPORT.map.name);
    expect(md).toContain(REPORT.side === 'attacker' ? 'ATK' : 'DEF');
    expect(md).toContain(
      `n=${REPORT.sample.roundsCount} rounds · ${plural(REPORT.sample.gamesCount, 'map')} · ${REPORT.sample.seriesCount} series`
    );
    expect(md).toContain(`**Op rate** ${ciText(op.opRateCI)}`);
    expect(md).toContain(`**Op round WR** ${ciText(op.opRoundWinCI)} vs **rifle WR** ${ciText(op.nonOpFullBuyWinCI)}`);
    expect(md).toContain(`**Median Op buy** ${money(op.medianTeamLoadoutOnOp)}`);
    expect(md).toContain('Synthetic demo data');
    expect(md).toContain('cast origin & aim ray');
    expect(md).not.toContain('### Timeout call');
    expect(md).not.toContain('### Execute exposure');
  });

  it('lists at most 3 counter-calls, each with walk-forward evidence', () => {
    for (const r of REPORTS) {
      const md = coachBriefMarkdown(r, { mode: 'scout' });
      const numbered = md.split('\n').filter((l) => /^\d\. \*\*/.test(l));
      expect(numbered.length).toBe(Math.min(3, r.counterCards.length));
      expect((md.match(/Walk-forward/g) ?? []).length).toBe(numbered.length);
      expect(md).not.toMatch(/undefined|NaN|null/);
    }
  });

  it('takes timing windows, anchors and tells only from recorded fields', () => {
    const card = REPORT.counterCards.find((c) => REPORT.operatorSpots.some((s) => s.callout === c.focusCallout))!;
    const spot = REPORT.operatorSpots.find((s) => s.callout === card.focusCallout)!;
    const d = cardDetails(REPORT, card).join('\n');
    expect(d).toContain(`Anchor ${card.focusCallout}`);
    expect(d).toContain(`Window ${timingWindow(spot.p25T, spot.p75T, spot.medianT)}`);
    const blank = { ...REPORT, operatorSpots: [], utilitySpots: [], pairedUtilitySyncs: [] };
    expect(cardDetails(blank, { ...card, focusCallout: null })).toEqual([]);
  });

  it('adds the timeout bucket call in Timeout mode', () => {
    const md = coachBriefMarkdown(REPORT, { mode: 'timeout', timeoutKey: 'full_buy' });
    const b = REPORT.timeoutBuckets!.full_buy;
    expect(md).toContain('### Timeout call · Full buy');
    expect(md).toContain(`n=${b.rounds} rounds · ${b.seriesCount} series`);
  });

  it('adds the exposure index in Execute mode', () => {
    const wp: [number, number][] = REPORT.operatorSpots.slice(0, 1).flatMap((s) => [
      [s.u - 0.05, s.v],
      [s.u + 0.05, s.v],
    ]);
    const stress = evaluateExecutePlanClient(REPORT, wp, 12);
    const md = coachBriefMarkdown(REPORT, { mode: 'execute', stress });
    expect(md).toContain('### Execute exposure');
    expect(md).toContain(`**Exposure index (heuristic)** ${stress.exposureIndex ?? 'n/a'} · ${stress.verdictLabel}`);
    expect(coachBriefMarkdown(REPORT, { mode: 'execute', stress: null })).toContain('No route scored yet');
  });

  it('formats walk-forward score with its Wilson CI', () => {
    expect(wfScore(null)).toBe('Walk-forward: no prior series to test');
    const wf = {
      evaluatedSeries: 5,
      top1Hits: 2,
      top2Hits: 4,
      top1Rate: 0.4,
      top2Rate: 0.8,
      top2Wilson: { k: 4, n: 5, rate: 0.8, low: 0.3755, high: 0.9638 },
      status: 'VALIDATED',
    };
    expect(wfScore(wf)).toBe('Walk-forward top-2 4/5 next series (95% CI 38–96%) · validated');
  });
});

describe('timeout calls in the brief', () => {
  const cadence = buildCadence(REPORT, 'full_buy', buildPresetRoutes(REPORT), 18);
  const view = (elapsedSec: number) => clockView(startClock(initialClock(), 0), elapsedSec * 1000);
  const opAlert = callRecord(cadence.op_alert, 'Full buy', view(8));
  const utility = callRecord(cadence.utility_counter, 'Full buy', view(18));
  const scope = reportKey(REPORT.team.teamId, REPORT.map.key, REPORT.side);
  const logOf = (key: string, ...calls: CalledCallout[]) => calls.reduce<CalloutLog>((log, c) => toggleCalled(log, key, c), {});

  it('records what was said, ahead of the counter-calls, in any mode', () => {
    for (const mode of ['scout', 'timeout', 'execute'] as const) {
      const md = coachBriefMarkdown(REPORT, { mode, timeoutKey: 'full_buy', calloutLog: logOf(scope, opAlert, utility) });
      const lines = md.split('\n');
      const at = lines.indexOf('### Called in the 60s timeout');
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(lines.indexOf('### Top counter-calls'));
      expect(lines.slice(at + 1, at + 5)).toEqual([
        `- ✓ **OP ALERT** called at 0:52 left · Full buy: ${escapeMd(opAlert.headline)}`,
        `  _${escapeMd(opAlert.evidence)}_`,
        `- ✓ **UTILITY COUNTER** called at 0:42 left · Full buy: ${escapeMd(utility.headline)}`,
        `  _${escapeMd(utility.evidence)}_`,
      ]);
      expect(md).not.toMatch(/undefined|NaN|\bnull\b/);
    }
  });

  it('lists only calls ticked on the same team, map and side', () => {
    const otherSide = REPORT.side === 'defender' ? 'attacker' : 'defender';
    for (const key of [
      reportKey(REPORT.team.teamId, REPORT.map.key, otherSide),
      reportKey(REPORT.team.teamId, 'another-map', REPORT.side),
      reportKey('ANOTHER', REPORT.map.key, REPORT.side),
    ]) {
      expect(coachBriefMarkdown(REPORT, { mode: 'timeout', calloutLog: logOf(key, opAlert) })).not.toContain('Called in the 60s timeout');
    }
    expect(coachBriefMarkdown(REPORT, { mode: 'timeout', calloutLog: {} })).not.toContain('Called in the 60s timeout');
  });

  it('makes a hostile call inert', () => {
    const HOSTILE = 'x | y @everyone\n## @here <@123> [a](http://evil.example) **b** `c` #1';
    const call: CalledCallout = { phase: 'op_alert', headline: HOSTILE, evidence: HOSTILE, situation: HOSTILE, remainingMs: null };
    const md = coachBriefMarkdown(REPORT, { mode: 'scout', calloutLog: logOf(scope, call) });
    const [head, note] = md.split('\n').slice(md.split('\n').indexOf('### Called in the 60s timeout') + 1);
    expect(head).toBe(`- ✓ **OP ALERT** called before start · ${escapeMd(HOSTILE)}: ${escapeMd(HOSTILE)}`);
    expect(note).toBe(`  _${escapeMd(HOSTILE)}_`);
    for (const line of [head, note]) {
      for (const live of [/@(?!\u200B)/, /<[@#][!&]?\d/, /(?<!\\)</, /(?<!\\)\]\(/, /https?:\/\//, /(?<!\\)`/]) {
        expect(line, String(live)).not.toMatch(live);
      }
    }
  });
});

describe('Copy brief fits one Discord message', () => {
  const view = clockView(startClock(initialClock(), 0), 20_000);

  /** Every callout of the given round states, ticked on the report's own team, map and side. */
  function ticked(report: TeamMapReport, situations: typeof TIMEOUT_SITUATIONS): CalloutLog {
    const presets = buildPresetRoutes(report);
    const scope = reportKey(report.team.teamId, report.map.key, report.side);
    let log: CalloutLog = {};
    for (const s of situations) {
      const lines = buildCadence(report, s.key, presets, 18);
      for (const p of TIMEOUT_PHASES) if (!lines[p.key].empty) log = toggleCalled(log, scope, callRecord(lines[p.key], s.label, view));
    }
    return log;
  }

  it('stays within 2,000 characters on every demo view, in every mode and with a full call log', () => {
    let checked = 0;
    for (const r of REPORTS) {
      const contexts: BriefContext[] = [
        { mode: 'scout' },
        ...TIMEOUT_SITUATIONS.map((s): BriefContext => ({ mode: 'timeout', timeoutKey: s.key })),
        ...buildPresetRoutes(r).map(
          (p): BriefContext => ({ mode: 'execute', stress: evaluateExecutePlanClient(r, p.waypoints, p.pace) })
        ),
      ];
      const scope = reportKey(r.team.teamId, r.map.key, r.side);
      const [preset] = buildPresetRoutes(r);
      const pin = buildTimeoutExecuteBrief({
        report: r, routeLabel: preset.label, paceSec: preset.pace,
        result: evaluateExecutePlanClient(r, preset.waypoints, preset.pace),
      });
      for (const calloutLog of [{}, ticked(r, TIMEOUT_SITUATIONS.slice(0, 1)), ticked(r, TIMEOUT_SITUATIONS)]) {
        const latest = calledIn(calloutLog, scope).at(-1);
        for (const ctx of contexts) {
          const md = coachBriefMarkdown(r, { ...ctx, synthetic: true, calloutLog });
          expect(md.length, `${scope} ${ctx.mode} ${ctx.timeoutKey ?? ''}`).toBeLessThanOrEqual(DISCORD_LIMIT);
          // Trimming keeps the frame and the open mode's section.
          expect(md).toContain('**Sample**');
          expect(md.endsWith('not landing spots_')).toBe(true);
          if (ctx.mode === 'timeout') expect(md).toContain('### Timeout call');
          if (ctx.mode === 'execute') expect(md).toContain(`safety score ${ctx.stress!.penaltyFormula}`);
          // The latest call is listed with its evidence, and every counter-call listed keeps its walk-forward line.
          if (latest) expect(md).toContain(`  _${escapeMd(latest.evidence)}_`);
          const listed = md.split('\n').filter((l) => /^\d\. \*\*/.test(l)).length;
          expect((md.match(/Walk-forward/g) ?? []).length).toBe(listed);
          const withPin = coachBriefMarkdown(r, { ...ctx, synthetic: true, calloutLog, pinnedExecute: pin });
          expect(withPin.length).toBeLessThan(DISCORD_LIMIT);
          expect(withPin.split('\n').at(-1)).toBe(`Anti-Op Call: vs ${r.side === 'defender' ? 'DEF' : 'ATK'} · ${escapeMd(pin.commsLine)}`);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
  });

  it('says what it left out and where to find it', () => {
    const md = coachBriefMarkdown(REPORT, { mode: 'timeout', timeoutKey: 'full_buy', calloutLog: ticked(REPORT, TIMEOUT_SITUATIONS) });
    expect(md).toMatch(/_\+\d+ earlier calls in Export Pack \(\.md\)_/);
    expect(md).toMatch(/_\+\d+ more counter-calls? in Export Pack \(\.md\)_/);
  });

  it('cuts only whole lines if the smallest layout is still too long', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `**line ${i}** ${'x'.repeat(280)}`);
    const out = fitLines(lines.join('\n'));
    expect(out.length).toBeLessThanOrEqual(DISCORD_LIMIT);
    const kept = out.split('\n');
    expect(kept.at(-1)).toBe(TRIMMED_NOTE);
    expect(kept.slice(0, -1)).toEqual(lines.slice(0, kept.length - 1));
    expect(fitLines('short')).toBe('short');
  });
});

describe('copy button feedback', () => {
  afterEach(() => vi.useRealTimers());

  it('shows "Copied brief" for 1.8s, then resets', async () => {
    vi.useFakeTimers();
    const states: CopyState[] = [];
    const fb = createCopyFeedback((s) => states.push(s));
    const write = vi.fn(async () => undefined);
    expect(await fb.copy('brief', write)).toBe(true);
    expect(write).toHaveBeenCalledWith('brief');
    expect(COPY_LABELS[states.at(-1)!]).toBe('Copied brief');
    vi.advanceTimersByTime(COPY_CONFIRM_MS - 1);
    expect(states.at(-1)).toBe('copied');
    vi.advanceTimersByTime(1);
    expect(states.at(-1)).toBe('idle');
    expect(COPY_CONFIRM_MS).toBe(1800);
  });

  it('restarts the timer on repeat copies and reports failures', async () => {
    vi.useFakeTimers();
    const states: CopyState[] = [];
    const fb = createCopyFeedback((s) => states.push(s));
    await fb.copy('a', async () => undefined);
    vi.advanceTimersByTime(1000);
    await fb.copy('b', async () => undefined);
    vi.advanceTimersByTime(1000);
    expect(states.at(-1)).toBe('copied');
    vi.advanceTimersByTime(800);
    expect(states.at(-1)).toBe('idle');
    expect(await fb.copy('c', async () => Promise.reject(new Error('denied')))).toBe(false);
    expect(COPY_LABELS[states.at(-1)!]).toBe('Copy failed');
    fb.dispose();
    vi.advanceTimersByTime(COPY_CONFIRM_MS);
    expect(states.at(-1)).toBe('failed');
  });
});
