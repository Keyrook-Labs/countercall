import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  MARKER_SIZE,
  SEEK_LEAD_S,
  activeCallouts,
  layoutMarkers,
  markerTop,
  nextCallout,
  type ReplayCallout,
} from '../lib/replayEvents';

export interface ReplayTeams {
  scoutedId: string;
  scouted: string;
  opponent: string;
}

interface Props {
  timeline: ReplayCallout[];
  t: number;
  teams?: ReplayTeams;
  /** Receives the event's own time; the caller applies the seek lead. */
  onJump?: (eventT: number) => void;
}

const stamp = (t: number) => `T+${t.toFixed(1)}s`;

/** Live event callout along the bottom edge of the map, synced to the replay clock. */
export const ReplayStrip: React.FC<Props> = ({ timeline, t, teams, onJump }) => {
  const live = activeCallouts(timeline, t);
  const past = live.length ? null : [...timeline].reverse().find((c) => c.t <= t) ?? null;
  const shown = live[0] ?? past;
  const next = nextCallout(timeline, t);
  const team =
    shown?.teamId && teams ? (shown.teamId === teams.scoutedId ? teams.scouted : teams.opponent) : null;

  return (
    <div className="rstrip" role="group" aria-label="Replay event callouts">
      <div className={`rstrip-now ${live.length ? '' : 'is-past'} ${shown ? `tone-${shown.tone}` : ''}`}>
        {shown ? (
          <>
            <i className="rdot" aria-hidden="true" />
            <span className="rstrip-t num">{stamp(shown.t)}</span>
            <span className="rstrip-sep" aria-hidden="true">
              ·
            </span>
            <b className="rstrip-text" title={shown.text}>
              {shown.text}
            </b>
            {live.length > 1 && (
              <span className="rstrip-more num" title={live.slice(1).map((c) => `${stamp(c.t)} ${c.text}`).join('\n')}>
                +{live.length - 1}
              </span>
            )}
            <span className="rstrip-meta">
              {shown.note && <span className="rstrip-note">{shown.note}</span>}
              {team && <span className="rstrip-team">{team}</span>}
            </span>
          </>
        ) : (
          <span className="rstrip-idle">Round start · no events yet</span>
        )}
      </div>
      {next ? (
        <button
          type="button"
          className={`rstrip-next tone-${next.tone}`}
          title="Jump to the setup just before this event"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onJump?.(next.t)}
        >
          <span className="rstrip-k">
            Next in <span className="num">{(next.t - t).toFixed(1)}s</span>
          </span>
          <i className="rdot" aria-hidden="true" />
          <span className="num">{stamp(next.t)}</span>
          <span className="rstrip-next-text">{next.text}</span>
        </button>
      ) : (
        <div className="rstrip-next is-end">End of recorded events</div>
      )}
    </div>
  );
};

interface MarkerProps {
  timeline: ReplayCallout[];
  /** Seconds covered by the clock track. */
  domain: number;
  liveIds: Set<number>;
  scoutedTeamId?: string;
  /** Receives the event's own time; the caller applies the seek lead. */
  onJump?: (eventT: number) => void;
}

/** Jump buttons on the round clock, one per recorded event, stacked so each keeps its own click target. */
export const ReplayMarkers: React.FC<MarkerProps> = ({ timeline, domain, liveIds, scoutedTeamId, onJump }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const events = new Map(timeline.map((c) => [c.id, c]));
  const spots = width ? layoutMarkers(timeline, domain, width) : [];
  // Half-pixel centres keep the 1px stems crisp.
  const crisp = (x: number) => Math.floor(x) + 0.5;

  return (
    <div className="clock-mks" ref={ref}>
      <svg className="clock-stems" aria-hidden="true">
        {spots.map((s) => (
          <line
            key={s.id}
            className={`clock-stem-${events.get(s.id)!.tone}`}
            x1={crisp(s.x)}
            y1={markerTop(s.lane) + MARKER_SIZE - 1}
            x2={crisp(s.anchorX)}
            y2="100%"
          />
        ))}
      </svg>
      {spots.map((s) => {
        const ev = events.get(s.id)!;
        const scouted = ev.kind === 'ability' && ev.teamId === scoutedTeamId;
        return (
          <button
            key={s.id}
            type="button"
            className={`clock-mk clock-mk-${ev.tone} ${scouted ? 'is-scouted' : ''} ${liveIds.has(s.id) ? 'is-live' : ''}`}
            style={{ left: s.x, top: markerTop(s.lane) }}
            title={`T+${ev.t.toFixed(1)}s · ${ev.text}\nClick to jump ${SEEK_LEAD_S}s before`}
            aria-label={`Jump ${SEEK_LEAD_S} seconds before T+${ev.t.toFixed(1)}s, ${ev.text}`}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onJump?.(ev.t)}
          />
        );
      })}
    </div>
  );
};
