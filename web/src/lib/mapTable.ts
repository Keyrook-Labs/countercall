/** Tactical table helpers: A–H / 1–8 grid references and site zones built from the callout table. */
import type { MapCallout } from '../types';
import type { Pt } from './sightline';

export const GRID_COLUMNS = 'ABCDEFGH';
export const GRID_ROWS = '12345678';

export function gridRef(u: number, v: number): string {
  const cell = (x: number) => Math.max(0, Math.min(7, Math.floor(x * 8)));
  return `${GRID_COLUMNS[cell(u)]}${GRID_ROWS[cell(v)]}`;
}

/** Convex hull (monotone chain). Returns the input for one or two points. */
export function convexHull(points: Pt[]): Pt[] {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

export interface SiteZone {
  site: string;
  /** Position of the site callout itself, where the beacon sits. */
  beacon: Pt;
  /** Hull around every callout of that site's super region. */
  hull: Pt[];
}

export function siteZones(callouts: MapCallout[]): SiteZone[] {
  return callouts
    .filter((c) => c.region.toLowerCase() === 'site')
    .sort((a, b) => a.superRegion.localeCompare(b.superRegion))
    .map((site) => ({
      site: site.superRegion,
      beacon: [site.u, site.v] as Pt,
      hull: convexHull(callouts.filter((c) => c.superRegion === site.superRegion).map((c) => [c.u, c.v] as Pt)),
    }));
}
