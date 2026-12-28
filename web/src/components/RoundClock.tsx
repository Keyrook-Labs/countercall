import React, { useEffect, useRef } from 'react';
import { Pause, Play, X } from 'lucide-react';
import type { OperatorSpot, PairedUtilitySync, RoundReplay } from '../types';
import { activeCallouts, SEEK_LEAD_S, type ReplayCallout } from '../lib/replayEvents';

export type ReplaySpeed = 1 | 2 | 4;

interface RoundClockProps {
  operatorSpots: OperatorSpot[];
  pairedSyncs: PairedUtilitySync[];
  focusCallout?: string | null;
  executeMode: boolean;
  executePace: number;
  onChangePace?: (t: number) => void;
  replays: RoundReplay[];
  selectedReplayId: number | null;
  onSelectReplay: (id: number | null) => void;
  replayTime: number | null;
  onReplayTime: (t: number) => void;
  replayMaxT: number;
  playing: boolean;
  onPlayingChange: (p: boolean) => void;
  /** Chronological events of the selected replay, drawn as jump markers. */
  timeline?: ReplayCallout[];
  /** Receives the event's own time; the caller applies the seek lead. */
  onJumpToEvent?: (eventT: number) => void;
  scoutedTeamId?: string;
  speed: ReplaySpeed;
  onSpeed: (s: ReplaySpeed) => void;
  /** Execute playback time, or null when no playback is loaded. */
  simT?: number | null;
  /** When the squad meets each scored hazard; `n` is the penalty-row number. */
  markers?: ClockMarker[];
}

export interface ClockMarker {
  t: number;
  n: number;
  tone: 'threat' | 'tell' | 'ink';
  met: boolean;
  live: boolean;
}

const PACE_MIN = 3;
const PACE_MAX = 90;

export const RoundClock: React.FC<RoundClockProps> = ({
  operatorSpots,
  pairedSyncs,
  focusCallout,
  executeMode,
  executePace,
  onChangePace,
  replays,
  selectedReplayId,
  onSelectReplay,
  replayTime,
  onReplayTime,
  replayMaxT,
  playing,
  onPlayingChange,
  timeline = [],
  onJumpToEvent,
  scoutedTeamId,
  speed,
  onSpeed,
  simT = null,
  markers = [],
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<'pace' | 'replay' | null>(null);
  const timeRef = useRef<number>(replayTime ?? 0);
  timeRef.current = replayTime ?? 0;

  const activeReplay = replays.find((r) => r.id === selectedReplayId) ?? null;
  // A replay is scaled to its own round so events a second apart stay separately clickable.
  const domain = activeReplay ? replayMaxT : 100;
  const pos = (t: number) => `${(Math.max(0, Math.min(domain, t)) / domain) * 100}%`;

  useEffect(() => {
    if (!playing || !activeReplay) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * speed;
      last = now;
      const next = timeRef.current + dt;
      if (next >= replayMaxT) {
        onReplayTime(replayMaxT);
        onPlayingChange(false);
        return;
      }
      timeRef.current = next;
      onReplayTime(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, activeReplay, replayMaxT, onReplayTime, onPlayingChange]);

  const timeAt = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))) * domain;
  };

  const applyDrag = (clientX: number) => {
    const t = timeAt(clientX);
    if (dragRef.current === 'replay') onReplayTime(Math.min(replayMaxT, Math.round(t * 10) / 10));
    if (dragRef.current === 'pace' && onChangePace) onChangePace(Math.round(Math.max(PACE_MIN, Math.min(PACE_MAX, t))));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeReplay) dragRef.current = 'replay';
    else if (executeMode && onChangePace) dragRef.current = 'pace';
    else return;
    if (dragRef.current === 'replay' && playing) onPlayingChange(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    applyDrag(e.clientX);
  };

  const onKeyDownPace = (e: React.KeyboardEvent) => {
    if (!onChangePace) return;
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onChangePace(Math.max(PACE_MIN, executePace - step));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onChangePace(Math.min(PACE_MAX, executePace + step));
    }
  };

  const ticks = [];
  for (let t = 0; t <= domain; t += domain <= 40 ? 5 : 10) ticks.push(t);
  const ops = operatorSpots.slice(0, 4);
  const liveIds = new Set(activeReplay ? activeCallouts(timeline, replayTime ?? 0).map((c) => c.id) : []);
  const liveMarkers = markers.filter((m) => m.live).sort((a, b) => a.n - b.n);

  return (
    <div className="clock">
      <div className="clock-ctl">
        <select
          className="clock-select"
          value={selectedReplayId ?? ''}
          onChange={(e) => onSelectReplay(e.target.value ? Number(e.target.value) : null)}
          aria-label="Round replay"
        >
          <option value="">{replays.length ? `Replay a round (${replays.length})` : 'No replays for this side'}</option>
          {replays.map((r) => (
            <option key={r.id} value={r.id}>
              R{r.roundNum} vs {r.opponent.replace(/\s*\(Demo\)$/, '')}
              {r.hasOperator ? ' · Op' : ''}
            </option>
          ))}
        </select>
        {activeReplay ? (
          <div className="clock-play">
            <button
              type="button"
              className="icon-btn"
              aria-label={playing ? 'Pause replay (Space)' : 'Play replay (Space)'}
              onClick={() => {
                if ((replayTime ?? 0) >= replayMaxT) onReplayTime(0);
                onPlayingChange(!playing);
              }}
            >
              {playing ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <div className="seg seg-sm" role="group" aria-label="Playback speed">
              {([1, 2, 4] as const).map((s) => (
                <button key={s} type="button" aria-pressed={speed === s} onClick={() => onSpeed(s)}>
                  {s}×
                </button>
              ))}
            </div>
            <span className="num clock-time">T+{(replayTime ?? 0).toFixed(1)}s</span>
            <button type="button" className="icon-btn" aria-label="Exit replay" onClick={() => onSelectReplay(null)}>
              <X size={14} />
            </button>
          </div>
        ) : executeMode ? (
          <div className="clock-play">
            <span className="clock-hint">{simT === null ? 'Hit pace' : 'Execute playback'}</span>
            <span className="num clock-time">{simT === null ? `T+${executePace}s` : `T+${simT.toFixed(1)} / ${executePace}s`}</span>
          </div>
        ) : (
          <div className="clock-play">
            <span className="clock-hint">Op contact p25–p75 · Op-sync casts</span>
          </div>
        )}
      </div>

      <div
        ref={trackRef}
        className={`clock-track ${activeReplay ? 'is-replay' : executeMode ? 'is-pace' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => dragRef.current && applyDrag(e.clientX)}
        onPointerUp={() => (dragRef.current = null)}
        onPointerCancel={() => (dragRef.current = null)}
      >
        {executeMode && !activeReplay && simT !== null && <div className="clock-run" style={{ width: pos(simT) }} />}

        {ticks.map((t) => (
          <span key={t} className="clock-tick" style={{ left: pos(t) }}>
            <span className="num">{t}</span>
          </span>
        ))}

        <div className="clock-lane clock-lane-op">
          {ops.map((o, i) => (
            <span
              key={`${o.callout}-${i}`}
              className={`clock-op ${focusCallout === o.callout ? 'is-focus' : ''}`}
              style={{ left: pos(o.p25T), width: `calc(${pos(o.p75T)} - ${pos(o.p25T)} + 2px)`, top: `${i * 5}px` }}
              title={`#${i + 1} ${o.callout}: contact ${Math.round(o.p25T)}–${Math.round(o.p75T)}s, n=${o.count}`}
            />
          ))}
        </div>

        <div className="clock-lane clock-lane-sync">
          {!activeReplay && pairedSyncs.map((p, i) => (
            <span
              key={`${p.ability}-${p.callout}-${i}`}
              className="clock-sync"
              style={{ left: pos(p.medianT) }}
              title={`${p.agent} ${p.abilityLabel} from ${p.callout} · median ${p.medianT}s · ${p.count} Op rounds`}
            />
          ))}
        </div>

        {activeReplay &&
          timeline.map((ev) => (
            <button
              key={ev.id}
              type="button"
              className={`clock-mk clock-mk-${ev.tone} ${ev.kind === 'ability' && ev.teamId === scoutedTeamId ? 'is-scouted' : ''} ${
                liveIds.has(ev.id) ? 'is-live' : ''
              }`}
              style={{ left: pos(ev.t) }}
              title={`T+${ev.t.toFixed(1)}s · ${ev.text}\nClick to jump ${SEEK_LEAD_S}s before`}
              aria-label={`Jump ${SEEK_LEAD_S} seconds before T+${ev.t.toFixed(1)}s, ${ev.text}`}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onJumpToEvent?.(ev.t)}
            />
          ))}

        {executeMode && !activeReplay && (
          <div
            className="clock-pace"
            style={{ left: pos(executePace) }}
            role="slider"
            tabIndex={0}
            aria-label="Execute hit pace"
            aria-valuemin={PACE_MIN}
            aria-valuemax={PACE_MAX}
            aria-valuenow={executePace}
            aria-valuetext={`T+${executePace} seconds`}
            onKeyDown={onKeyDownPace}
          >
            <span className="num">{executePace}s</span>
          </div>
        )}

        {executeMode &&
          !activeReplay &&
          markers.map((m) => (
            <span
              key={m.n}
              className={`clock-hz clock-hz-${m.tone} ${m.met ? 'is-met' : ''}`}
              style={{ left: pos(m.t) }}
              title={`Hazard ${m.n} at T+${m.t.toFixed(1)}s`}
            />
          ))}
        {executeMode && !activeReplay && liveMarkers.length > 0 && (
          <span className="clock-hz-live num" style={{ left: pos(liveMarkers[0].t) }}>
            {liveMarkers.map((m) => m.n).join(' ')}
          </span>
        )}

        {executeMode && !activeReplay && simT !== null && <div className="clock-head" style={{ left: pos(simT) }} />}
        {activeReplay && replayTime !== null && <div className="clock-head" style={{ left: pos(replayTime) }} />}
      </div>
    </div>
  );
};
