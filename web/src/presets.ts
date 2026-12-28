import type { TeamMapReport } from './types';

export interface PresetRoute {
  id: string;
  label: string;
  waypoints: [number, number][];
}

const r4 = (x: number) => Number(x.toFixed(4));

/** Suggested attacker routes built from the map's callout table: spawn → lane → site. */
export function buildPresetRoutes(report: TeamMapReport): PresetRoute[] {
  const callouts = report.map.callouts;
  const atkSpawn =
    callouts.find((c) => /attacker/i.test(c.label) && /spawn/i.test(c.region)) ??
    callouts.find((c) => /attacker/i.test(c.superRegion));
  const start: [number, number] = atkSpawn ? [r4(atkSpawn.u), r4(atkSpawn.v)] : [0.5, 0.86];

  const sites = callouts
    .filter((c) => c.region.toLowerCase() === 'site')
    .sort((a, b) => a.superRegion.localeCompare(b.superRegion));

  const presets: PresetRoute[] = sites.map((site) => {
    const sr = site.superRegion.toLowerCase();
    const lane =
      callouts.find(
        (c) => c.superRegion.toLowerCase() === sr && /(main|long|lobby|short|garden|rubble|tree|arcade)/i.test(c.region)
      ) ?? null;
    const mid: [number, number] = lane ? [r4(lane.u), r4(lane.v)] : [r4((start[0] + site.u) / 2), r4((start[1] + site.v) / 2)];
    return { id: `exec-${site.superRegion}`, label: `${site.superRegion} execute`, waypoints: [start, mid, [r4(site.u), r4(site.v)]] };
  });

  const op0 = report.operatorSpots[0];
  if (op0 && sites.length > 0) {
    const target = sites.reduce((best, s) =>
      Math.hypot(s.u - op0.u, s.v - op0.v) < Math.hypot(best.u - op0.u, best.v - op0.v) ? s : best
    );
    presets.push({
      id: 'probe-op1',
      label: `Through Op #1 (${op0.callout})`,
      waypoints: [start, [r4(op0.u), r4(op0.v)], [r4(target.u), r4(target.v)]],
    });
  }
  return presets.slice(0, 4);
}
