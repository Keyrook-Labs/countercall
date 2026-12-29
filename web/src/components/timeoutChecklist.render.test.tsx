import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { callRecord, type CalledCallout } from '../lib/calloutLog';
import { buildCadence, type CadenceLine } from '../lib/timeoutCadence';
import { clockView, initialClock, startClock, type TimeoutPhaseKey } from '../lib/timeoutClock';
import { buildPresetRoutes } from '../presets';
import { TimeoutClock } from './TimeoutClock';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORT = BUNDLE.reports[reportKey('SYN-AUR', 'lotus', 'defender')];
const CADENCE = buildCadence(REPORT, 'full_buy', buildPresetRoutes(REPORT), 18);
const VIEW = clockView(startClock(initialClock(), 0), 18_000);

const clock = (called: CalledCallout[], cadence: Record<TimeoutPhaseKey, CadenceLine> = CADENCE) => {
  const noop = () => undefined;
  return renderToStaticMarkup(
    <TimeoutClock
      view={VIEW}
      cadence={cadence}
      onToggle={noop}
      onReset={noop}
      focusCallout={null}
      onFocus={noop}
      called={called}
      onToggleCalled={noop}
      onClearCalled={noop}
    />
  );
};
const boxes = (html: string) => [...html.matchAll(/role="checkbox" aria-checked="(true|false)"/g)].map((m) => m[1]);
const text = (html: string) => html.replace(/<[^>]*>/g, '');

describe('60s timeout check-off list', () => {
  it('offers three unticked callouts before anything is said', () => {
    const html = clock([]);
    expect(boxes(html)).toEqual(['false', 'false', 'false']);
    expect(text(html)).toContain('Call checklist · 0 of 3 called');
    expect(html).not.toContain('Clear checks');
    expect(html).not.toContain('tcue-stamp');
  });

  it('ticks a said callout and stamps it with the time left', () => {
    const html = clock([callRecord(CADENCE.utility_counter, 'Full buy', VIEW)]);
    expect(boxes(html)).toEqual(['false', 'true', 'false']);
    expect(text(html)).toContain('Call checklist · 1 of 3 called');
    expect(text(html)).toContain('UTILITY COUNTERCalled at 0:42 left');
    expect(html).toContain('Clear checks');
  });

  it('leaves a changed line unticked and counts the earlier call as kept in the notes', () => {
    const earlier = { ...callRecord(CADENCE.op_alert, 'Eco', VIEW), headline: 'An earlier line' };
    const html = clock([earlier]);
    expect(boxes(html)).toEqual(['false', 'false', 'false']);
    expect(text(html)).toContain('0 of 3 called · 1 more in the notes');
    expect(html).toContain('Clear checks');
  });

  it('cannot tick a phase that has no call', () => {
    const html = clock([], buildCadence({ ...REPORT, pairedUtilitySyncs: [] }, 'full_buy', [], 18));
    expect(text(html)).toContain('0 of 1 called');
    const disabled = [...html.matchAll(/<button[^>]*role="checkbox"[^>]*>/g)].map((m) => m[0].includes('disabled'));
    expect(disabled).toEqual([false, true, true]);
  });
});
