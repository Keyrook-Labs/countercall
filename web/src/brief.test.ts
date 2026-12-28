import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateExecutePlanClient, type SyntheticBundle } from './api';
import { COPY_CONFIRM_MS, COPY_LABELS, cardDetails, coachBriefMarkdown, createCopyFeedback, wfScore, type CopyState } from './brief';
import { ciText, money, plural, timingWindow } from './format';
import syntheticBundle from './data/synthetic-bundle.json';
import type { TeamMapReport } from './types';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORTS = Object.values(BUNDLE.reports) as TeamMapReport[];
const REPORT = REPORTS.find((r) => r.operatorProfile.operatorRounds > 0 && r.pairedUtilitySyncs.length > 0)!;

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
