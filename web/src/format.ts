import type { WilsonCI } from './types';

const Z95 = 1.959963984540054;

function round4(x: number): number {
  // Python rounds an exact tie to even. The only binary-exact half steps at
  // four decimal places are odd multiples of 1/32.
  const steps = Math.abs(x) * 32;
  if (Number.isInteger(steps) && steps % 2 === 1) {
    const lower = Math.floor(Math.abs(x) * 10000);
    return Math.sign(x) * (lower + lower % 2) / 10000;
  }
  return Number(x.toFixed(4)) || 0;
}

/** Unrounded Wilson score interval. */
function wilsonExact(k: number, n: number, z: number): WilsonCI {
  if (n <= 0) return { k: 0, n: 0, rate: 0, low: 0, high: 0 };
  const kc = Math.max(0, Math.min(k, n));
  const p = kc / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  const low = kc > 0 ? Math.max(0, center - half) : 0;
  const high = kc < n ? Math.min(1, center + half) : 1;
  return { k: kc, n, rate: p, low, high };
}

/** Wilson score interval, same formula and rounding as engine/stats.py:wilson_interval. */
export function wilson(k: number, n: number, z = Z95): WilsonCI {
  const w = wilsonExact(k, n, z);
  return { ...w, rate: round4(w.rate), low: round4(w.low), high: round4(w.high) };
}

/** Newcombe 95% interval for k1/n1 − k2/n2, same method as engine/stats.py:newcombe_diff_interval. */
export function newcombeDiff(k1: number, n1: number, k2: number, n2: number): { diff: number; low: number; high: number } {
  if (n1 <= 0 || n2 <= 0) return { diff: 0, low: -1, high: 1 };
  const a = wilsonExact(k1, n1, Z95);
  const b = wilsonExact(k2, n2, Z95);
  const diff = a.rate - b.rate;
  return {
    diff: round4(diff),
    low: round4(Math.max(-1, diff - Math.hypot(a.rate - a.low, b.high - b.rate))),
    high: round4(Math.min(1, diff + Math.hypot(a.high - a.rate, b.rate - b.low))),
  };
}

export function pct(v: number | null | undefined): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '—';
  return `${Math.round(v * 100)}%`;
}

export function ciRange(ci: WilsonCI | null | undefined): string {
  if (!ci || ci.n === 0) return 'n=0';
  return `${Math.round(ci.low * 100)}–${Math.round(ci.high * 100)}%`;
}

export function ciText(ci: WilsonCI | null | undefined): string {
  if (!ci || ci.n === 0) return 'no sample';
  return `${pct(ci.rate)} (95% CI ${ciRange(ci)}, n=${ci.n})`;
}

export function secs(t: number | null | undefined): string | null {
  if (t === null || t === undefined || Number.isNaN(t)) return null;
  return `${Math.round(t * 10) / 10}s`;
}

export function shortTeam(name: string): string {
  return name.replace(/\s*\(Demo\)\s*$/i, '').trim();
}

export function circuitShort(c: string): string {
  return c === 'Game Changers' ? 'GC' : c;
}

export function titleCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function sideShort(side: string): 'DEF' | 'ATK' {
  return side === 'attacker' ? 'ATK' : 'DEF';
}

/** Statistically separated above a baseline rate: the interval's lower bound clears it. */
export function liftsAbove(ci: WilsonCI | null | undefined, baselineRate: number | null | undefined): boolean {
  if (!ci || ci.n === 0 || baselineRate === null || baselineRate === undefined) return false;
  return ci.low > baselineRate;
}

export function dropsBelow(ci: WilsonCI | null | undefined, baselineRate: number | null | undefined): boolean {
  if (!ci || ci.n === 0 || baselineRate === null || baselineRate === undefined) return false;
  return ci.high < baselineRate;
}

export function money(v: number | null | undefined): string | null {
  if (v === null || v === undefined || Number.isNaN(v) || v <= 0) return null;
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** Interquartile timing window from recorded percentiles, e.g. "T+11.2–12.1s (median 11.7s)". */
export function timingWindow(
  p25: number | null | undefined,
  p75: number | null | undefined,
  median: number | null | undefined
): string | null {
  const m = secs(median);
  const lo = secs(p25);
  const hi = secs(p75);
  if (lo && hi && lo !== hi) return `T+${lo.slice(0, -1)}–${hi}${m ? ` (median ${m})` : ''}`;
  return m ? `T+${m}` : null;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
