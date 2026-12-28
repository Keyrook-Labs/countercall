import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TeamItem } from '../types';
import { circuitShort, shortTeam } from '../format';

interface CommandPaletteProps {
  open: boolean;
  title: string;
  teams: TeamItem[];
  currentId: string;
  onSelect: (teamId: string) => void;
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, title, teams, currentId, onSelect, onClose }) => {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return teams
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.circuit.toLowerCase().includes(q) || t.teamId.toLowerCase() === q)
      .sort((a, b) => b.gamesPlayed - a.gamesPlayed || b.opRounds - a.opRounds || a.name.localeCompare(b.name))
      .slice(0, 60);
  }, [teams, query]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${cursor}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(results.length - 1, c + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const t = results[cursor];
      if (t) onSelect(t.teamId);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="palette-head">
          <span className="palette-title">{title}</span>
          <kbd>Esc</kbd>
        </div>
        <input
          ref={inputRef}
          className="palette-input"
          placeholder="Search teams or circuit"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={results[cursor] ? `pal-${results[cursor].teamId}` : undefined}
        />
        <ul id="palette-list" ref={listRef} className="palette-list" role="listbox">
          {results.length === 0 && <li className="palette-empty">No team matches “{query}”</li>}
          {results.map((t, i) => (
            <li
              key={t.teamId}
              id={`pal-${t.teamId}`}
              data-idx={i}
              role="option"
              aria-selected={i === cursor}
              className={`palette-item ${i === cursor ? 'is-cursor' : ''} ${t.teamId === currentId ? 'is-current' : ''}`}
              onMouseEnter={() => setCursor(i)}
              onClick={() => onSelect(t.teamId)}
            >
              <span className="palette-name">
                {shortTeam(t.name)}
                {t.isCloud9 && <span className="tag-c9">C9</span>}
              </span>
              <span className="palette-meta">{circuitShort(t.circuit)}</span>
              <span className="palette-meta num">
                {t.gamesPlayed} maps · {t.opRounds} Op rds
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
