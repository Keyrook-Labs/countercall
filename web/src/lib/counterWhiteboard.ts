import { evaluateExecutePlanClient, opCounterContacts, SAFETY_FLOOR } from '../api';
import type { CounterKind, CounterUtility, StressTestResult, TeamMapReport } from '../types';
import type { ExecuteCueLine, TimeoutExecuteBrief } from './timeoutExecuteHandoff';
import { COUNTER_LABEL, COUNTER_LIMIT, counterTime, type Pt } from './sightline';

export type { TimeoutExecuteBrief } from './timeoutExecuteHandoff';

/** Reference purchase costs per placed counter-utility. */
export const COUNTER_COST_CREDITS: Readonly<Record<CounterKind, number>> = Object.freeze({ smoke: 200, flash: 250 });

export interface CounterEconomy {
  smokeCount: number;
  flashCount: number;
  totalCostCredits: number;
  safetyDelta: number;
  safetyPer100Cr: number | null;
}

export function computeCounterEconomy(
  counters: readonly Pick<CounterUtility, 'kind'>[], baselineSafety: number, mitigatedSafety: number,
): CounterEconomy {
  const smokeCount = counters.filter((c) => c.kind === 'smoke').length;
  const flashCount = counters.filter((c) => c.kind === 'flash').length;
  const totalCostCredits = smokeCount * COUNTER_COST_CREDITS.smoke + flashCount * COUNTER_COST_CREDITS.flash;
  const safetyDelta = mitigatedSafety - baselineSafety;
  const safetyPer100Cr = totalCostCredits === 0 ? null : Number((safetyDelta * 100 / totalCostCredits).toFixed(1)) || 0;
  return { smokeCount, flashCount, totalCostCredits, safetyDelta, safetyPer100Cr };
}

const tenth = (seconds: number) => Number(seconds.toFixed(1));
export const executeTime = (seconds: number) => `T+${tenth(seconds)}s`;

/** The scorer ranks hazards by raw penalty, so the same capped set gives the unmitigated score. */
export function scoredCounterEconomy(result: StressTestResult): CounterEconomy {
  const { mitigation } = result;
  const safety = result.safetyScore ?? Math.max(0, 100 - (result.exposureIndex ?? 0));
  const baseline = mitigation ? Math.max(SAFETY_FLOOR, 100 - mitigation.rawPenalty) : safety;
  return computeCounterEconomy(mitigation?.counters ?? [], baseline, safety);
}

/** Compile the scored whiteboard into chronological cues and a one-line headset call. */
export function buildTimeoutExecuteBrief(input: {
  report: TeamMapReport;
  routeLabel: string;
  paceSec: number;
  result: StressTestResult;
  planADelta?: number | null;
}): TimeoutExecuteBrief {
  const { report, routeLabel, paceSec, result, planADelta = null } = input;
  const mitigation = result.mitigation;
  const cues: ExecuteCueLine[] = [...(mitigation?.counters ?? [])]
    .sort((a, b) => a.startSec - b.startSec)
    .map((c) => {
      const callout = report.operatorSpots[c.perchIndex]?.callout ?? `OP #${c.perchIndex + 1}`;
      const detail = c.kind === 'smoke'
        ? (c.blocksLine ? `blocks LoS (${c.wedgeCredit}w + ${c.zoneCredit}z)` : 'off sightline')
        : (c.wedgeCredit > 0 ? `flashes crossing (−${c.wedgeCredit}w)` : 'outside crossing');
      return {
        kind: c.kind,
        callout,
        startSec: tenth(c.startSec),
        endSec: tenth(c.endSec),
        credit: c.wedgeCredit + c.zoneCredit,
        summary: `${executeTime(c.startSec)} ${COUNTER_LABEL[c.kind]} ${callout} · ${detail}`,
      };
    });

  const exposureIndex = result.exposureIndex ?? 0;
  const safetyScore = result.safetyScore ?? Math.max(0, 100 - exposureIndex);
  const economy = scoredCounterEconomy(result);
  const rawPenalty = mitigation?.rawPenalty ?? null;
  const credit = mitigation?.credit ?? 0;
  const finalPenalty = mitigation?.finalPenalty ?? null;
  const cueScript = cues.map((c) => `${executeTime(c.startSec)} ${c.kind === 'smoke' ? 'Smoke' : 'Flash'} ${c.callout}`);
  const hitTime = executeTime(paceSec);
  const sequence = [...cueScript, `Hit ${hitTime}`].join(' → ');
  const math = mitigation ? `${rawPenalty} raw − ${credit} credit = ${finalPenalty} net` : `safety ${safetyScore}`;
  const delta = planADelta !== null && planADelta !== 0
    ? ` (${planADelta > 0 ? `+${planADelta} safer` : `${Math.abs(planADelta)} riskier`} vs Plan A)`
    : '';
  const cost = economy.totalCostCredits > 0 ? ` · ${economy.totalCostCredits} cr` : '';

  return {
    teamId: report.team.teamId,
    mapKey: report.map.key,
    mapName: report.map.name,
    side: report.side,
    routeLabel,
    paceSec: tenth(paceSec),
    safetyScore,
    exposureIndex,
    rawPenalty,
    credit,
    finalPenalty,
    planADelta,
    economy,
    cues,
    commsLine: `[${report.map.name.toUpperCase()} · ${routeLabel} ${hitTime}] ${sequence} · ${math}${delta}${cost}`,
  };
}

export function planCounter(
  report: TeamMapReport, route: Pt[], pace: number, kind: CounterKind, perchIndex: number, spot?: Pt,
): CounterUtility | null {
  const op = report.operatorSpots[perchIndex];
  const { crossing, zone } = opCounterContacts(route, op, pace);
  const contact = crossing ?? (kind === 'smoke' ? zone : null);
  if (!contact) return null;
  const [u, v] = spot ?? (kind === 'smoke'
    ? [(op.u + contact.point[0]) / 2, (op.v + contact.point[1]) / 2]
    : contact.point);
  const startSec = counterTime(Math.max(0, contact.sec - (kind === 'smoke' ? 3 : 1)));
  return { kind, perchIndex, u, v, startSec };
}

/** A free placement targets the nearest crossing or perch corridor. Array order breaks ties. */
export function placeOnMap(report: TeamMapReport, route: Pt[], pace: number, kind: CounterKind, spot: Pt): CounterUtility | null {
  let best: CounterUtility | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < report.operatorSpots.length; i++) {
    const anchor = planCounter(report, route, pace, kind, i);
    if (!anchor) continue;
    // A smoke can also be placed anywhere along the perch-to-crossing segment.
    const op = report.operatorSpots[i];
    const dx = (anchor.u - op.u) * 2;
    const dy = (anchor.v - op.v) * 2;
    const len2 = dx * dx + dy * dy;
    const t = kind === 'smoke' && len2 > 0
      ? Math.max(0, Math.min(1, ((spot[0] - op.u) * dx + (spot[1] - op.v) * dy) / len2))
      : 0.5;
    const u = kind === 'smoke' ? op.u + dx * t : anchor.u;
    const v = kind === 'smoke' ? op.v + dy * t : anchor.v;
    const distance = Math.hypot(spot[0] - u, spot[1] - v);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { ...anchor, u: spot[0], v: spot[1] };
    }
  }
  return best;
}

/** Try the highest remaining scored wedge first, with a flash fallback for a crossing at the apex. */
export function suggestCounter(
  report: TeamMapReport, route: Pt[], pace: number, counters: CounterUtility[], result: StressTestResult,
): CounterUtility | null {
  if (counters.length >= COUNTER_LIMIT) return null;
  const wedges = result.hazards.filter((h) => h.kind === 'OP_SIGHTLINE' && h.penalty > 0).sort((a, b) => b.penalty - a.penalty);
  for (const hazard of wedges) {
    const i = report.operatorSpots.findIndex((op, index) =>
      op.u === hazard.u && op.v === hazard.v && hazard.title.startsWith(`Aim wedge crossing: OP #${index + 1} at `));
    if (i < 0) continue;
    for (const kind of ['smoke', 'flash'] as const) {
      if (counters.some((c) => c.kind === kind && c.perchIndex === i)) continue;
      const placement = planCounter(report, route, pace, kind, i);
      if (!placement) continue;
      const scored = evaluateExecutePlanClient(report, route, pace, [...counters, placement]);
      if ((scored.mitigation?.counters.at(-1)?.wedgeCredit ?? 0) > 0) return placement;
    }
  }
  return null;
}
