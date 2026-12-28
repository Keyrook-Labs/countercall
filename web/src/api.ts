import type {
  LeagueBenchmark,
  MatchupReport,
  OverviewData,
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
