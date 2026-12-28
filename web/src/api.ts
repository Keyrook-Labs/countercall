import type {
  ExecuteHazard,
  LeagueBenchmark,
  MatchupReport,
  OverviewData,
  StressTestResult,
  TeamItem,
  TeamMapItem,
  TeamMapReport,
} from './types';
import syntheticBundleRaw from './data/synthetic-bundle.json';

interface SyntheticBundle {
  isSyntheticDemo: boolean;
  notice: string;
  overview: OverviewData;
  teams: TeamItem[];
  teamMaps: Record<string, TeamMapItem[]>;
  benchmark: LeagueBenchmark;
  reports: Record<string, TeamMapReport>;
  matchups: Record<string, MatchupReport>;
}

const STATIC_BUNDLE = syntheticBundleRaw as unknown as SyntheticBundle;
const FORCE_STATIC = import.meta.env.VITE_STATIC_DEMO === '1';

let backendMode: 'unknown' | 'live' | 'static' = FORCE_STATIC ? 'static' : 'unknown';

async function tryFetch<T>(url: string): Promise<T | null> {
  if (backendMode === 'static') return null;
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    backendMode = 'live';
    return (await res.json()) as T;
  } catch {
    backendMode = 'static';
    return null;
  }
}

export function isStaticDemoActive(): boolean {
  return backendMode === 'static';
}

export async function fetchOverview(): Promise<OverviewData> {
  const live = await tryFetch<OverviewData>('/api/overview');
  return live ?? STATIC_BUNDLE.overview;
}

export async function fetchTeams(circuit?: string, search?: string): Promise<TeamItem[]> {
  const params = new URLSearchParams();
  if (circuit && circuit !== 'ALL') params.set('circuit', circuit);
  if (search) params.set('search', search);
  const live = await tryFetch<{ teams: TeamItem[] }>(`/api/teams?${params.toString()}`);
  if (live) return live.teams;

  return STATIC_BUNDLE.teams.filter((t) => {
    if (circuit && circuit !== 'ALL' && t.circuit.toLowerCase() !== circuit.toLowerCase()) return false;
    if (search && !t.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });
}

export async function fetchTeamMaps(teamId: string): Promise<TeamMapItem[]> {
  const live = await tryFetch<{ maps: TeamMapItem[] }>(`/api/teams/${encodeURIComponent(teamId)}/maps`);
  if (live) return live.maps;
  return STATIC_BUNDLE.teamMaps[teamId] ?? [];
}

export async function fetchReport(
  teamId: string,
  mapKey: string,
  side: string,
  phaseMaxT = 35
): Promise<TeamMapReport | null> {
  const params = new URLSearchParams({
    team_id: teamId,
    map: mapKey,
    side,
    phase_max_t: String(phaseMaxT),
  });
  const live = await tryFetch<TeamMapReport>(`/api/report?${params.toString()}`);
  if (live) return live;
  const key = `${teamId}|${mapKey.toLowerCase()}|${side === 'both' ? 'defender' : side}`;
  const exact = STATIC_BUNDLE.reports[key];
  if (exact) return exact;
  // fallback first report for team
  const prefix = `${teamId}|`;
  const altKey = Object.keys(STATIC_BUNDLE.reports).find((k) => k.startsWith(prefix));
  return altKey ? STATIC_BUNDLE.reports[altKey] : null;
}

export async function fetchMatchup(
  ourTeamId: string,
  opponentTeamId: string,
  mapKey: string,
  ourSide: string
): Promise<MatchupReport | null> {
  const params = new URLSearchParams({
    our_team_id: ourTeamId,
    opponent_team_id: opponentTeamId,
    map: mapKey,
    our_side: ourSide,
  });
  const live = await tryFetch<MatchupReport>(`/api/matchup?${params.toString()}`);
  if (live) return live;
  const key = `${ourTeamId}|${opponentTeamId}|${mapKey.toLowerCase()}|${ourSide}`;
  return STATIC_BUNDLE.matchups[key] ?? null;
}

export async function fetchBenchmark(): Promise<LeagueBenchmark> {
  const live = await tryFetch<LeagueBenchmark>('/api/benchmark');
  return live ?? STATIC_BUNDLE.benchmark;
}

function pointToSegmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const segLen2 = dx * dx + dy * dy;
  if (segLen2 <= 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / segLen2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointToPolylineDist(px: number, py: number, poly: [number, number][]): number {
  if (poly.length === 1) return Math.hypot(px - poly[0][0], py - poly[0][1]);
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const d = pointToSegmentDist(px, py, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]);
    if (d < best) best = d;
  }
  return best;
}

function rayHitsPolyline(
  ox: number,
  oy: number,
  du: number,
  dv: number,
  poly: [number, number][],
  hitTolUv = 0.085
): boolean {
  if (Math.abs(du) + Math.abs(dv) < 1e-5) return false;
  for (const step of [0.25, 0.5, 0.75, 1.0, 1.25]) {
    if (pointToPolylineDist(ox + du * step, oy + dv * step, poly) <= hitTolUv) return true;
  }
  return false;
}

function titleCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Client-side mirror of engine/analytics.py:evaluate_execute_plan for instant 0-login GitHub Pages parity. */
export function evaluateExecutePlanClient(
  report: TeamMapReport,
  waypointsUv: [number, number][],
  executePaceSec = 18
): StressTestResult {
  if (waypointsUv.length < 2) {
    throw new Error('Provide at least 2 waypoints (u, v) to evaluate an execute route.');
  }
  const hazards: ExecuteHazard[] = [];
  let penalty = 0;

  report.operatorSpots.forEach((op, i) => {
    const idx = i + 1;
    const dist = pointToPolylineDist(op.u, op.v, waypointsUv);
    if (dist <= 0.145) {
      const timeOverlap = Math.abs(op.medianT - executePaceSec) <= 18.0 || executePaceSec <= op.p75T + 5.0;
      const sev: ExecuteHazard['severity'] = dist <= 0.095 && op.count >= 3 ? 'CRITICAL' : 'HIGH';
      const pen = (sev === 'CRITICAL' ? 24.0 : 15.0) * (timeOverlap ? 1.0 : 0.7);
      penalty += pen;
      hazards.push({
        kind: 'OPERATOR_ZONE',
        severity: sev,
        callout: op.callout,
        title: `OP #${idx} anchor at ${op.callout} (${op.count} rounds, ${op.seriesCount} series)`,
        detail: `Route passes within ${(dist * 100).toFixed(1)}% map-width of historical sniper contact (window ${Math.round(op.p25T)}–${Math.round(op.p75T)}s vs your ${Math.round(executePaceSec)}s pace).`,
        counterAction: `Smoke or flash off ${op.callout} before T+${Math.round(Math.max(2, executePaceSec - 3))}s, or jump-spot to bait the first shot.`,
        u: op.u,
        v: op.v,
        distanceUv: Number(dist.toFixed(4)),
        penalty: Number(pen.toFixed(1)),
      });
    }
  });

  for (const ps of report.pairedUtilitySyncs) {
    const originDist = pointToPolylineDist(ps.u, ps.v, waypointsUv);
    const rayHit = rayHitsPolyline(ps.u, ps.v, ps.du, ps.dv, waypointsUv, 0.085);
    if (originDist <= 0.11 || rayHit) {
      const pen = ps.count >= 3 ? 11.0 : 7.0;
      penalty += pen;
      hazards.push({
        kind: 'OP_SYNC_UTILITY',
        severity: ps.count >= 3 ? 'HIGH' : 'MEDIUM',
        callout: ps.callout,
        title: `Op-synced ${titleCase(ps.agent)} ${ps.abilityLabel} from ${ps.callout} (~${Math.round(ps.medianT)}s)`,
        detail: `Paired on ${ps.count} Op rounds (${Math.round(ps.shareOfOpRounds * 100)}%); ${rayHit ? 'cast aim ray sweeps across your lane' : 'cast originates directly along your corridor'}.`,
        counterAction: `Expect this ${ps.category} cue at ~${Math.round(ps.medianT)}s — pause 2s or counter-flash before scaling.`,
        u: ps.u,
        v: ps.v,
        distanceUv: Number(originDist.toFixed(4)),
        penalty: Number(pen.toFixed(1)),
      });
    }
  }

  const seenUtilKeys = new Set<string>();
  for (const u of report.utilitySpots) {
    const ukey = `${u.ability}|${u.callout}`;
    if (seenUtilKeys.has(ukey)) continue;
    const originDist = pointToPolylineDist(u.u, u.v, waypointsUv);
    const rayHit = rayHitsPolyline(u.u, u.v, u.du, u.dv, waypointsUv, 0.075);
    if (u.isPlaceable && originDist <= 0.125) {
      seenUtilKeys.add(ukey);
      const pen = u.count >= 5 ? 12.0 : 8.0;
      penalty += pen;
      hazards.push({
        kind: 'PLACEABLE_SETUP',
        severity: u.count >= 5 ? 'HIGH' : 'MEDIUM',
        callout: u.callout,
        title: `Placeable ${titleCase(u.agent)} ${u.abilityLabel} setup at ${u.callout} (n=${u.count})`,
        detail: `Recurring sentinel/trap anchor across ${u.seriesCount} series (median cast ${u.medianT.toFixed(1)}s).`,
        counterAction: `Lead with drone/dog/recon or shock-clear ${u.callout} before entry commits.`,
        u: u.u,
        v: u.v,
        distanceUv: Number(originDist.toFixed(4)),
        penalty: Number(pen.toFixed(1)),
      });
    } else if (!u.isPlaceable && rayHit && u.count >= 4 && Math.abs(u.medianT - executePaceSec) <= 15.0) {
      seenUtilKeys.add(ukey);
      const pen = 6.5;
      penalty += pen;
      hazards.push({
        kind: 'UTILITY_RAY',
        severity: 'MEDIUM',
        callout: u.callout,
        title: `${titleCase(u.agent)} ${u.abilityLabel} aim ray from ${u.callout} (~${Math.round(u.medianT)}s)`,
        detail: `n=${u.count} casts (${u.seriesCount} series, ${Math.round(u.aimCoherence * 100)}% aim coherence) aimed across your route window.`,
        counterAction: `Respect anti-flash / smoke timing around ${Math.round(u.medianT)}s or shift execute pace by ±6s.`,
        u: u.u,
        v: u.v,
        distanceUv: Number(originDist.toFixed(4)),
        penalty: Number(pen.toFixed(1)),
      });
    }
  }

  hazards.sort((a, b) => b.penalty - a.penalty || a.distanceUv - b.distanceUv);
  const topHazards = hazards.slice(0, 8);
  const safetyScore = Math.round(Math.max(5, Math.min(100, 100 - penalty)));
  let verdict: StressTestResult['verdict'] = 'RED_HIGH_EXPOSURE';
  let verdictLabel = 'HIGH OP & SETUP EXPOSURE — RE-ROUTE OR DOUBLE-UTILITY';
  if (safetyScore >= 75) {
    verdict = 'GREEN_LOW_EXPOSURE';
    verdictLabel = 'LOW EXPOSURE — CLEAN LANE';
  } else if (safetyScore >= 45) {
    verdict = 'AMBER_CONTESTED';
    verdictLabel = 'CONTESTED — BRING COUNTER-UTILITY';
  }

  return {
    safetyScore,
    verdict,
    verdictLabel,
    executePaceSec,
    waypointsCount: waypointsUv.length,
    hazardsCount: topHazards.length,
    hazards: topHazards,
    preClearChecklist: topHazards.slice(0, 4).map((h) => h.counterAction),
    honestyNote:
      'Evaluates route exposure against historical Operator contact zones, placeable setups, and utility cast origins/aim rays — does not predict guaranteed round outcomes.',
  };
}

export async function runStressTest(
  report: TeamMapReport,
  waypointsUv: [number, number][],
  executePaceSec = 18
): Promise<StressTestResult> {
  if (backendMode !== 'static') {
    try {
      const res = await fetch('/api/stress-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          team_id: report.team.teamId,
          map: report.map.key,
          side: report.side,
          execute_pace_sec: executePaceSec,
          waypoints_uv: waypointsUv,
        }),
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          backendMode = 'live';
          return (await res.json()) as StressTestResult;
        }
      }
    } catch {
      // fall through to identical client evaluator
    }
  }
  return evaluateExecutePlanClient(report, waypointsUv, executePaceSec);
}
