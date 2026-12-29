import { describe, expect, it } from 'vitest';
import { evaluateExecutePlanClient, type SyntheticBundle } from '../api';
import syntheticBundle from '../data/synthetic-bundle.json';
import { buildPresetRoutes } from '../presets';
import type { TeamMapReport } from '../types';
import { buildCadence } from './timeoutCadence';

const REPORTS = Object.values((syntheticBundle as unknown as SyntheticBundle).reports) as TeamMapReport[];

describe('timeout cadence lines', () => {
  it('builds all 3 phases with evidence for every synthetic report', () => {
    for (const r of REPORTS) {
      const c = buildCadence(r, 'full_buy', buildPresetRoutes(r), 18);
      expect(Object.keys(c)).toEqual(['op_alert', 'utility_counter', 'execute_call']);
      if (!c.op_alert.empty) expect(c.op_alert.detail).toMatch(/n=\d+/);
      if (!c.utility_counter.empty) expect(c.utility_counter.detail).toMatch(/n=\d+/);
      if (!c.execute_call.empty) expect(c.execute_call.detail).toContain('heuristic');
    }
  });

  it('picks the lowest-exposure preset route', () => {
    const r = REPORTS.find((x) => buildPresetRoutes(x).length > 1)!;
    const presets = buildPresetRoutes(r);
    const c = buildCadence(r, 'all', presets, 18);
    const minExposure = Math.min(...presets.map((p) => evaluateExecutePlanClient(r, p.waypoints, 18).exposureIndex ?? 999));
    expect(c.execute_call.detail).toContain(`Exposure ${minExposure}/100`);
    expect(c.execute_call.headline).toContain('on 18s');
  });

  it('attaches sample, Wilson CI and walk-forward to every callable line for the notes', () => {
    for (const r of REPORTS) {
      const c = buildCadence(r, 'full_buy', buildPresetRoutes(r), 18);
      for (const line of Object.values(c)) {
        if (line.empty) {
          expect(line.evidence).toBe('');
          continue;
        }
        expect(line.evidence, line.headline).toMatch(/n=\d+|\d+\/\d+ /);
        expect(line.evidence, line.headline).toContain('walk-forward');
        expect(line.evidence).not.toMatch(/undefined|NaN|\bnull\b/);
      }
      if (!c.op_alert.empty) expect(c.op_alert.evidence).toContain('95% CI');
      if (!c.utility_counter.empty) expect(c.utility_counter.evidence).toMatch(/paired \d+\/\d+ .* rds \(CI /);
      if (c.execute_call.callout) expect(c.execute_call.evidence).toContain('CI ');
    }
  });

  it('degrades honestly for unknown buckets and empty utility', () => {
    const r = { ...REPORTS[0], pairedUtilitySyncs: [] };
    const c = buildCadence(r, 'not_a_bucket', [], 18);
    expect(c.op_alert.empty).toBe(true);
    expect(c.utility_counter.empty).toBe(true);
    expect(c.execute_call.empty).toBe(true);
  });
});
