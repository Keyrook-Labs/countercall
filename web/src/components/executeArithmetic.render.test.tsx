/** What the Execute Lab prints: the score arithmetic, with perch distance and aim-wedge crossings itemised. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { evaluateExecutePlanClient, reportKey, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { compareRoutes, type Route } from '../lib/routeCompare';
import { buildPresetRoutes } from '../presets';
import type { OperatorSpot, TeamMapReport } from '../types';
import { ExecutePanel } from './ExecutePanel';
import { RouteCompare } from './RouteCompare';

const BUNDLE = syntheticBundle as unknown as SyntheticBundle;
const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]*>/g, '');

const panel = (report: TeamMapReport, waypoints: Route, pace: number) =>
  renderToStaticMarkup(
    <ExecutePanel
      report={report}
      presets={[]}
      previews={[]}
      onApplyPreset={noop}
      waypoints={waypoints}
      onSetWaypoints={noop}
      pace={pace}
      onPace={noop}
      result={evaluateExecutePlanClient(report, waypoints, pace)}
      pending={false}
      sim={{ t: null, playing: false, speed: 2, setSpeed: noop, toggle: noop, reset: noop }}
      contacts={[]}
      crossing={{ crossed: new Set(), live: new Set() }}
      focusCallout={null}
      onFocus={noop}
      planA={null}
      comparison={null}
      canAlternate={false}
      pickNote={null}
      onPinPlanA={noop}
      onCompareAlternate={noop}
      onSwapPlans={noop}
      onClearPlanA={noop}
    />
  );

const card = (report: TeamMapReport, a: Route, b: Route) =>
  renderToStaticMarkup(
    <RouteCompare
      planA={{ label: 'A', waypoints: a, pace: 18, scope: 'x' }}
      comparison={compareRoutes(report, { label: 'A', waypoints: a, pace: 18 }, { label: 'B', waypoints: b, pace: 18 })}
      canPin
      canAlternate
      onPin={noop}
      onAlternate={noop}
      onSwap={noop}
      onClear={noop}
    />
  );

/** A perch whose recorded aim runs `du` along the map's horizontal axis. */
const perch = (callout: string, u: number, v: number, du: number): OperatorSpot => ({
  callout,
  x: 0,
  y: 0,
  u,
  v,
  radiusCm: 100,
  count: 4,
  share: 0.5,
  seriesCount: 2,
  medianT: 14,
  p25T: 12,
  p75T: 16,
  sightline: { du, dv: 0, halfAngleDeg: 10, n: 3, total: 3, kills: 1, casts: 2, seriesCount: 2 },
});

// The route runs up u = 0.6: inside both wedges, 30% of the map from the first perch and 5% from the second.
const WEDGES: TeamMapReport = {
  ...BUNDLE.reports[reportKey('SYN-AUR', 'lotus', 'defender')],
  operatorSpots: [perch('Far Perch', 0.3, 0.5, 0.3), perch('Near Perch', 0.65, 0.3, -0.2)],
  pairedUtilitySyncs: [],
  utilitySpots: [],
};
const ROUTE: Route = [
  [0.6, 0.9],
  [0.6, 0.1],
];
const AWAY: Route = [
  [0.95, 0.9],
  [0.95, 0.1],
];

describe('execute score arithmetic', () => {
  it('names the floor when a high-hazard preset passes it, and the printed penalties add up to it', () => {
    const report = BUNDLE.reports[reportKey('SYN-GC', 'haven', 'defender')];
    const route = buildPresetRoutes(report).find((p) => p.label === 'A Long')!;
    const { hazards } = evaluateExecutePlanClient(report, route.waypoints, route.pace);
    const total = hazards.reduce((sum, h) => sum + h.penalty, 0);
    expect(total).toBeGreaterThan(95);
    const html = panel(report, route.waypoints, route.pace);
    expect(html).toContain(`<code class="formula num">max(5, 100 − ${total}) = 5 (floor 5)</code>`);
    expect(text(html)).toContain(`Penalties ${hazards.map((h) => h.penalty).join(' + ')} = ${total}`);
    const compared = card(report, route.waypoints, AWAY);
    expect(compared).toContain(`safety max(5, 100 − ${total}) = 5 (floor 5)`);
    expect(compared).toContain('Safety stops at 5, so the delta is smaller than the change in penalty points.');
  });

  it('itemises each aim wedge the route crosses as its own penalty, on top of any perch zone', () => {
    const body = text(panel(WEDGES, ROUTE, 18));
    expect(body).toContain('Safety score100 − 44 = 56');
    expect(body).toContain('Penalties 24 + 10 + 10 = 44');
    expect(body).toContain('Aim wedge crossing: OP #1 at Far Perch (3/3 recorded aims)');
    expect(body).toContain('30.0% map-width from the perch, outside the 14.5% zone');
    expect(body).toContain('Aim wedge crossing: OP #2 at Near Perch (3/3 recorded aims)');
    expect(body).toContain('on top of its perch zone');
    expect(body).toContain('95% CI 44–100%');

    const compared = card(WEDGES, ROUTE, AWAY);
    expect(text(compared)).toContain('Penalty points: Op 44 → 0 (aim wedges 20 → 0)');
    expect(text(compared)).toContain('Far Perch aim wedge avoided +10');
    expect(compared).toContain('safety 100 − 44 = 56');
    expect(compared).toContain('safety 100 − 0 = 100');
    expect(compared).not.toContain('Safety stops at 5');
  });
});
