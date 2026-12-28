import { describe, expect, it } from 'vitest';
import type { SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { buildPresetRoutes } from '../presets';
import type { TeamMapReport } from '../types';
import { convexHull, gridRef, siteZones } from './mapTable';

const REPORTS = Object.values((syntheticBundle as unknown as SyntheticBundle).reports) as TeamMapReport[];

describe('tactical table helpers', () => {
  it('names A–H / 1–8 cells and clamps the far edge', () => {
    expect([gridRef(0, 0), gridRef(0.5, 0.5), gridRef(1, 1), gridRef(-1, 2)]).toEqual(['A1', 'E5', 'H8', 'A8']);
  });

  it('wraps site callouts in a convex hull', () => {
    const hull = convexHull([
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0.5, 0.5],
    ]);
    expect(hull).toHaveLength(4);
    expect(hull).not.toContainEqual([0.5, 0.5]);
  });

  it('builds one zone per site on every demo map', () => {
    for (const r of REPORTS) {
      const zones = siteZones(r.map.callouts);
      expect(zones.map((z) => z.site)).toEqual(r.map.callouts.filter((c) => c.region === 'Site').map((c) => c.superRegion).sort());
      for (const z of zones) expect(z.hull.length).toBeGreaterThan(0);
    }
  });
});

describe('preset executes', () => {
  it('offers valid, uniquely identified routes with a default tempo on every demo map', () => {
    for (const r of REPORTS) {
      const presets = buildPresetRoutes(r);
      expect(presets.length).toBeGreaterThanOrEqual(3);
      expect(new Set(presets.map((p) => p.id)).size).toBe(presets.length);
      expect(presets.some((p) => p.tempo === 'default')).toBe(true);
      for (const p of presets) {
        expect(p.waypoints.length).toBeGreaterThanOrEqual(2);
        expect(p.waypoints.length).toBeLessThanOrEqual(8);
        expect(p.pace).toBeGreaterThanOrEqual(3);
        expect(p.pace).toBeLessThanOrEqual(90);
        expect(p.label).not.toContain('T+');
        for (const [u, v] of p.waypoints) expect(u >= 0 && u <= 1 && v >= 0 && v <= 1).toBe(true);
      }
    }
  });
});
