/**
 * Execute Plan A vs Plan B. Both routes are scored by the deterministic stress-test evaluator
 * (golden-pinned to Python); nothing here re-weights a hazard. The delta is Plan B's safety score
 * minus Plan A's, so a positive number means Plan B is less exposed.
 */
import { MAX_SCORED_HAZARDS, closestSegment, collectRouteHazards, evaluateExecutePlanClient, isOpHazard } from '../api';
import { roundsSeen, sniperShare } from '../dossier';
import { ciRange, titleCase, wilson } from '../format';
import type { PresetRoute } from '../presets';
import type { CounterUtility, ExecuteHazard, TeamMapReport } from '../types';
import { pointAt } from './executePlayback';

export type Route = [number, number][];

export interface RoutePlan {
  label: string;
  waypoints: Route;
  /** Seconds after round start at which the squad reaches the last waypoint. */
  pace: number;
  counters?: CounterUtility[];
}

export interface PinnedPlan extends RoutePlan {
  /** reportKey(team, map, side) the route was pinned on. A plan never leaves its scope. */
  scope: string;
  /** Set when the one-click comparison chose this Plan A; any manual pin or swap leaves it off. */
  pick?: FirstPick;
}

export interface RouteScore {
  label: string;
  pace: number;
  points: number;
  safety: number | null;
  exposure: number | null;
  verdictLabel: string;
  formula: string;
  mitigation?: { rawPenalty: number; credit: number; finalPenalty: number };
  /** Hazards counted in the score, and all hazards the route meets. */
  scored: number;
  found: number;
  /** Scored Operator points: perch distance plus aim-wedge crossings. */
  opPenalty: number;
  /** The aim-wedge crossing share of `opPenalty`. */
  wedgePenalty: number;
  utilityPenalty: number;
}

export type HazardChange =
  | 'avoided'
  | 'added'
  | 'lighter'
  | 'heavier'
  | 'same'
  /** Scored on the other plan; still on this route but outside its scored top 8. */
  | 'past_cap_b'
  | 'past_cap_a';

export interface HazardDelta {
  key: string;
  kind: ExecuteHazard['kind'];
  callout: string;
  /** "A Door Op zone", "Cypher Trapwire at B Site". */
  name: string;
  /** Sample and Wilson 95% CI behind the record, e.g. "4/13 Op rds (CI 13–58%)". */
  evidence: string;
  penaltyA: number;
  penaltyB: number;
  /** penaltyA − penaltyB. Positive moves the delta in Plan B's favour. */
  swing: number;
  change: HazardChange;
}

export type DeltaTone = 'safer' | 'riskier' | 'tied' | 'unscored';

export interface RouteComparison {
  a: RouteScore;
  b: RouteScore;
  /** safety(B) − safety(A). Null when either route cannot be scored. */
  delta: number | null;
  tone: DeltaTone;
  /** "+24 safer", "−18 riskier", "0 tied" or "not scored". */
  deltaLabel: string;
  /** One-line coach summary. */
  headline: string;
  /**
   * Evidence for the hazard the headline leads with: its sample, CI and the walk-forward hit rate of
   * that habit. Null when the headline rests on no hazard.
   */
  basis: string | null;
  /** Rounds and series of the map side both routes are scored on. */
  sample: { rounds: number; series: number };
  /** Every hazard scored on either plan, biggest swing first. */
  hazards: HazardDelta[];
  paceShiftSec: number;
  identical: boolean;
  /** A route's penalties exceed 95, so its safety score sits on the floor of 5. */
  floored: boolean;
}

export const CUSTOM_ROUTE_LABEL = 'Custom route';

export function sameRoute(a: Route, b: Route): boolean {
  return a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);
}

export function samePlan(a: RoutePlan, b: RoutePlan): boolean {
  const x = a.counters ?? [];
  const y = b.counters ?? [];
  return a.pace === b.pace && sameRoute(a.waypoints, b.waypoints) && x.length === y.length &&
    x.every((c) => y.some((d) => c.kind === d.kind && c.perchIndex === d.perchIndex && c.u === d.u && c.v === d.v && c.startSec === d.startSec));
}

/** The pinned plan, only while the same team, map and side are open. */
export function scopedPlan(plan: PinnedPlan | null, scope: string): PinnedPlan | null {
  return plan && plan.scope === scope ? plan : null;
}

export function routeLabel(presets: PresetRoute[], waypoints: Route): string {
  return presets.find((p) => sameRoute(p.waypoints, waypoints))?.label ?? CUSTOM_ROUTE_LABEL;
}

/** The next preset after the live route (wrapping) that differs from both the live and pinned routes. */
export function nextAlternate(presets: PresetRoute[], live: Route, pinned: Route | null = null): PresetRoute | null {
  const start = presets.findIndex((p) => sameRoute(p.waypoints, live));
  for (let i = 1; i <= presets.length; i++) {
    const p = presets[(start + i) % presets.length];
    if (!sameRoute(p.waypoints, live) && !(pinned && sameRoute(p.waypoints, pinned))) return p;
  }
  return null;
}

/** Why the one-click comparison chose its two routes. */
export type PickReason = 'safer_preset' | 'live_safest' | 'all_level' | 'unscored';

export interface FirstPick {
  planA: RoutePlan;
  planB: RoutePlan;
  reason: PickReason;
}

/**
 * The one-click comparison while nothing is pinned. Every preset on a different path from the live
 * route is scored at its own pace, and Plan B is the safer side whenever the scores differ:
 *  - a preset is safer than the live route: live is Plan A, the safest preset is Plan B;
 *  - else a preset is more exposed: the most exposed preset is Plan A, live stays as Plan B;
 *  - else (all level, or the side cannot be scored): live is Plan A, the next preset is Plan B.
 * Ties go to the earlier preset card. Null when no preset differs from the live route.
 */
export function pickFirstComparison(report: TeamMapReport, presets: PresetRoute[], live: RoutePlan): FirstPick | null {
  const next = nextAlternate(presets, live.waypoints);
  if (!next) return null;
  const asPlan = ({ label, waypoints, pace }: PresetRoute): RoutePlan => ({ label, waypoints, pace });
  const safetyOf = (p: RoutePlan) => evaluateExecutePlanClient(report, p.waypoints, p.pace, p.counters).safetyScore;
  const liveSafety = safetyOf(live);
  if (liveSafety === null) return { planA: live, planB: asPlan(next), reason: 'unscored' };

  // A side scores every route or none, so the preset scores are numbers here.
  const others = presets
    .filter((p) => !sameRoute(p.waypoints, live.waypoints))
    .map((p) => ({ plan: asPlan(p), safety: safetyOf(p)! }));
  const safest = others.reduce((best, x) => (x.safety > best.safety ? x : best));
  if (safest.safety > liveSafety) return { planA: live, planB: safest.plan, reason: 'safer_preset' };
  const exposed = others.reduce((worst, x) => (x.safety < worst.safety ? x : worst));
  if (exposed.safety < liveSafety) return { planA: exposed.plan, planB: live, reason: 'live_safest' };
  return { planA: live, planB: asPlan(next), reason: 'all_level' };
}

/** One line telling the coach why these two routes are on screen. */
export function pickNote({ planA, planB, reason }: FirstPick): string | null {
  const name = (p: RoutePlan) => (p.label === CUSTOM_ROUTE_LABEL ? 'your custom route' : p.label);
  if (reason === 'safer_preset') return `Auto-pick: ${name(planB)} is the safest of the other preset routes.`;
  if (reason === 'live_safest') return `Auto-pick: no other preset route is safer than ${name(planB)}, so Plan A is the most exposed one.`;
  if (reason === 'all_level') return `Auto-pick: the other preset routes score the same as ${name(planA)}.`;
  return null;
}

export function formatDelta(delta: number | null): string {
  if (delta === null) return 'not scored';
  if (delta === 0) return '0 tied';
  return delta > 0 ? `+${delta} safer` : `−${-delta} riskier`;
}

/** Where to tag a route on the map: its point farthest from the other route, else its midpoint. */
export function tagAnchor(route: Route, other: Route): [number, number] {
  const mid = pointAt(route, 0.5);
  let best: [number, number] = [mid.u, mid.v];
  if (other.length === 0) return best;
  let bestDist = 0.02;
  for (let i = 0; i <= 100; i++) {
    const p = pointAt(route, i / 100);
    const { dist } = closestSegment(p.u, p.v, other);
    if (dist > bestDist + 1e-9) {
      best = [p.u, p.v];
      bestDist = dist;
    }
  }
  return best;
}

function scoreRoute(report: TeamMapReport, plan: RoutePlan): RouteScore {
  const r = evaluateExecutePlanClient(report, plan.waypoints, plan.pace, plan.counters);
  const penalty = (keep: (h: ExecuteHazard) => boolean) => r.hazards.filter(keep).reduce((n, h) => n + h.penalty, 0);
  return {
    label: plan.label,
    pace: plan.pace,
    points: plan.waypoints.length,
    safety: r.safetyScore,
    exposure: r.exposureIndex,
    verdictLabel: r.verdictLabel,
    formula: r.penaltyFormula,
    mitigation: r.mitigation,
    scored: r.hazardsCount,
    found: r.totalHazardsFound,
    opPenalty: penalty((h) => isOpHazard(h.kind)),
    wedgePenalty: penalty((h) => h.kind === 'OP_SIGHTLINE'),
    utilityPenalty: penalty((h) => !isOpHazard(h.kind)),
  };
}

/** Name and evidence from the record behind a hazard. The evaluator copies callout, u and v verbatim. */
export function describeHazard(report: TeamMapReport, h: ExecuteHazard): { name: string; evidence: string } {
  const at = (x: { callout: string; u: number; v: number }) => x.callout === h.callout && x.u === h.u && x.v === h.v;
  const ability = (x: { agent: string; abilityLabel: string }) => `${titleCase(x.agent)} ${x.abilityLabel}`;
  if (h.kind === 'OPERATOR_ZONE') {
    const spot = report.operatorSpots.find(at);
    return { name: `${h.callout} Op zone`, evidence: spot ? sniperShare(spot.count, report.operatorProfile) : '' };
  }
  if (h.kind === 'OP_SIGHTLINE') {
    const line = report.operatorSpots.find(at)?.sightline;
    return {
      name: `${h.callout} aim wedge`,
      evidence: line ? `${line.n}/${line.total} recorded aims (CI ${ciRange(wilson(line.n, line.total))})` : '',
    };
  }
  if (h.kind === 'OP_SYNC_UTILITY') {
    const sync = report.pairedUtilitySyncs.find((x) => at(x) && h.title.includes(x.abilityLabel));
    if (sync) return { name: `${ability(sync)} at ${h.callout}`, evidence: `paired ${sniperShare(sync.count, report.operatorProfile)}` };
  } else {
    const spot = report.utilitySpots.find((x) => at(x) && h.title.includes(x.abilityLabel));
    const ray = h.kind === 'UTILITY_RAY' ? ' ray' : '';
    if (spot) return { name: `${ability(spot)}${ray} at ${h.callout}`, evidence: `seen in ${roundsSeen(report, spot)}` };
  }
  return { name: `${h.callout} utility`, evidence: '' };
}

interface Met {
  hazard: ExecuteHazard;
  scored: boolean;
}

/** Hazards keyed by their record (title and position), so the same threat matches across routes. */
function metHazards(report: TeamMapReport, plan: RoutePlan): Map<string, Met> {
  const out = new Map<string, Met>();
  const scored = plan.counters?.length ? evaluateExecutePlanClient(report, plan.waypoints, plan.pace, plan.counters).hazards : [];
  collectRouteHazards(report, plan.waypoints, plan.pace).forEach((raw, i) => {
    const hazard = scored[i] ?? raw;
    const base = `${hazard.kind}|${hazard.callout}|${hazard.u}|${hazard.v}|${hazard.title}`;
    let key = base;
    for (let n = 2; out.has(key); n++) key = `${base}|${n}`;
    out.set(key, { hazard, scored: i < MAX_SCORED_HAZARDS });
  });
  return out;
}

const isCapChange = (c: HazardChange) => c === 'past_cap_a' || c === 'past_cap_b';

/** Route changes before cap effects, then the Operator, then the biggest swing. */
function rank(a: HazardDelta, b: HazardDelta): number {
  return (
    Number(isCapChange(a.change)) - Number(isCapChange(b.change)) ||
    Number(isOpHazard(b.kind)) - Number(isOpHazard(a.kind)) ||
    Math.abs(b.swing) - Math.abs(a.swing) ||
    a.name.localeCompare(b.name)
  );
}

function diffHazards(report: TeamMapReport, planA: RoutePlan, planB: RoutePlan): HazardDelta[] {
  const inA = metHazards(report, planA);
  const inB = metHazards(report, planB);
  return [...new Set([...inA.keys(), ...inB.keys()])]
    .flatMap((key): HazardDelta[] => {
      const x = inA.get(key);
      const y = inB.get(key);
      if (!x?.scored && !y?.scored) return [];
      const penaltyA = x?.scored ? x.hazard.penalty : 0;
      const penaltyB = y?.scored ? y.hazard.penalty : 0;
      const change: HazardChange = !y
        ? 'avoided'
        : !x
          ? 'added'
          : !y.scored
            ? 'past_cap_b'
            : !x.scored
              ? 'past_cap_a'
              : penaltyB < penaltyA
                ? 'lighter'
                : penaltyB > penaltyA
                  ? 'heavier'
                  : 'same';
      const h = (y ?? x)!.hazard;
      return [
        { key, kind: h.kind, callout: h.callout, ...describeHazard(report, h), penaltyA, penaltyB, swing: penaltyA - penaltyB, change },
      ];
    })
    .sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing) || rank(a, b));
}

const VERB: Record<HazardChange, (name: string) => string> = {
  avoided: (n) => `avoids ${n}`,
  added: (n) => `adds ${n}`,
  lighter: (n) => `eases ${n}`,
  heavier: (n) => `takes more from ${n}`,
  same: (n) => `keeps ${n}`,
  past_cap_b: (n) => `drops ${n} from the scored top ${MAX_SCORED_HAZARDS}`,
  past_cap_a: (n) => `now scores ${n}`,
};

const say = (h: HazardDelta) => VERB[h.change](h.name);
const lead = (group: HazardDelta[]): HazardDelta | undefined => [...group].sort(rank)[0];

/**
 * One line naming the biggest reason for the delta. An Operator zone or aim wedge moving the other way
 * is always named too; otherwise the line counts the remaining changes on the winning side.
 */
function headlineFor(delta: number, a: RouteScore, hazards: HazardDelta[], floored: boolean): string {
  const gains = hazards.filter((h) => h.swing > 0);
  const costs = hazards.filter((h) => h.swing < 0);
  if (delta === 0) {
    const trade = [lead(gains), lead(costs)].flatMap((h) => (h ? [say(h)] : []));
    if (!trade.length) return `Tied: both plans score ${a.exposure} exposure on the same hazards`;
    const at = floored ? 'the exposure cap' : `${a.exposure} exposure`;
    return `Tied at ${at}: Plan B ${trade.join(' but ')}`;
  }
  const [forDelta, against] = delta > 0 ? [gains, costs] : [costs, gains];
  const opAgainst = lead(against.filter((h) => isOpHazard(h.kind)));
  const rest = forDelta.length - 1;
  const tail = opAgainst ? ` but ${say(opAgainst)}` : rest ? ` and ${rest} more` : '';
  return `Plan B ${say(lead(forDelta)!)}${tail} (${delta > 0 ? `+${delta}` : `−${-delta}`})`;
}

/** Evidence for the hazard the headline names first. */
function basisFor(report: TeamMapReport, delta: number, hazards: HazardDelta[]): string | null {
  const gain = lead(hazards.filter((h) => h.swing > 0));
  const cost = lead(hazards.filter((h) => h.swing < 0));
  const h = delta < 0 ? cost : (gain ?? cost);
  if (!h) return null;
  const op = isOpHazard(h.kind);
  const wf = op ? report.validation.operatorWalkForward : report.validation.utilityWalkForward;
  const repeat = wf.evaluatedSeries ? `top-2 ${wf.top2Hits}/${wf.evaluatedSeries} (CI ${ciRange(wf.top2Wilson)})` : 'not scored';
  return `${h.name}: ${h.evidence} · ${op ? 'Op spot' : 'utility'} walk-forward ${repeat}`;
}

/** Both plans need 2+ waypoints (the evaluator throws otherwise). */
export function compareRoutes(report: TeamMapReport, planA: RoutePlan, planB: RoutePlan): RouteComparison {
  const a = scoreRoute(report, planA);
  const b = scoreRoute(report, planB);
  const identical = samePlan(planA, planB);
  const paceShiftSec = planB.pace - planA.pace;
  const sample = { rounds: report.sample.roundsCount, series: report.sample.seriesCount };
  if (a.safety === null || b.safety === null) {
    return {
      a,
      b,
      delta: null,
      tone: 'unscored',
      deltaLabel: formatDelta(null),
      headline: 'Not enough rounds on this map side to compare routes',
      basis: null,
      sample,
      hazards: [],
      paceShiftSec,
      identical,
      floored: false,
    };
  }
  const delta = b.safety - a.safety;
  const floored = [a, b].some((s) => s.opPenalty + s.utilityPenalty > 95);
  const hazards = diffHazards(report, planA, planB);
  return {
    a,
    b,
    delta,
    tone: delta > 0 ? 'safer' : delta < 0 ? 'riskier' : 'tied',
    deltaLabel: formatDelta(delta),
    headline: identical ? 'Plan B is still the same route as Plan A' : headlineFor(delta, a, hazards, floored),
    basis: basisFor(report, delta, hazards),
    sample,
    hazards,
    paceShiftSec,
    identical,
    floored,
  };
}
