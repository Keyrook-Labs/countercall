import { describe, expect, it } from 'vitest';
import {
  TIMEOUT_MS,
  TIMEOUT_PHASES,
  clockView,
  formatClock,
  formatTenths,
  initialClock,
  isRunning,
  pauseClock,
  phaseAt,
  remainingAt,
  resetClock,
  startClock,
  toggleClock,
} from './timeoutClock';

const T0 = 1_000_000;
const at = (elapsedSec: number) => clockView(startClock(initialClock(), T0), T0 + elapsedSec * 1000);

describe('timeout clock pacing phases', () => {
  it('defines exactly the 3 coach phases over 60s', () => {
    expect(TIMEOUT_MS).toBe(60_000);
    expect(TIMEOUT_PHASES.map((p) => [p.key, p.range, p.label])).toEqual([
      ['op_alert', '00–15s', 'OP ALERT'],
      ['utility_counter', '15–35s', 'UTILITY COUNTER'],
      ['execute_call', '35–55s', 'EXECUTE CALL'],
    ]);
  });

  it('maps elapsed time to OP ALERT, UTILITY COUNTER and EXECUTE CALL', () => {
    expect(phaseAt(0).key).toBe('op_alert');
    expect(phaseAt(14.9).key).toBe('op_alert');
    expect(phaseAt(15).key).toBe('utility_counter');
    expect(phaseAt(34.9).key).toBe('utility_counter');
    expect(phaseAt(35).key).toBe('execute_call');
    expect(phaseAt(55).key).toBe('execute_call');
    expect(phaseAt(60).key).toBe('execute_call');
    expect(phaseAt(-5).key).toBe('op_alert');
    expect(phaseAt(999).key).toBe('execute_call');
  });

  it('fills segments in order', () => {
    expect(at(0).segmentFill).toEqual([0, 0, 0]);
    expect(at(25).segmentFill).toEqual([1, 0.5, 0]);
    expect(at(60).segmentFill).toEqual([1, 1, 1]);
  });
});

describe('timeout clock urgency, clamping and controls', () => {
  it('is not urgent before the final 10s and turns urgent at 10s remaining', () => {
    expect(at(49.9).urgent).toBe(false);
    expect(at(50).urgent).toBe(true);
    expect(at(55).phase.key).toBe('execute_call');
    expect(clockView(initialClock(), T0).urgent).toBe(false);
  });

  it('clamps at 0 and reports done', () => {
    const v = at(75);
    expect(v.remainingMs).toBe(0);
    expect(v.status).toBe('done');
    expect(v.clock).toBe('0:00');
    expect(v.tenths).toBe('0.0s');
    expect(isRunning(startClock(initialClock(), T0), T0 + 61_000)).toBe(false);
  });

  it('pauses, resumes and resets without drift', () => {
    let s = startClock(initialClock(), T0);
    s = pauseClock(s, T0 + 20_000);
    expect(clockView(s, T0 + 99_000).status).toBe('paused');
    expect(remainingAt(s, T0 + 99_000)).toBe(40_000);
    s = toggleClock(s, T0 + 100_000);
    expect(remainingAt(s, T0 + 105_000)).toBe(35_000);
    s = toggleClock(s, T0 + 105_000);
    expect(s.startedAt).toBeNull();
    expect(resetClock()).toEqual(initialClock());
    expect(clockView(resetClock(), T0).status).toBe('idle');
  });

  it('restarts a finished clock from the full 60s', () => {
    const done = startClock(initialClock(), T0);
    const again = startClock(done, T0 + 70_000);
    expect(remainingAt(again, T0 + 70_000)).toBe(TIMEOUT_MS);
  });
});

describe('timeout clock formatting', () => {
  it('formats 0:60 .. 0:00', () => {
    expect(formatClock(60_000)).toBe('0:60');
    expect(formatClock(59_001)).toBe('0:60');
    expect(formatClock(59_000)).toBe('0:59');
    expect(formatClock(9_500)).toBe('0:10');
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-500)).toBe('0:00');
    expect(formatClock(90_000)).toBe('0:60');
    expect(formatClock(Number.NaN)).toBe('0:00');
  });

  it('formats tenths 60.0s .. 0.0s', () => {
    expect(formatTenths(60_000)).toBe('60.0s');
    expect(formatTenths(42_340)).toBe('42.4s');
    expect(formatTenths(50)).toBe('0.1s');
    expect(formatTenths(0)).toBe('0.0s');
  });
});
