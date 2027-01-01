import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { MapPoolEntry, MapPoolResponse } from '../types';
import { pct, titleCase } from '../format';
import { CiWhisker } from './CiWhisker';

export interface MapVetoCue {
  label: 'OP THREAT' | 'BAN RISK' | 'TARGET' | 'CONTEST';
  tone: 'threat' | 'warn' | 'safe' | 'neutral';
  detail: string;
}

/** Coach-readable veto & Op-threat tag derived strictly from recorded map rates. */
export function mapVetoCue(m: MapPoolEntry): MapVetoCue {
  const defOp = m.defense.opRateCI?.rate ?? 0;
  const atkOp = m.attack.opRateCI?.rate ?? 0;
  const peakOp = Math.max(defOp, atkOp);
  if (peakOp >= 0.25) {
    return {
      label: 'OP THREAT',
      tone: 'threat',
      detail: `${defOp >= atkOp ? 'DEF' : 'ATK'} Op ${pct(peakOp)}`,
    };
  }
  if (m.games >= 2 && m.roundWinRate >= 0.55) {
    return { label: 'BAN RISK', tone: 'warn', detail: `${pct(m.roundWinRate)} round WR` };
  }
  if (m.games >= 2 && m.roundWinRate <= 0.45) {
    return { label: 'TARGET', tone: 'safe', detail: `${pct(m.roundWinRate)} round WR` };
  }
  return { label: 'CONTEST', tone: 'neutral', detail: `${pct(m.roundWinRate)} round WR` };
}

interface StripProps {
  pool: MapPoolResponse | null;
  selectedMap: string;
  side: 'defender' | 'attacker';
  onSelect: (map: string) => void;
}

export const MapPoolStrip: React.FC<StripProps> = ({ pool, selectedMap, side, onSelect }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [edges, setEdges] = useState({ left: false, right: false });
  const count = pool?.maps.length ?? 0;
  const overflow = width < count * 112;
  const slots = overflow ? Math.max(1, Math.floor((width - 44) / 112)) : count;

  // Reserve both 22px arrow gutters together so reaching an edge never shifts a tile.
  useLayoutEffect(() => {
    const wrap = ref.current?.parentElement;
    if (!wrap) return;
    const fit = () => setWidth(wrap.clientWidth);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [count]);

  const syncEdges = useCallback(() => {
    const strip = ref.current;
    if (!strip) return;
    const left = strip.scrollLeft > 2;
    const right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // Center on a whole tile boundary, including after a resize.
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip || !pool) return;
    const index = pool.maps.findIndex((m) => m.map === selectedMap);
    const first = Math.max(0, index - Math.floor(slots / 2));
    strip.scrollLeft = first * strip.clientWidth / slots;
    syncEdges();
  }, [pool, selectedMap, width, slots, syncEdges]);

  const nudge = (dir: -1 | 1) => {
    const strip = ref.current;
    if (!strip) return;
    strip.scrollBy({ left: dir * strip.clientWidth / slots, behavior: 'smooth' });
  };

  if (!pool) return <div className="pool-strip is-loading" aria-busy="true" />;
  if (pool.maps.length === 0) return <div className="pool-strip pool-empty">No maps recorded</div>;
  return (
    <div className="pool-strip-wrap">
      {overflow && (
        <button type="button" className="pool-scroll-btn" disabled={!edges.left} aria-label="Scroll maps left" onClick={() => nudge(-1)}>
          <ChevronLeft size={13} />
        </button>
      )}
      <div
        ref={ref}
        style={{ '--slots': slots } as React.CSSProperties}
        className={`pool-strip ${edges.left ? 'is-scrolled' : ''} ${edges.right ? 'has-right' : ''}`}
        onScroll={syncEdges}
        role="listbox"
        aria-label="Map pool"
      >
        {pool.maps.map((m) => {
          const active = m.map === selectedMap;
          return (
            <button
              key={m.map}
              type="button"
              role="option"
              aria-selected={active}
              className={`pool-tile ${active ? 'is-active clip-corner' : ''}`}
              onClick={() => onSelect(m.map)}
              title={`${titleCase(m.map)}: ${m.games} maps, DEF Op ${pct(m.defense.opRateCI?.rate)}, ATK Op ${pct(m.attack.opRateCI?.rate)}`}
            >
              <span className="pool-name">
                <b>{titleCase(m.map)}</b>
                {pool.vsTeamId && <small className={m.vs ? 'pool-vs' : 'pool-vs is-none'}>{m.vs ? `vs ${m.vs.games}` : 'vs –'}</small>}
              </span>
              <span className="pool-whiskers">
                <span className={side === 'defender' ? 'is-side' : ''}>
                  <i>D</i>
                  <CiWhisker ci={m.defense.opRateCI} tone="threat" width={26} readout="rate" label="DEF Op rate" />
                </span>
                <span className={side === 'attacker' ? 'is-side' : ''}>
                  <i>A</i>
                  <CiWhisker ci={m.attack.opRateCI} tone="threat" width={26} readout="rate" label="ATK Op rate" />
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {overflow && (
        <button type="button" className="pool-scroll-btn" disabled={!edges.right} aria-label="Scroll maps right" onClick={() => nudge(1)}>
          <ChevronRight size={13} />
        </button>
      )}
    </div>
  );
};

type SortKey = 'map' | 'games' | 'rw' | 'def' | 'atk' | 'vs';

const SORTERS: Record<SortKey, (m: MapPoolEntry) => number | string> = {
  map: (m) => m.map,
  games: (m) => m.games,
  rw: (m) => m.roundWinRate,
  def: (m) => m.defense.opRateCI?.rate ?? -1,
  atk: (m) => m.attack.opRateCI?.rate ?? -1,
  vs: (m) => m.vs?.games ?? -1,
};

interface MatrixProps {
  open: boolean;
  pool: MapPoolResponse | null;
  teamName: string;
  vsName: string | null;
  selectedMap: string;
  onSelect: (map: string) => void;
  onClose: () => void;
}

export const MapPoolMatrix: React.FC<MatrixProps> = ({ open, pool, teamName, vsName, selectedMap, onSelect, onClose }) => {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'games', dir: -1 });

  const rows = useMemo(() => {
    if (!pool) return [];
    const f = SORTERS[sort.key];
    return [...pool.maps].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return c * sort.dir || (a.map < b.map ? -1 : 1);
    });
  }, [pool, sort]);

  if (!open) return null;

  const th = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'map' ? 1 : -1 }))}
      >
        {label}
        {sort.key === key && <span aria-hidden="true">{sort.dir === 1 ? ' ↑' : ' ↓'}</span>}
      </button>
    </th>
  );

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Map pool matrix" onMouseDown={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <div>
            <h2 className="display-18">{teamName} map pool</h2>
            <p className="sheet-sub">
              {pool?.honesty ?? 'Maps played, not veto picks.'} Op rate per side with 95% Wilson CI.
              {vsName ? ` "vs" compares maps played against ${vsName} (Newcombe 95% diff CI).` : ''}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <table className="table">
          <thead>
            <tr>
              {th('map', 'Map')}
              <th>Cue</th>
              {th('games', 'Maps')}
              {th('rw', 'Round WR')}
              {th('def', 'DEF Op rate')}
              <th>DEF #1 anchor</th>
              {th('atk', 'ATK Op rate')}
              <th>ATK #1 anchor</th>
              {vsName && th('vs', `vs ${vsName}`)}
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const cue = mapVetoCue(m);
              const wrPct = Math.max(0, Math.min(100, Math.round(m.roundWinRate * 100)));
              return (
              <tr
                key={m.map}
                className={`is-clickable ${m.map === selectedMap ? 'is-selected' : ''}`}
                onClick={() => {
                  onSelect(m.map);
                  onClose();
                }}
              >
                <td className="display-cell">{titleCase(m.map)}</td>
                <td>
                  <span className={`veto-badge tone-${cue.tone}`} title={cue.detail}>
                    {cue.label}
                  </span>
                </td>
                <td className="num">
                  {m.games} <small>({m.rounds} rds)</small>
                </td>
                <td className="num">
                  <span className="wr-cell">
                    <span>{pct(m.roundWinRate)}</span>
                    <span className="wr-bar" aria-hidden="true">
                      <i style={{ width: `${wrPct}%` }} className={wrPct >= 55 ? 'is-hi' : wrPct <= 45 ? 'is-lo' : ''} />
                      <em className="wr-mid" />
                    </span>
                  </span>
                </td>
                <td>
                  <CiWhisker ci={m.defense.opRateCI} tone="threat" label="DEF Op rate" />
                </td>
                <td>{m.defense.topOpCallout ?? <span className="muted">none</span>}</td>
                <td>
                  <CiWhisker ci={m.attack.opRateCI} tone="threat" label="ATK Op rate" />
                </td>
                <td>{m.attack.topOpCallout ?? <span className="muted">none</span>}</td>
                {vsName && (
                  <td className="num">
                    {m.vs ? (
                      <>
                        {m.vs.games} <small>· {pct(m.vs.roundWinRate)} WR</small>
                        {m.vs.signal && (
                          <small className="muted"> · {m.vs.signal.toLowerCase().replace(/_/g, ' ')}</small>
                        )}
                      </>
                    ) : (
                      <span className="muted">not played</span>
                    )}
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
