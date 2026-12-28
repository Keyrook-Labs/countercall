import React from 'react';
import { activeCallouts, nextCallout, type ReplayCallout } from '../lib/replayEvents';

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
