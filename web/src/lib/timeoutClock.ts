/**
 * 60-second VALORANT tactical timeout pacing clock. Pure state + derivations, no timers:
 * the component feeds `now` (ms) and renders whatever `clockView` returns.
 */

export const TIMEOUT_MS = 60_000;
export const URGENT_MS = 10_000;

export type TimeoutPhaseKey = 'op_alert' | 'utility_counter' | 'execute_call';

export interface TimeoutPhase {
  key: TimeoutPhaseKey;
  /** Elapsed-second window [start, end). The execute call holds until the clock hits 0. */
  start: number;
  end: number;
  label: string;
  range: string;
}

export const TIMEOUT_PHASES: readonly TimeoutPhase[] = [
  { key: 'op_alert', start: 0, end: 15, label: 'OP ALERT', range: '00–15s' },
  { key: 'utility_counter', start: 15, end: 35, label: 'UTILITY COUNTER', range: '15–35s' },
  { key: 'execute_call', start: 35, end: 60, label: 'EXECUTE CALL', range: '35–55s' },
];

export interface ClockState {
  /** Remaining ms banked while paused (or at the moment of the last start). */
  remainingMs: number;
  /** Wall-clock ms when the clock was last started; null while paused / idle. */
  startedAt: number | null;
}

export const initialClock = (): ClockState => ({ remainingMs: TIMEOUT_MS, startedAt: null });

const clampMs = (ms: number) => Math.min(TIMEOUT_MS, Math.max(0, Number.isFinite(ms) ? ms : 0));

export function remainingAt(s: ClockState, now: number): number {
  if (s.startedAt === null) return clampMs(s.remainingMs);
  return clampMs(s.remainingMs - Math.max(0, now - s.startedAt));
}

export function isRunning(s: ClockState, now: number): boolean {
  return s.startedAt !== null && remainingAt(s, now) > 0;
}

/** Start (or resume). Starting a finished clock restarts the full 60s. */
export function startClock(s: ClockState, now: number): ClockState {
  if (s.startedAt !== null && remainingAt(s, now) > 0) return s;
  const remaining = remainingAt(s, now);
  return { remainingMs: remaining > 0 ? remaining : TIMEOUT_MS, startedAt: now };
}

export function pauseClock(s: ClockState, now: number): ClockState {
  if (s.startedAt === null) return s;
  return { remainingMs: remainingAt(s, now), startedAt: null };
}

export function toggleClock(s: ClockState, now: number): ClockState {
  return isRunning(s, now) ? pauseClock(s, now) : startClock(s, now);
}

export const resetClock = (): ClockState => initialClock();

export function phaseAt(elapsedSec: number): TimeoutPhase {
  const e = Math.min(TIMEOUT_MS / 1000, Math.max(0, elapsedSec));
  return TIMEOUT_PHASES.find((p) => e >= p.start && e < p.end) ?? TIMEOUT_PHASES[TIMEOUT_PHASES.length - 1];
}

/** `0:60` … `0:00`. Whole seconds round up so the display reads 0:60 at the start and 0:00 only at zero. */
export function formatClock(remainingMs: number): string {
  const s = Math.ceil(clampMs(remainingMs) / 1000 - 1e-9);
  return `0:${String(s).padStart(2, '0')}`;
}

/** `60.0s` … `0.0s`, rounded up to tenths so it never shows 0.0s before the clock actually ends. */
export function formatTenths(remainingMs: number): string {
  const tenths = Math.ceil(clampMs(remainingMs) / 100 - 1e-9);
  return `${(tenths / 10).toFixed(1)}s`;
}

export type ClockStatus = 'idle' | 'running' | 'paused' | 'done';

export interface ClockView {
  remainingMs: number;
  elapsedSec: number;
  status: ClockStatus;
  phase: TimeoutPhase;
  urgent: boolean;
  /** 0..1 fill per phase segment, in TIMEOUT_PHASES order. */
  segmentFill: number[];
  clock: string;
  tenths: string;
}

export function clockView(s: ClockState, now: number): ClockView {
  const remainingMs = remainingAt(s, now);
  const elapsedSec = (TIMEOUT_MS - remainingMs) / 1000;
  const status: ClockStatus =
    remainingMs <= 0 ? 'done' : s.startedAt !== null ? 'running' : remainingMs >= TIMEOUT_MS ? 'idle' : 'paused';
  return {
    remainingMs,
    elapsedSec,
    status,
    phase: phaseAt(elapsedSec),
    urgent: status !== 'idle' && remainingMs <= URGENT_MS,
    segmentFill: TIMEOUT_PHASES.map((p) => Math.min(1, Math.max(0, (elapsedSec - p.start) / (p.end - p.start)))),
    clock: formatClock(remainingMs),
    tenths: formatTenths(remainingMs),
  };
}
