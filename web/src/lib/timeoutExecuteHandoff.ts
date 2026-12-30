import { reportKey } from '../api';
import type { CounterKind, TeamMapReport } from '../types';
import type { CounterEconomy } from './counterWhiteboard';
import { COUNTER_LIMIT } from './sightline';

export interface ExecuteCueLine {
  kind: CounterKind;
  callout: string;
  startSec: number;
  endSec: number;
  credit: number;
  summary: string;
}

export interface TimeoutExecuteBrief {
  teamId: string;
  mapKey: string;
  mapName: string;
  side: TeamMapReport['side'];
  routeLabel: string;
  paceSec: number;
  safetyScore: number;
  exposureIndex: number;
  rawPenalty: number | null;
  credit: number;
  finalPenalty: number | null;
  planADelta: number | null;
  economy: CounterEconomy;
  cues: ExecuteCueLine[];
  commsLine: string;
}

export type ScopedExecuteBrief = TimeoutExecuteBrief & { scope?: string };

export { buildTimeoutExecuteBrief, executeTime, scoredCounterEconomy } from './counterWhiteboard';

export function executeEconomyLabel(economy: CounterEconomy): string {
  const { totalCostCredits, safetyPer100Cr } = economy;
  return `${totalCostCredits} cr` + (safetyPer100Cr === null ? '' :
    ` · ${safetyPer100Cr > 0 ? '+' : ''}${safetyPer100Cr.toFixed(1)} safety/100cr`);
}

/** Map-wide exports use the pin's own side. Timeout and workbench copy also match the open side. */
export function matchingPinnedExecute(
  pin: ScopedExecuteBrief | null | undefined, teamId: string, mapKey: string, side?: TeamMapReport['side'],
): TimeoutExecuteBrief | null {
  if (!pin || (side && side !== pin.side)) return null;
  const key = reportKey(teamId, mapKey, pin.side);
  const pinKey = reportKey(pin.teamId, pin.mapKey, pin.side);
  return key === pinKey && (!pin.scope || pin.scope === key) ? pin : null;
}

const storageKey = (synthetic: boolean) => `countercall:pinned-execute:v1:${synthetic ? 'synthetic' : 'local'}`;
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

export function readPinnedExecute(synthetic: boolean): ScopedExecuteBrief | null {
  try {
    const pin = JSON.parse(window.sessionStorage.getItem(storageKey(synthetic)) ?? 'null') as ScopedExecuteBrief | null;
    if (!pin ||
      ![pin.teamId, pin.mapKey, pin.mapName, pin.routeLabel, pin.commsLine].every((v) => typeof v === 'string') ||
      (pin.side !== 'defender' && pin.side !== 'attacker') ||
      pin.scope !== reportKey(pin.teamId, pin.mapKey, pin.side) ||
      ![pin.paceSec, pin.safetyScore, pin.exposureIndex, pin.credit].every(finite) ||
      ![pin.rawPenalty, pin.finalPenalty, pin.planADelta].every((v) => v === null || finite(v)) ||
      !pin.economy ||
      ![pin.economy.smokeCount, pin.economy.flashCount, pin.economy.totalCostCredits, pin.economy.safetyDelta].every(finite) ||
      !(pin.economy.safetyPer100Cr === null || finite(pin.economy.safetyPer100Cr)) ||
      !Array.isArray(pin.cues) || pin.cues.length > COUNTER_LIMIT ||
      !pin.cues.every((c) => c && (c.kind === 'smoke' || c.kind === 'flash') &&
        typeof c.callout === 'string' && typeof c.summary === 'string' && [c.startSec, c.endSec, c.credit].every(finite))) return null;
    return pin;
  } catch {
    return null;
  }
}

export function storePinnedExecute(synthetic: boolean, pin: ScopedExecuteBrief | null): void {
  try {
    const key = storageKey(synthetic);
    if (pin) window.sessionStorage.setItem(key, JSON.stringify({ ...pin, scope: reportKey(pin.teamId, pin.mapKey, pin.side) }));
    else window.sessionStorage.removeItem(key);
  } catch {
    // The in-memory pin stays available when storage is blocked or full.
  }
}
