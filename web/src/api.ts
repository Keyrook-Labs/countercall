import type {
  CounterRead,
  CounterUtility,
  ExecuteHazard,
  LeagueBenchmark,
  MapMetaRow,
  MapPoolEntry,
  MapPoolResponse,
  MapPoolSide,
  MatchupReport,
  OpSightline,
  OperatorSpot,
  OverviewData,
  StressTestResult,
  TeamItem,
  TeamMapItem,
  TeamMapReport,
} from './types';
import { titleCase, wilson } from './format';
import { counterPenalty, readCounter, validateCounters, wedgeEntry, type OpCounterContact } from './lib/sightline';
import syntheticBundleRaw from './data/synthetic-bundle.json';

export interface SyntheticBundle {
  isSyntheticDemo: boolean;
  notice: string;
  overview: OverviewData;
  teams: TeamItem[];
  teamMaps: Record<string, TeamMapItem[]>;
  benchmark: LeagueBenchmark;
  reports: Record<string, TeamMapReport>;
  matchups: Record<string, MatchupReport>;
  mapPools?: Record<string, MapPoolResponse | MapPoolEntry[]>;
}

const STATIC_BUNDLE = syntheticBundleRaw as unknown as SyntheticBundle;
const FORCE_STATIC = import.meta.env.VITE_STATIC_DEMO === '1';

let backendMode: 'unknown' | 'live' | 'static' = FORCE_STATIC ? 'static' : 'unknown';

type FetchOutcome<T> = { kind: 'ok'; data: T } | { kind: 'missing' } | { kind: 'offline' };

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === 'AbortError' : (err as { name?: string })?.name === 'AbortError';
}

/**
 * `ok`: backend answered with JSON. `missing`: backend is reachable but has no such resource
 * (never substitute synthetic data in that case). `offline`: no backend, use the static bundle.
 * Aborted requests re-throw so callers can drop stale responses.
 */
async function tryFetch<T>(url: string, signal?: AbortSignal): Promise<FetchOutcome<T>> {
  if (backendMode === 'static') return { kind: 'offline' };
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      if (backendMode !== 'live') backendMode = 'static';
      return backendMode === 'live' ? { kind: 'missing' } : { kind: 'offline' };
    }
    backendMode = 'live';
    if (!res.ok) return { kind: 'missing' };
    return { kind: 'ok', data: (await res.json()) as T };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    if (backendMode !== 'live') backendMode = 'static';
    return backendMode === 'live' ? { kind: 'missing' } : { kind: 'offline' };
  }
}

export function isStaticDemoActive(): boolean {
  return backendMode === 'static';
}

export function reportKey(teamId: string, mapKey: string, side: string): string {
  return `${teamId}|${mapKey.toLowerCase()}|${side}`;
}

export async function fetchOverview(signal?: AbortSignal): Promise<OverviewData | null> {
  const out = await tryFetch<OverviewData>('/api/overview', signal);
  if (out.kind === 'ok') return out.data;
  return out.kind === 'offline' ? STATIC_BUNDLE.overview : null;
}

export async function fetchTeams(circuit?: string, search?: string, signal?: AbortSignal): Promise<TeamItem[]> {
  const params = new URLSearchParams();
  if (circuit && circuit !== 'ALL') params.set('circuit', circuit);
  if (search) params.set('search', search);
  const out = await tryFetch<{ teams: TeamItem[] }>(`/api/teams?${params.toString()}`, signal);
  if (out.kind === 'ok') return out.data.teams;
  if (out.kind === 'missing') return [];
  return STATIC_BUNDLE.teams.filter((t) => {
    if (circuit && circuit !== 'ALL' && t.circuit.toLowerCase() !== circuit.toLowerCase()) return false;
    if (search && !t.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });
}

export async function fetchTeamMaps(teamId: string, signal?: AbortSignal): Promise<TeamMapItem[]> {
  const out = await tryFetch<{ maps: TeamMapItem[] }>(`/api/teams/${encodeURIComponent(teamId)}/maps`, signal);
  if (out.kind === 'ok') return out.data.maps;
  if (out.kind === 'missing') return [];
  return STATIC_BUNDLE.teamMaps[teamId] ?? [];
}

/** Returns the exact team/map/side report, or null. Never substitutes a different map or side. */
export async function fetchReport(
  teamId: string,
  mapKey: string,
  side: 'defender' | 'attacker',
  phaseMaxT = 35,
  signal?: AbortSignal
): Promise<TeamMapReport | null> {
  const params = new URLSearchParams({ team_id: teamId, map: mapKey, side, phase_max_t: String(phaseMaxT) });
  const out = await tryFetch<TeamMapReport>(`/api/report?${params.toString()}`, signal);
  if (out.kind === 'ok') return reportMatches(out.data, teamId, mapKey, side) ? out.data : null;
  if (out.kind === 'missing') return null;
  return STATIC_BUNDLE.reports[reportKey(teamId, mapKey, side)] ?? null;
}

/** Check map availability first, so looking up an own squad on an unplayed map is a normal empty state. */
export async function fetchOwnMapReports(teamId: string, mapKey: string, signal?: AbortSignal) {
  const maps = await fetchTeamMaps(teamId, signal);
  if (!maps.some((m) => m.map === mapKey)) return { defender: null, attacker: null };
  const [defender, attacker] = await Promise.all([
    fetchReport(teamId, mapKey, 'defender', 35, signal),
    fetchReport(teamId, mapKey, 'attacker', 35, signal),
  ]);
  return { defender, attacker };
}

export function reportMatches(
  report: TeamMapReport | null | undefined,
  teamId: string,
  mapKey: string,
  side: string
): boolean {
  if (!report) return false;
  return (
    report.team.teamId === teamId &&
    report.map.key.toLowerCase() === mapKey.toLowerCase() &&
    report.side === side
  );
}

export async function fetchMatchup(
  ourTeamId: string,
  opponentTeamId: string,
  mapKey: string,
  ourSide: 'defender' | 'attacker',
  signal?: AbortSignal
): Promise<MatchupReport | null> {
  const params = new URLSearchParams({
    our_team_id: ourTeamId,
    opponent_team_id: opponentTeamId,
    map: mapKey,
    our_side: ourSide,
  });
  const out = await tryFetch<MatchupReport>(`/api/matchup?${params.toString()}`, signal);
  if (out.kind === 'ok') return out.data;
  if (out.kind === 'missing') return null;
  return STATIC_BUNDLE.matchups[`${ourTeamId}|${opponentTeamId}|${mapKey.toLowerCase()}|${ourSide}`] ?? null;
}

/** League Op rate per map, pooled across every team's rounds on that map. */
export function deriveMapMeta(teamMaps: Record<string, TeamMapItem[]>): MapMetaRow[] {
  const acc = new Map<string, { rounds: number; opRounds: number }>();
  for (const maps of Object.values(teamMaps)) {
    for (const m of maps) {
      const cur = acc.get(m.map) ?? { rounds: 0, opRounds: 0 };
      cur.rounds += m.rounds;
      cur.opRounds += m.opRounds;
      acc.set(m.map, cur);
    }
  }
  return [...acc.entries()]
    .map(([map, v]) => ({ map, rounds: v.rounds, opRounds: v.opRounds, opRateCI: wilson(v.opRounds, v.rounds) }))
    .sort((a, b) => b.rounds - a.rounds || (a.map < b.map ? -1 : 1));
}

export async function fetchBenchmark(signal?: AbortSignal): Promise<LeagueBenchmark | null> {
  const out = await tryFetch<LeagueBenchmark>('/api/benchmark', signal);
  if (out.kind === 'ok') return out.data;
  if (out.kind === 'missing') return null;
  return { ...STATIC_BUNDLE.benchmark, mapMeta: STATIC_BUNDLE.benchmark.mapMeta ?? deriveMapMeta(STATIC_BUNDLE.teamMaps) };
}

function poolSideFromReport(report: TeamMapReport | null | undefined, fallbackOpRounds: number): MapPoolSide {
  if (!report) {
    return { rounds: 0, opRounds: fallbackOpRounds, opRateCI: null, topOpCallout: null, reportAvailable: false };
  }
  const op = report.operatorProfile;
  return {
    rounds: op.totalRounds,
    opRounds: op.operatorRounds,
    opRateCI: op.opRateCI,
    topOpCallout: report.operatorSpots[0]?.callout ?? null,
    reportAvailable: true,
  };
}

/** Client derivation of the map pool from per-team map lists and per-side reports. */
export function deriveMapPool(
  teamId: string,
  vsTeamId: string | null | undefined,
  teamMaps: Record<string, TeamMapItem[]>,
  reports: Record<string, TeamMapReport>
): MapPoolResponse {
  const own = teamMaps[teamId] ?? [];
  const vsMaps = vsTeamId ? teamMaps[vsTeamId] ?? [] : [];
  const maps: MapPoolEntry[] = own.map((m) => {
    const vsEntry = vsMaps.find((x) => x.map === m.map);
    return {
      map: m.map,
      games: m.games,
      seriesCount: m.seriesCount,
      rounds: m.rounds,
      roundWinRate: m.roundWinRate,
      defense: poolSideFromReport(reports[reportKey(teamId, m.map, 'defender')], m.defOpRounds),
      attack: poolSideFromReport(reports[reportKey(teamId, m.map, 'attacker')], m.atkOpRounds),
      vs:
        vsTeamId && vsEntry
          ? { teamId: vsTeamId, games: vsEntry.games, rounds: vsEntry.rounds, roundWinRate: vsEntry.roundWinRate }
          : null,
    };
  });
  maps.sort(
    (a, b) =>
      b.games - a.games ||
      b.defense.opRounds + b.attack.opRounds - (a.defense.opRounds + a.attack.opRounds) ||
      (a.map < b.map ? -1 : 1)
  );
  return { teamId, vsTeamId: vsTeamId ?? null, source: 'derived', maps };
}

interface BackendMapPoolSide {
  rounds: number;
  roundWinCI: { k: number; n: number; rate: number; low: number; high: number };
  opRateCI: { k: number; n: number; rate: number; low: number; high: number };
  topOpCallout?: { callout: string; count: number; seriesCount: number } | null;
}

interface BackendMapPoolEntry {
  map: string;
  games: number;
  series: number;
  sides: { defender: BackendMapPoolSide; attacker: BackendMapPoolSide };
  vs?: {
    ourGames?: number;
    ourRoundWinCI?: { k: number; n: number; rate: number; low: number; high: number };
    vsGames?: number;
    vsRoundWinCI?: { k: number; n: number; rate: number; low: number; high: number };
    roundWinDiffCI?: { diff: number; low: number; high: number };
    signal?: 'FAVOURED' | 'UNFAVOURED' | 'NO_SIGNAL' | 'THIN_SAMPLE';
  } | null;
  stale?: boolean;
}

interface BackendMapPoolPayload {
  team?: { teamId: string };
  vsTeam?: { teamId: string } | null;
  maps?: (MapPoolEntry | BackendMapPoolEntry)[];
  honesty?: string;
}

function adaptPoolSide(s: BackendMapPoolSide | undefined): MapPoolSide {
  if (!s || s.rounds === 0) {
    return { rounds: 0, opRounds: 0, opRateCI: null, topOpCallout: null, reportAvailable: false };
  }
  return {
    rounds: s.rounds,
    opRounds: s.opRateCI.k,
    opRateCI: s.opRateCI,
    topOpCallout: s.topOpCallout?.callout ?? null,
    reportAvailable: true,
  };
}

function adaptPoolEntry(raw: MapPoolEntry | BackendMapPoolEntry, vsTeamId: string | null): MapPoolEntry {
  if ('defense' in raw && 'attack' in raw) return raw;
  const def = raw.sides.defender;
  const atk = raw.sides.attacker;
  const totalRounds = (def?.rounds ?? 0) + (atk?.rounds ?? 0);
  const totalWins = (def?.roundWinCI?.k ?? 0) + (atk?.roundWinCI?.k ?? 0);
  let vs: MapPoolEntry['vs'] = null;
  if (raw.vs && vsTeamId) {
    const vsGames = raw.vs.vsGames ?? raw.vs.ourGames ?? 0;
    const vsCi = raw.vs.vsRoundWinCI ?? raw.vs.ourRoundWinCI;
    if (vsGames > 0) {
      vs = {
        teamId: vsTeamId,
        games: vsGames,
        rounds: vsCi?.n ?? 0,
        roundWinRate: vsCi?.rate ?? 0,
        signal: raw.vs.signal,
        roundWinDiffCI: raw.vs.roundWinDiffCI,
      };
    }
  }
  return {
    map: raw.map,
    games: raw.games,
    seriesCount: raw.series,
    rounds: totalRounds,
    roundWinRate: totalRounds > 0 ? totalWins / totalRounds : 0,
    defense: adaptPoolSide(def),
    attack: adaptPoolSide(atk),
    vs,
    stale: raw.stale,
  };
}

function normalizePool(
  raw: MapPoolResponse | MapPoolEntry[] | BackendMapPoolPayload,
  teamId: string,
  vsTeamId: string | null,
  source: MapPoolResponse['source']
): MapPoolResponse {
  if (Array.isArray(raw)) {
    return { teamId, vsTeamId, source, maps: raw.map((e) => adaptPoolEntry(e, vsTeamId)) };
  }
  const resolvedTeam = ('teamId' in raw && raw.teamId) || ('team' in raw && raw.team?.teamId) || teamId;
  const resolvedVs =
    ('vsTeamId' in raw ? raw.vsTeamId : undefined) ??
    ('vsTeam' in raw ? raw.vsTeam?.teamId ?? null : undefined) ??
    vsTeamId;
  const rawMaps = raw.maps ?? [];
  return {
    teamId: resolvedTeam,
    vsTeamId: resolvedVs,
    source,
    maps: rawMaps.map((e) => adaptPoolEntry(e, resolvedVs)),
    honesty: 'honesty' in raw ? raw.honesty : undefined,
  };
}

export function staticMapPool(teamId: string, vsTeamId?: string | null, bundle: SyntheticBundle = STATIC_BUNDLE): MapPoolResponse {
  const vs = vsTeamId ?? null;
  const pools = bundle.mapPools;
  if (pools) {
    const exact = vs ? pools[`${teamId}|${vs}`] : pools[teamId];
    if (exact) return normalizePool(exact, teamId, vs, 'bundle');
    const teamOnly = pools[teamId];
    if (teamOnly) {
      const base = normalizePool(teamOnly, teamId, vs, 'bundle');
      const vsMaps = vs ? bundle.teamMaps[vs] ?? [] : [];
      return {
        ...base,
        vsTeamId: vs,
        source: 'bundle',
        maps: base.maps.map((m) => {
          const e = vsMaps.find((x) => x.map === m.map);
          return { ...m, vs: vs && e ? { teamId: vs, games: e.games, rounds: e.rounds, roundWinRate: e.roundWinRate } : null };
        }),
      };
    }
  }
  return deriveMapPool(teamId, vs, bundle.teamMaps, bundle.reports);
}

export async function fetchMapPool(teamId: string, vsTeamId?: string | null, signal?: AbortSignal): Promise<MapPoolResponse> {
  const params = new URLSearchParams({ team_id: teamId });
  if (vsTeamId) params.set('vs_team_id', vsTeamId);
  const out = await tryFetch<MapPoolResponse | BackendMapPoolPayload>(`/api/map-pool?${params.toString()}`, signal);
  if (out.kind === 'ok') {
    return normalizePool(out.data, teamId, vsTeamId ?? null, 'live');
  }
  if (out.kind === 'offline') return staticMapPool(teamId, vsTeamId);

  // Live backend without /api/map-pool: derive from the endpoints it does expose.
  const [own, vsMaps] = await Promise.all([
    fetchTeamMaps(teamId, signal),
    vsTeamId ? fetchTeamMaps(vsTeamId, signal) : Promise.resolve([] as TeamMapItem[]),
  ]);
  const reports: Record<string, TeamMapReport> = {};
  await Promise.all(
    own.flatMap((m) =>
      (['defender', 'attacker'] as const).map(async (side) => {
        const r = await fetchReport(teamId, m.map, side, 35, signal);
        if (r) reports[reportKey(teamId, m.map, side)] = r;
      })
    )
  );
  const teamMaps: Record<string, TeamMapItem[]> = { [teamId]: own };
  if (vsTeamId) teamMaps[vsTeamId] = vsMaps;
  return deriveMapPool(teamId, vsTeamId, teamMaps, reports);
}

/* ---------- Execute route stress-test (client mirror of engine/analytics.py:evaluate_execute_plan) ---------- */

type Pt = [number, number];

/** sqrt of the sum of squares: IEEE 754 fixes its last bit, unlike hypot (mirrors _length in Python). */
const length = (x: number, y: number): number => Math.sqrt(x * x + y * y);

function pointToSegmentDistT(px: number, py: number, ax: number, ay: number, bx: number, by: number): { dist: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const segLen2 = dx * dx + dy * dy;
  if (segLen2 <= 1e-12) return { dist: length(px - ax, py - ay), t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / segLen2));
  return { dist: length(px - (ax + t * dx), py - (ay + t * dy)), t };
}

/** Distance to the polyline plus the 0-based index and parameter t of the closest segment (first wins on ties). */
function closestSegmentT(px: number, py: number, poly: Pt[]): { dist: number; index: number; t: number } {
  if (poly.length === 1) return { dist: Math.hypot(px - poly[0][0], py - poly[0][1]), index: 0, t: 0 };
  let best = Infinity;
  let index = 0;
  let bestT = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const { dist, t } = pointToSegmentDistT(px, py, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]);
    if (dist < best) {
      best = dist;
      index = i;
      bestT = t;
    }
  }
  return { dist: best, index, t: bestT };
}

/** Distance to the polyline plus the 0-based index of the closest segment (first wins on ties). */
export function closestSegment(px: number, py: number, poly: Pt[]): { dist: number; index: number } {
  const { dist, index } = closestSegmentT(px, py, poly);
  return { dist, index };
}

/** Linear arrival time along the polyline at (segIndex, segT), in seconds (mirrors _route_arrival_sec). */
function routeArrivalSec(poly: Pt[], segIndex: number, segT: number, executePaceSec: number): number {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const segLen = length(poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]);
    lengths.push(segLen);
    total += segLen;
  }
  if (total <= 1e-9) return executePaceSec;
  let before = 0;
  for (let i = 0; i < segIndex && i < lengths.length; i++) before += lengths[i];
  const along = before + Math.max(0, Math.min(1, segT)) * (segIndex < lengths.length ? lengths[segIndex] : 0);
  return executePaceSec * (along / total);
}

function routeContact(pts: Pt[], segment: number, t: number, pace: number): OpCounterContact {
  const [ax, ay] = pts[segment];
  const [bx, by] = pts[segment + 1];
  return { point: [ax + (bx - ax) * t, ay + (by - ay) * t], sec: routeArrivalSec(pts, segment, t, pace) };
}

/** Exact first wedge crossing and closest approach used by the scorer and the whiteboard. */
export function opCounterContacts(pts: Pt[], op: OperatorSpot, pace: number) {
  const { dist, index, t } = closestSegmentT(op.u, op.v, pts);
  const entry = wedgeEntry(pts, op);
  return {
    crossing: entry ? routeContact(pts, entry.segment, entry.t, pace) : null,
    zone: dist <= OP_ZONE_RADIUS_UV ? routeContact(pts, index, t, pace) : null,
  };
}

function rayHitsPolyline(ox: number, oy: number, du: number, dv: number, poly: Pt[], hitTolUv: number): boolean {
  if (Math.abs(du) + Math.abs(dv) < 1e-5) return false;
  for (const step of [0.25, 0.5, 0.75, 1.0, 1.25]) {
    if (closestSegment(ox + du * step, oy + dv * step, poly).dist <= hitTolUv) return true;
  }
  return false;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const EXECUTE_HONESTY_NOTE =
  'Heuristic exposure against historical Operator perches and recorded aim wedges, placeable setups, and utility cast origins/aim rays. It does not predict round outcomes.';

/** The exposure score counts only this many hazards, strongest first. */
export const MAX_SCORED_HAZARDS = 8;
/** An Op perch adds a penalty when the route passes within this share of the map width. */
export const OP_ZONE_RADIUS_UV = 0.145;
/** The route safety score never drops below this. */
export const SAFETY_FLOOR = 5;

/** Both Operator hazards: passing close to a perch, and walking into its recorded aim. */
export const isOpHazard = (kind: ExecuteHazard['kind']): boolean => kind === 'OPERATOR_ZONE' || kind === 'OP_SIGHTLINE';

/** The route score as hand-checkable arithmetic (mirrors engine/analytics.py:safety_formula). */
export function safetyFormula(totalPenalty: number): string {
  return 100 - totalPenalty < SAFETY_FLOOR
    ? `max(${SAFETY_FLOOR}, 100 − ${totalPenalty}) = ${SAFETY_FLOOR} (floor ${SAFETY_FLOOR})`
    : `100 − ${totalPenalty} = ${100 - totalPenalty}`;
}

/** The itemised penalty for a route that walks into a perch's recorded aim (mirrors _sightline_hazard). */
function sightlineHazard(
  index: number,
  op: OperatorSpot,
  line: OpSightline,
  segment: number,
  dist: number,
  inWindow: boolean,
  arrivalT: number,
  pace: number
): ExecuteHazard {
  const strong = line.n >= 3;
  const base = strong ? 10 : 6;
  const penalty = inWindow ? base : Math.floor((base * 7) / 10);
  const ci = wilson(line.n, line.total);
  const where =
    dist <= OP_ZONE_RADIUS_UV
      ? 'on top of its perch zone'
      : `${(dist * 100).toFixed(1)}% map-width from the perch, outside the ${(OP_ZONE_RADIUS_UV * 100).toFixed(1)}% zone`;
  return {
    kind: 'OP_SIGHTLINE',
    severity: strong ? 'HIGH' : 'MEDIUM',
    callout: op.callout,
    title: `Aim wedge crossing: OP #${index} at ${op.callout} (${line.n}/${line.total} recorded aims)`,
    detail:
      `Sightline wedge crossing, +${penalty} exposure: route enters the recorded ±${line.halfAngleDeg}° aim wedge ` +
      `(${line.n}/${line.total} recorded aims, 95% CI ${Math.round(ci.low * 100)}–${Math.round(ci.high * 100)}%: ` +
      `${line.kills} Op kill ${line.kills === 1 ? 'line' : 'lines'}, ${line.casts} cast ${line.casts === 1 ? 'view' : 'views'}, ` +
      `${line.seriesCount} series), ${where}. ` +
      `Op window ${Math.round(op.p25T)}–${Math.round(op.p75T)}s vs your T+${Math.round(arrivalT)}s crossing (${Math.round(pace)}s execute pace).`,
    counterAction: `Smoke off the ${op.callout} aim line before T+${Math.round(Math.max(2, arrivalT - 3))}s, or flash before you cross it.`,
    u: op.u,
    v: op.v,
    distanceUv: Number(dist.toFixed(4)),
    penalty,
    segmentIndex: segment,
  };
}

/** Every hazard the route meets, strongest first, including those past the scoring cap. */
export function collectRouteHazards(report: TeamMapReport, pts: Pt[], executePaceSec: number, counters: CounterRead[] = []): ExecuteHazard[] {
  const all: ExecuteHazard[] = [];

  // Operator perches: passing close to one, and walking into its recorded aim, are scored separately.
  report.operatorSpots.forEach((op, i) => {
    const smoke = counters.find((c) => c.perchIndex === i && c.kind === 'smoke');
    const flash = counters.find((c) => c.perchIndex === i && c.kind === 'flash');
    const add = (h: ExecuteHazard) => {
      const { counter, penalty } = counterPenalty(h.penalty, h.kind === 'OP_SIGHTLINE', smoke, flash);
      all.push(counter ? { ...h, rawPenalty: h.penalty, penalty, counterIndex: counters.indexOf(counter) } : h);
    };
    const { dist, index, t } = closestSegmentT(op.u, op.v, pts);
    const perchArrivalT = routeArrivalSec(pts, index, t, executePaceSec);
    const timeOverlap = Math.abs(op.medianT - perchArrivalT) <= 18 || perchArrivalT <= op.p75T + 5;
    if (dist <= OP_ZONE_RADIUS_UV) {
      const critical = dist <= 0.095 && op.count >= 3;
      const base = critical ? 24 : 15;
      const penalty = timeOverlap ? base : Math.floor((base * 7) / 10);
      add({
        kind: 'OPERATOR_ZONE',
        severity: critical ? 'CRITICAL' : 'HIGH',
        callout: op.callout,
        title: `OP #${i + 1} anchor at ${op.callout} (${op.count} rounds, ${op.seriesCount} series)`,
        detail: `Route passes within ${(dist * 100).toFixed(1)}% map-width of this historical sniper anchor (window ${Math.round(op.p25T)}–${Math.round(op.p75T)}s vs your T+${Math.round(perchArrivalT)}s arrival, ${Math.round(executePaceSec)}s pace).`,
        counterAction: `Smoke or flash off ${op.callout} before T+${Math.round(Math.max(2, perchArrivalT - 3))}s, or jump-spot to bait the first shot.`,
        u: op.u,
        v: op.v,
        distanceUv: Number(dist.toFixed(4)),
        penalty,
        segmentIndex: index,
      });
    }
    const entry = wedgeEntry(pts, op);
    if (entry && op.sightline) {
      const wedgeArrivalT = routeArrivalSec(pts, entry.segment, entry.t, executePaceSec);
      const wedgeOverlap = Math.abs(op.medianT - wedgeArrivalT) <= 18 || wedgeArrivalT <= op.p75T + 5;
      add(sightlineHazard(i + 1, op, op.sightline, entry.segment, dist, wedgeOverlap, wedgeArrivalT, executePaceSec));
    }
  });

  for (const ps of report.pairedUtilitySyncs) {
    const { dist, index } = closestSegment(ps.u, ps.v, pts);
    const rayHit = rayHitsPolyline(ps.u, ps.v, ps.du, ps.dv, pts, 0.085);
    if (dist > 0.11 && !rayHit) continue;
    all.push({
      kind: 'OP_SYNC_UTILITY',
      severity: ps.count >= 3 ? 'HIGH' : 'MEDIUM',
      callout: ps.callout,
      title: `Op-synced ${titleCase(ps.agent)} ${ps.abilityLabel} from ${ps.callout} (~${Math.round(ps.medianT)}s)`,
      detail: `Paired on ${ps.count} Op rounds (${Math.round(ps.shareOfOpRounds * 100)}%); ${rayHit ? 'cast aim ray sweeps across your lane' : 'cast originates directly along your corridor'}.`,
      counterAction: `Expect this ${ps.category} cue at ~${Math.round(ps.medianT)}s. Pause 2s or counter-flash before scaling.`,
      u: ps.u,
      v: ps.v,
      distanceUv: Number(dist.toFixed(4)),
      penalty: ps.count >= 3 ? 11 : 7,
      segmentIndex: index,
    });
  }

  const seen = new Set<string>();
  for (const u of report.utilitySpots) {
    const ukey = `${u.ability}|${u.callout}`;
    if (seen.has(ukey)) continue;
    const { dist, index } = closestSegment(u.u, u.v, pts);
    const rayHit = rayHitsPolyline(u.u, u.v, u.du, u.dv, pts, 0.075);
    if (u.isPlaceable && dist <= 0.125) {
      seen.add(ukey);
      all.push({
        kind: 'PLACEABLE_SETUP',
        severity: u.count >= 5 ? 'HIGH' : 'MEDIUM',
        callout: u.callout,
        title: `Placeable ${titleCase(u.agent)} ${u.abilityLabel} setup at ${u.callout} (n=${u.count})`,
        detail: `Recurring trap anchor across ${u.seriesCount} series (median cast ${u.medianT.toFixed(1)}s).`,
        counterAction: `Lead with drone/dog/recon or shock-clear ${u.callout} before entry commits.`,
        u: u.u,
        v: u.v,
        distanceUv: Number(dist.toFixed(4)),
        penalty: u.count >= 5 ? 12 : 8,
        segmentIndex: index,
      });
    } else if (!u.isPlaceable && rayHit && u.count >= 4 && Math.abs(u.medianT - executePaceSec) <= 15) {
      seen.add(ukey);
      all.push({
        kind: 'UTILITY_RAY',
        severity: 'MEDIUM',
        callout: u.callout,
        title: `${titleCase(u.agent)} ${u.abilityLabel} aim ray from ${u.callout} (~${Math.round(u.medianT)}s)`,
        detail: `n=${u.count} casts (${u.seriesCount} series, ${Math.round(u.aimCoherence * 100)}% aim coherence) aimed across your route window.`,
        counterAction: `Respect anti-flash / smoke timing around ${Math.round(u.medianT)}s or shift execute pace by ±6s.`,
        u: u.u,
        v: u.v,
        distanceUv: Number(dist.toFixed(4)),
        penalty: 6,
        segmentIndex: index,
      });
    }
  }

  return all.sort(
    (a, b) =>
      (b.rawPenalty ?? b.penalty) - (a.rawPenalty ?? a.penalty) ||
      a.distanceUv - b.distanceUv || cmpStr(a.callout, b.callout) || cmpStr(a.title, b.title)
  );
}

export function evaluateExecutePlanClient(
  report: TeamMapReport, waypointsUv: Pt[], executePaceSec = 18, counters: CounterUtility[] = [],
): StressTestResult {
  if (waypointsUv.length < 2) {
    throw new Error('Provide at least 2 waypoints (u, v) to evaluate an execute route.');
  }
  const pts: Pt[] = waypointsUv.map(([u, v]) => [Number(u), Number(v)]);
  validateCounters(counters, report.operatorSpots.length);

  if (report.sample.roundsCount < 3) {
    return {
      safetyScore: null,
      exposureIndex: null,
      verdict: 'INSUFFICIENT_DATA',
      verdictLabel: 'Insufficient data for route scoring',
      executePaceSec,
      waypointsCount: pts.length,
      hazardsCount: 0,
      totalHazardsFound: 0,
      hazards: [],
      preClearChecklist: [],
      penaltyFormula: 'Insufficient sample (n < 3)',
      honestyNote: EXECUTE_HONESTY_NOTE,
    };
  }

  const reads = counters.map((counter) => {
    const op = report.operatorSpots[counter.perchIndex];
    const { crossing, zone } = opCounterContacts(pts, op, executePaceSec);
    return readCounter(counter, [op.u, op.v], crossing, zone);
  });
  const all = collectRouteHazards(report, pts, executePaceSec, reads);
  const top = all.slice(0, MAX_SCORED_HAZARDS);
  const sum = top.reduce((s, h) => s + h.penalty, 0);
  const raw = top.reduce((s, h) => s + (h.rawPenalty ?? h.penalty), 0);
  for (const h of top) {
    if (h.counterIndex === undefined || h.rawPenalty === undefined) continue;
    reads[h.counterIndex][h.kind === 'OP_SIGHTLINE' ? 'wedgeCredit' : 'zoneCredit'] = h.rawPenalty - h.penalty;
  }
  const score = Math.max(SAFETY_FLOOR, Math.min(100, 100 - sum));

  let verdict: StressTestResult['verdict'] = 'RED_HIGH_EXPOSURE';
  let verdictLabel = 'High historical Op & setup exposure';
  if (score >= 75) {
    verdict = 'GREEN_LOW_EXPOSURE';
    verdictLabel = 'Low historical exposure';
  } else if (score >= 45) {
    verdict = 'AMBER_CONTESTED';
    verdictLabel = 'Contested lane — bring counter-utility';
  }

  return {
    safetyScore: score,
    exposureIndex: 100 - score,
    verdict,
    verdictLabel,
    executePaceSec,
    waypointsCount: pts.length,
    hazardsCount: top.length,
    totalHazardsFound: all.length,
    hazards: top,
    preClearChecklist: top.filter((h) => h.penalty > 0).slice(0, 4).map((h) => h.counterAction),
    penaltyFormula: safetyFormula(sum),
    honestyNote: EXECUTE_HONESTY_NOTE,
    ...(reads.length ? { mitigation: { rawPenalty: raw, credit: raw - sum, finalPenalty: sum, counters: reads } } : {}),
  };
}

function isV03StressResult(r: unknown): r is StressTestResult {
  const x = r as Partial<StressTestResult> | null;
  return (
    !!x &&
    typeof x.penaltyFormula === 'string' &&
    'exposureIndex' in x &&
    typeof x.totalHazardsFound === 'number' &&
    Array.isArray(x.hazards) &&
    x.hazards.every((h) => typeof h.segmentIndex === 'number')
  );
}

/** Uses the backend when it speaks the v0.3 contract; otherwise the identical client evaluator. */
export async function runStressTest(
  report: TeamMapReport,
  waypointsUv: Pt[],
  executePaceSec = 18,
  signal?: AbortSignal,
  counters: CounterUtility[] = [],
): Promise<StressTestResult> {
  if (backendMode === 'live') {
    try {
      const res = await fetch('/api/stress-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        signal,
        body: JSON.stringify({
          team_id: report.team.teamId,
          map: report.map.key,
          side: report.side,
          execute_pace_sec: executePaceSec,
          waypoints_uv: waypointsUv,
          counter_utilities: counters,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        if (isV03StressResult(data) && (!counters.length || data.mitigation || data.verdict === 'INSUFFICIENT_DATA')) return data;
      }
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) throw err;
    }
  }
  return evaluateExecutePlanClient(report, waypointsUv, executePaceSec, counters);
}
