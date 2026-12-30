import { describe, expect, it } from 'vitest';
import { mapVetoCue } from './MapPool';
import type { MapPoolEntry, MapPoolSide } from '../types';

function makeEntry(overrides: Partial<MapPoolEntry> = {}): MapPoolEntry {
  const baseSide: MapPoolSide = {
    opRateCI: { rate: 0.14, low: 0.05, high: 0.28, k: 4, n: 28 },
    opRounds: 4,
    rounds: 28,
    topOpCallout: 'A Main',
    reportAvailable: true,
  };
  return {
    map: 'lotus',
    games: 4,
    seriesCount: 4,
    rounds: 56,
    roundWinRate: 0.5,
    defense: baseSide,
    attack: baseSide,
    vs: null,
    ...overrides,
  };
}

describe('mapVetoCue', () => {
  it('flags OP THREAT whenever DEF or ATK Op rate reaches 25%', () => {
    const cue = mapVetoCue(makeEntry({
      defense: {
        opRateCI: { rate: 0.33, low: 0.18, high: 0.5, k: 12, n: 36 },
        opRounds: 12,
        rounds: 36,
        topOpCallout: 'A Root',
        reportAvailable: true,
      },
    }));
    expect(cue.label).toBe('OP THREAT');
    expect(cue.tone).toBe('threat');
    expect(cue.detail).toContain('DEF Op');
  });

  it('flags BAN RISK on high win-rate maps without elevated Op rate', () => {
    const cue = mapVetoCue(makeEntry({ roundWinRate: 0.62 }));
    expect(cue.label).toBe('BAN RISK');
    expect(cue.tone).toBe('warn');
  });

  it('flags TARGET on low win-rate maps and CONTEST in the middle', () => {
    expect(mapVetoCue(makeEntry({ roundWinRate: 0.41 })).label).toBe('TARGET');
    expect(mapVetoCue(makeEntry({ roundWinRate: 0.5 })).label).toBe('CONTEST');
  });
});
