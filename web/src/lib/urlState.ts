/**
 * Shareable coach-view permalink: `?team=…&map=…&side=…&bucket=…`.
 * Parsing is strict and total: anything unknown is dropped so the app falls back to its defaults.
 * The `#/dossier` hash route is never touched.
 */
import { TIMEOUT_SITUATIONS } from '../brief';

export type ViewSide = 'defender' | 'attacker';

export interface ViewState {
  team: string | null;
  map: string | null;
  side: ViewSide | null;
  /** Timeout bucket. Present only when the view is in Tactical Timeout mode. */
  bucket: string | null;
  view: 'self-scout' | 'execute' | null;
  own: string | null;
}

export const EMPTY_VIEW: ViewState = { team: null, map: null, side: null, bucket: null, view: null, own: null };

const TEAM_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const MAP_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const BUCKET_KEYS = new Set(TIMEOUT_SITUATIONS.map((s) => s.key));
const SIDE_ALIASES: Record<string, ViewSide> = {
  defender: 'defender',
  defense: 'defender',
  def: 'defender',
  d: 'defender',
  attacker: 'attacker',
  attack: 'attacker',
  atk: 'attacker',
  a: 'attacker',
};

function first(q: URLSearchParams, key: string): string {
  return (q.get(key) ?? '').trim();
}

export function sanitizeTeam(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  return TEAM_RE.test(v) ? v : null;
}

export function sanitizeMap(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim().toLowerCase();
  return MAP_RE.test(v) ? v : null;
}

export function sanitizeSide(raw: string | null | undefined): ViewSide | null {
  const key = (raw ?? '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(SIDE_ALIASES, key) ? SIDE_ALIASES[key] : null;
}

export function sanitizeBucket(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim().toLowerCase().replace(/-/g, '_');
  return BUCKET_KEYS.has(v) ? v : null;
}

function sanitizeView(raw: string): ViewState['view'] {
  const value = raw.trim().toLowerCase();
  return value === 'self-scout' || value === 'execute' ? value : null;
}

/** Parse `location.search` (with or without the leading `?`). Never throws. */
export function parseViewSearch(search: string | null | undefined): ViewState {
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(search ?? '');
  } catch {
    return { ...EMPTY_VIEW };
  }
  return {
    team: sanitizeTeam(first(q, 'team')),
    map: sanitizeMap(first(q, 'map')),
    side: sanitizeSide(first(q, 'side')),
    bucket: sanitizeBucket(first(q, 'bucket')),
    view: sanitizeView(first(q, 'view')),
    own: sanitizeTeam(first(q, 'own')),
  };
}

/** Pick the requested value only if it exists in the loaded catalogue (map keys match case-insensitively). */
export function resolveKnown(requested: string | null, known: readonly string[]): string | null {
  if (!requested) return null;
  const lower = requested.toLowerCase();
  return known.find((k) => k === requested) ?? known.find((k) => k.toLowerCase() === lower) ?? null;
}

const VIEW_KEYS = ['team', 'map', 'side', 'bucket', 'view', 'own'] as const;

/**
 * Build the query string for a view. Unrelated query params already on the URL are kept,
 * view params are rewritten in a fixed order. Returns '' or a string starting with '?'.
 */
export function buildViewSearch(view: ViewState, existingSearch = ''): string {
  const q = new URLSearchParams(existingSearch);
  for (const k of VIEW_KEYS) q.delete(k);
  const clean: ViewState = {
    team: sanitizeTeam(view.team),
    map: sanitizeMap(view.map),
    side: sanitizeSide(view.side),
    bucket: sanitizeBucket(view.bucket),
    view: sanitizeView(view.view ?? ''),
    own: sanitizeTeam(view.own),
  };
  for (const k of VIEW_KEYS) {
    const v = clean[k];
    if (v) q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** Relative URL (`pathname?query#hash`) for history.replaceState; the hash route is preserved verbatim. */
export function buildViewPath(loc: { pathname: string; search: string; hash: string }, view: ViewState): string {
  return `${loc.pathname}${buildViewSearch(view, loc.search)}${loc.hash}`;
}

/** Absolute shareable link. The dossier hash is dropped so the link opens the live coach view. */
export function buildViewLink(loc: { origin: string; pathname: string; search: string }, view: ViewState): string {
  return `${loc.origin}${loc.pathname}${buildViewSearch(view, loc.search)}`;
}
