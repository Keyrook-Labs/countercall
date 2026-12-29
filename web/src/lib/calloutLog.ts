/**
 * The 60s timeout check-off list: which clock callouts were actually said, and when. Pure state.
 * Checks are kept per team, map and side (reportKey) and identified by the words called, so a
 * different line (another round state or hit pace) starts unchecked.
 */
import type { CadenceLine } from './timeoutCadence';
import { TIMEOUT_PHASES, formatClock, type ClockView, type TimeoutPhaseKey } from './timeoutClock';

export interface CalledCallout {
  phase: TimeoutPhaseKey;
  headline: string;
  /** Sample, Wilson 95% CI and walk-forward behind the line when it was checked off. */
  evidence: string;
  /** Round state open when it was checked off, e.g. "Full buy". */
  situation: string;
  /** Time left on the 60s clock; null if the clock had not been started. */
  remainingMs: number | null;
}

/** Checked-off calls by scope, each list in the order called. */
export type CalloutLog = Readonly<Record<string, readonly CalledCallout[]>>;

const NONE: readonly CalledCallout[] = [];

export function calledIn(log: CalloutLog, scope: string): readonly CalledCallout[] {
  return log[scope] ?? NONE;
}

export function findCalled(calls: readonly CalledCallout[], phase: TimeoutPhaseKey, headline: string): CalledCallout | null {
  return calls.find((c) => c.phase === phase && c.headline === headline) ?? null;
}

export function callRecord(line: CadenceLine, situation: string, clock: Pick<ClockView, 'status' | 'remainingMs'>): CalledCallout {
  return {
    phase: line.phase,
    headline: line.headline,
    evidence: line.evidence,
    situation,
    remainingMs: clock.status === 'idle' ? null : clock.remainingMs,
  };
}

/** Check a call off, or untick it if it is already on the list. */
export function toggleCalled(log: CalloutLog, scope: string, call: CalledCallout): CalloutLog {
  const calls = calledIn(log, scope);
  const next = findCalled(calls, call.phase, call.headline)
    ? calls.filter((c) => !(c.phase === call.phase && c.headline === call.headline))
    : [...calls, call];
  return { ...log, [scope]: next };
}

export function clearCalled(log: CalloutLog, scope: string): CalloutLog {
  return { ...log, [scope]: NONE };
}

/** "at 0:42 left", as stamped next to a checked-off call. */
export function stampWhen(remainingMs: number | null): string {
  if (remainingMs === null) return 'before start';
  return remainingMs > 0 ? `at ${formatClock(remainingMs)} left` : 'after 0:00';
}

export function calledStamp(remainingMs: number | null): string {
  return `called ${stampWhen(remainingMs)}`;
}

export function phaseLabel(phase: TimeoutPhaseKey): string {
  return TIMEOUT_PHASES.find((p) => p.key === phase)!.label;
}
