import type { MapCallout, TeamMapReport } from './types';

export type Tempo = 'fast' | 'default' | 'late' | 'probe';

export interface PresetRoute {
  id: string;
  /** Route only. The tempo and pace are separate so the timeout call can rescore at any pace. */
  label: string;
  tempo: Tempo;
  /** Seconds after round start at which the squad reaches the last waypoint. */
  pace: number;
  waypoints: [number, number][];
}

export const TEMPO_LABEL: Record<Tempo, string> = { fast: 'Fast hit', default: 'Default', late: 'Late hit', probe: 'Probe' };
const TEMPO_PACE: Record<Tempo, number> = { fast: 14, default: 18, late: 22, probe: 18 };
/** Hit pace on a map side before any route is applied. */
export const DEFAULT_PACE = TEMPO_PACE.default;
const SITE_TEMPOS: Tempo[] = ['fast', 'default', 'late'];

/** Approach lanes into a site, best first. */
const LANES = ['main', 'long', 'short', 'pillars', 'ramp', 'garden', 'link', 'tree', 'rubble'];
/** Mid callouts an attacker can route through, best first. */
const MIDS = ['courtyard', 'link', 'top', 'doors', 'connector', 'plaza', 'mail', 'market'];

const r4 = (x: number) => Number(x.toFixed(4));
const pt = (c: MapCallout): [number, number] => [r4(c.u), r4(c.v)];

/** Prefer a named approach through the callout, then the probe through the recorded perch. */
export function presetForCallout(report: TeamMapReport, presets: PresetRoute[], callout: string): PresetRoute | undefined {
  const mapCallout = report.map.callouts.find((c) => c.label === callout);
  const lane = mapCallout && pt(mapCallout);
  return (lane && presets.find((preset) => preset.tempo !== 'probe' &&
    preset.waypoints.slice(1).some(([u, v]) => u === lane[0] && v === lane[1]))) ??
    (report.operatorSpots[0]?.callout === callout ? presets.find((preset) => preset.tempo === 'probe') : undefined);
}

function firstOf(callouts: MapCallout[], superRegion: string, regions: string[]): MapCallout | null {
  const sr = superRegion.toLowerCase();
  for (const region of regions) {
    const hit = callouts.find((c) => c.superRegion.toLowerCase() === sr && c.region.toLowerCase() === region);
    if (hit) return hit;
  }
  return null;
}

/**
 * Suggested attacker routes built from the map's callout table: spawn → lobby → lane → site.
 * They are straight lines between callouts, a starting point to drag into the real call.
 */
export function buildPresetRoutes(report: TeamMapReport): PresetRoute[] {
  const callouts = report.map.callouts;
  const atkSpawn =
    callouts.find((c) => /attacker/i.test(c.label) && /spawn/i.test(c.region)) ??
    callouts.find((c) => /attacker/i.test(c.superRegion));
  const start: [number, number] = atkSpawn ? pt(atkSpawn) : [0.5, 0.86];

  const sites = callouts
    .filter((c) => c.region.toLowerCase() === 'site')
    .sort((a, b) => a.superRegion.localeCompare(b.superRegion));

  const route = (id: string, label: string, tempo: Tempo, via: (MapCallout | null)[], site: MapCallout): PresetRoute => ({
    id,
    label,
    tempo,
    pace: TEMPO_PACE[tempo],
    waypoints: [start, ...via.filter((c): c is MapCallout => !!c).map(pt), pt(site)],
  });

  const mid = firstOf(callouts, 'Mid', MIDS);
  const presets: PresetRoute[] = sites.slice(0, 3).map((site, i) => {
    const sr = site.superRegion;
    const lobby = firstOf(callouts, sr, ['lobby']);
    const lane = firstOf(callouts, sr, LANES);
    // A site with no lobby or lane callout of its own (Haven B) is approached through mid.
    const throughMid = !lobby && !lane ? mid : null;
    const label = lane ? `${sr} ${lane.region}` : throughMid ? `Mid → ${sr}` : `${sr} direct`;
    return route(`exec-${sr}`, label, SITE_TEMPOS[i], [throughMid, lobby, lane], site);
  });

  // Two-site maps get a third look: through mid into the second site.
  if (sites.length === 2 && mid) {
    presets.push(route('exec-mid', `Mid → ${sites[1].superRegion}`, 'late', [mid], sites[1]));
  }

  const op0 = report.operatorSpots[0];
  if (op0 && sites.length > 0) {
    const target = sites.reduce((best, s) =>
      Math.hypot(s.u - op0.u, s.v - op0.v) < Math.hypot(best.u - op0.u, best.v - op0.v) ? s : best
    );
    presets.push({
      id: 'probe-op1',
      label: `Through Op #1`,
      tempo: 'probe',
      pace: TEMPO_PACE.probe,
      waypoints: [start, [r4(op0.u), r4(op0.v)], pt(target)],
    });
  }
  return presets.slice(0, 4);
}
