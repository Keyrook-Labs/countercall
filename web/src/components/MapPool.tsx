import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { MapPoolEntry, MapPoolResponse } from '../types';
import { pct, titleCase } from '../format';
import { CiWhisker } from './CiWhisker';

interface StripProps {
  pool: MapPoolResponse | null;
  selectedMap: string;
  side: 'defender' | 'attacker';
  onSelect: (map: string) => void;
}

/** Width of the strip's right-edge fade (styles.css `.pool-strip` mask). */
const STRIP_FADE = 26;

export const MapPoolStrip: React.FC<StripProps> = ({ pool, selectedMap, side, onSelect }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);

  // The open map stays readable even when the pool is wider than the top bar.
  useLayoutEffect(() => {
    const strip = ref.current;
    const tile = strip?.querySelector('[aria-selected="true"]');
    if (!strip || !tile) return;
    const s = strip.getBoundingClientRect();
    const t = tile.getBoundingClientRect();
    if (t.right > s.right - STRIP_FADE) strip.scrollLeft += t.right - (s.right - STRIP_FADE);
    else if (t.left < s.left + STRIP_FADE) strip.scrollLeft -= s.left + STRIP_FADE - t.left;
    // A new team's pool can load without firing a scroll event.
    setScrolled(strip.scrollLeft > 0);
  }, [pool, selectedMap]);

  if (!pool) return <div className="pool-strip is-loading" aria-busy="true" />;
  if (pool.maps.length === 0) return <div className="pool-strip pool-empty">No maps recorded</div>;
  return (
    <div
      ref={ref}
      className={`pool-strip ${scrolled ? 'is-scrolled' : ''}`}
      onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 0)}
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
                <CiWhisker ci={m.defense.opRateCI} tone="threat" width={34} readout="rate" label="DEF Op rate" />
              </span>
              <span className={side === 'attacker' ? 'is-side' : ''}>
                <i>A</i>
                <CiWhisker ci={m.attack.opRateCI} tone="threat" width={34} readout="rate" label="ATK Op rate" />
              </span>
            </span>
          </button>
        );
      })}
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
            {rows.map((m) => (
              <tr
                key={m.map}
                className={`is-clickable ${m.map === selectedMap ? 'is-selected' : ''}`}
                onClick={() => {
                  onSelect(m.map);
                  onClose();
                }}
              >
                <td className="display-cell">{titleCase(m.map)}</td>
                <td className="num">
                  {m.games} <small>({m.rounds} rds)</small>
                </td>
                <td className="num">{pct(m.roundWinRate)}</td>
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
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
