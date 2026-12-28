import type { TeamItem, TeamMapItem } from './types';

export function byVolume(a: TeamItem, b: TeamItem): number {
  return b.gamesPlayed - a.gamesPlayed || b.opRounds - a.opRounds || a.name.localeCompare(b.name);
}

/**
 * Squad: a stored choice if it still exists, else the highest-volume Cloud9 roster, else none.
 * Scouted opponent: the highest-volume non-Cloud9 team in the squad's circuit, else overall.
 */
export function pickDefaultTeams(
  teams: TeamItem[],
  storedSquadId?: string | null
): { squadId: string | null; scoutId: string | null } {
  const sorted = [...teams].sort(byVolume);
  const stored = storedSquadId ? sorted.find((t) => t.teamId === storedSquadId) : undefined;
  const squad = stored ?? sorted.find((t) => t.isCloud9) ?? null;
  const candidates = sorted.filter((t) => !t.isCloud9 && t.teamId !== squad?.teamId);
  const scout =
    (squad ? candidates.find((t) => t.circuit === squad.circuit) : undefined) ??
    candidates[0] ??
    sorted.find((t) => t.teamId !== squad?.teamId) ??
    sorted[0] ??
    null;
  return { squadId: squad?.teamId ?? null, scoutId: scout?.teamId ?? null };
}

/** The map a team opens on, and so page 1 of its dossier: most played, then most Operator rounds. */
export function pickDefaultMap(maps: TeamMapItem[]): string {
  return [...maps].sort((a, b) => b.games - a.games || b.opRounds - a.opRounds)[0]?.map ?? '';
}
