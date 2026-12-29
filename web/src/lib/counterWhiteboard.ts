import { evaluateExecutePlanClient, opCounterContacts } from '../api';
import type { CounterKind, CounterUtility, StressTestResult, TeamMapReport } from '../types';
import { COUNTER_LIMIT, counterTime, type Pt } from './sightline';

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
