import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { compareRoutes, type PinnedPlan, type Route, type RouteComparison } from '../lib/routeCompare';
import { buildPresetRoutes } from '../presets';
import { RouteCompare } from './RouteCompare';
import { TacticalMap } from './TacticalMap';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const REPORT = BUNDLE.reports[reportKey('SYN-AUR', 'lotus', 'defender')];
const PRESETS = buildPresetRoutes(REPORT);
const [probe, standard] = [PRESETS.find((p) => p.tempo === 'probe')!, PRESETS.find((p) => p.tempo === 'default')!];

const map = (waypoints: Route, ghostRoute: Route | null, executeMode = true) =>
  renderToStaticMarkup(
    <TacticalMap
      mapKey={REPORT.map.key}
      mapName={REPORT.map.name}
      callouts={REPORT.map.callouts}
      operatorSpots={REPORT.operatorSpots}
      pairedSyncs={REPORT.pairedUtilitySyncs}
      utilitySpots={REPORT.utilitySpots}
      executeMode={executeMode}
      waypoints={waypoints}
      ghostRoute={ghostRoute}
    />
  );

const card = (planA: PinnedPlan | null, comparison: RouteComparison | null, pickNote?: string) => {
  const noop = () => undefined;
  return renderToStaticMarkup(
    <RouteCompare
      planA={planA}
      comparison={comparison}
      canPin
      canAlternate
      pickNote={pickNote}
      onPin={noop}
      onAlternate={noop}
      onSwap={noop}
      onClear={noop}
    />
  );
};

describe('Plan A ghost route on the tactical map', () => {
  it('draws Plan A under the live route and tags both', () => {
    const html = map(standard.waypoints, probe.waypoints);
    expect(html).toContain('class="plan-a-line"');
    expect(html.indexOf('class="plan-a"')).toBeLessThan(html.indexOf('class="route"'));
    expect(html).toContain('>PLAN A</text>');
    expect(html).toContain('>PLAN B</text>');
    expect(html).toContain('Plan A, pinned');
  });

  it('uses one tag while both plans are the same route, and keeps Plan A when Plan B is cleared', () => {
    expect(map(probe.waypoints, probe.waypoints)).toContain('>PLAN A = B</text>');
    const cleared = map([], probe.waypoints);
    expect(cleared).toContain('>PLAN A</text>');
    expect(cleared).not.toContain('PLAN B');
  });

  it('draws nothing without a pinned plan or outside the Execute Lab', () => {
    for (const html of [map(standard.waypoints, null), map(standard.waypoints, probe.waypoints, false)]) {
      expect(html).not.toContain('plan-a');
      expect(html).not.toContain('PLAN A');
    }
  });
});

describe('compare card', () => {
  it('offers pinning and the one-click comparison before anything is pinned', () => {
    const html = card(null, null);
    expect(html).toContain('Pin as Plan A');
    expect(html).toContain('Compare Default vs Alternate');
    expect(html).not.toContain('Clear Plan A');
  });

  it('shows the delta, both plans and the swap, alternate and clear actions', () => {
    const result = compareRoutes(REPORT, probe, standard);
    const html = card({ ...probe, scope: 'x' }, result);
    expect(result.tone).toBe('safer');
    expect(html).toContain('class="abx is-safer"');
    expect(html).toContain(`aria-label="${result.deltaLabel}"`);
    for (const text of ['Plan A', 'Plan B', 'Swap A ↔ B', 'Compare Alternate', 'Clear Plan A']) expect(html).toContain(text);
    expect(html).not.toContain('Pin as Plan A');
  });

  it('says why the one-click pick chose its routes, only when given a reason', () => {
    const result = compareRoutes(REPORT, probe, standard);
    expect(card({ ...probe, scope: 'x' }, result, 'Auto-pick: reason.')).toContain('abx-pick">Auto-pick: reason.</p>');
    expect(card({ ...probe, scope: 'x' }, result)).not.toContain('abx-pick');
  });
});
