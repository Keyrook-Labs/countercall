import { describe, expect, it } from 'vitest';
import { reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { buildPresetRoutes } from '../presets';
import { calledIn, calledStamp, callRecord, clearCalled, findCalled, phaseLabel, stampWhen, toggleCalled, type CalloutLog } from './calloutLog';
import { buildCadence } from './timeoutCadence';
import { clockView, initialClock, pauseClock, startClock } from './timeoutClock';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORT = BUNDLE.reports[reportKey('SYN-AUR', 'lotus', 'defender')];
const PRESETS = buildPresetRoutes(REPORT);
const cadenceFor = (bucket: string, pace = 18) => buildCadence(REPORT, bucket, PRESETS, pace);

const T0 = 1_000_000;
/** The clock `elapsedSec` after it was started. */
const running = (elapsedSec: number) => clockView(startClock(initialClock(), T0), T0 + elapsedSec * 1000);

const DEF = reportKey('SYN-AUR', 'lotus', 'defender');
const full = cadenceFor('full_buy');
const opAlert = callRecord(full.op_alert, 'Full buy', running(8));
const utility = callRecord(full.utility_counter, 'Full buy', running(18));

describe('timeout callout check-off', () => {
  it('stamps the time left on the clock when a call is ticked', () => {
    expect(opAlert).toEqual({
      phase: 'op_alert',
      headline: full.op_alert.headline,
      evidence: full.op_alert.evidence,
      situation: 'Full buy',
      remainingMs: 52_000,
    });
    expect(calledStamp(opAlert.remainingMs)).toBe('called at 0:52 left');

    const paused = clockView(pauseClock(startClock(initialClock(), T0), T0 + 18_000), T0 + 90_000);
    expect(callRecord(full.op_alert, 'Full buy', paused).remainingMs).toBe(42_000);
    expect(callRecord(full.op_alert, 'Full buy', clockView(initialClock(), T0)).remainingMs).toBeNull();
    expect(callRecord(full.op_alert, 'Full buy', running(75)).remainingMs).toBe(0);
  });

  it('words the stamp for a running, unstarted and finished clock', () => {
    expect([52_000, 60_000, 400, 0, null].map(stampWhen)).toEqual([
      'at 0:52 left',
      'at 0:60 left',
      'at 0:01 left',
      'after 0:00',
      'before start',
    ]);
    expect(calledStamp(null)).toBe('called before start');
    expect(['op_alert', 'utility_counter', 'execute_call'].map((p) => phaseLabel(p as 'op_alert'))).toEqual([
      'OP ALERT',
      'UTILITY COUNTER',
      'EXECUTE CALL',
    ]);
  });

  it('ticks and unticks, keeping the order the calls were made in', () => {
    let log: CalloutLog = {};
    log = toggleCalled(log, DEF, utility);
    log = toggleCalled(log, DEF, opAlert);
    expect(calledIn(log, DEF)).toEqual([utility, opAlert]);
    expect(findCalled(calledIn(log, DEF), 'op_alert', full.op_alert.headline)).toBe(opAlert);

    log = toggleCalled(log, DEF, callRecord(full.utility_counter, 'Full buy', running(40)));
    expect(calledIn(log, DEF)).toEqual([opAlert]);
    expect(findCalled(calledIn(log, DEF), 'utility_counter', full.utility_counter.headline)).toBeNull();
  });

  it('keeps a separate list for every team, map and side', () => {
    const others = [
      reportKey('SYN-AUR', 'lotus', 'attacker'),
      reportKey('SYN-AUR', 'haven', 'defender'),
      reportKey('SYN-KRN', 'lotus', 'defender'),
    ];
    const log = toggleCalled({}, DEF, opAlert);
    for (const scope of others) expect(calledIn(log, scope)).toEqual([]);
    // Switching away, ticking there and switching back finds the first list as it was.
    const both = toggleCalled(log, others[0], utility);
    expect(calledIn(both, DEF)).toEqual([opAlert]);
    expect(calledIn(both, others[0])).toEqual([utility]);
    // Lower-cased map keys match however the map was named.
    expect(calledIn(both, reportKey('SYN-AUR', 'Lotus', 'defender'))).toEqual([opAlert]);
  });

  it('clears one team, map and side only', () => {
    const other = reportKey('SYN-AUR', 'lotus', 'attacker');
    const log = toggleCalled(toggleCalled({}, DEF, opAlert), other, utility);
    const cleared = clearCalled(log, DEF);
    expect(calledIn(cleared, DEF)).toEqual([]);
    expect(calledIn(cleared, other)).toEqual([utility]);
    expect(calledIn(log, DEF)).toEqual([opAlert]);
  });

  it('identifies a call by its words, so a different line starts unchecked', () => {
    const calls = calledIn(toggleCalled(toggleCalled({}, DEF, opAlert), DEF, utility), DEF);
    const half = cadenceFor('half_force');
    expect(half.op_alert.headline).not.toBe(full.op_alert.headline);
    expect(findCalled(calls, 'op_alert', half.op_alert.headline)).toBeNull();
    // The paired-cast call reads the same on a half buy, so it has already been said.
    expect(half.utility_counter.headline).toBe(full.utility_counter.headline);
    expect(findCalled(calls, 'utility_counter', half.utility_counter.headline)).toBe(utility);
    // After a loss the paired cast is a different one.
    const postLoss = cadenceFor('post_loss').utility_counter;
    expect(postLoss.headline).not.toBe(full.utility_counter.headline);
    expect(findCalled(calls, 'utility_counter', postLoss.headline)).toBeNull();
    // The execute call names the hit pace, so a new pace is a new call.
    expect(cadenceFor('full_buy', 24).execute_call.headline).not.toBe(full.execute_call.headline);
  });
});
