import React, { useCallback, useEffect, useState } from 'react';
import { Check, Pause, Play, RotateCcw } from 'lucide-react';
import { findCalled, stampWhen, type CalledCallout } from '../lib/calloutLog';
import {
  TIMEOUT_PHASES,
  clockView,
  initialClock,
  resetClock,
  toggleClock,
  type ClockState,
  type ClockView,
} from '../lib/timeoutClock';
import type { CadenceLine } from '../lib/timeoutCadence';
import type { TimeoutPhaseKey } from '../lib/timeoutClock';

const TICK_MS = 100;

/** Wall-clock driven 60s timeout. Lives in App so switching tabs mid-timeout keeps the clock running. */
export function useTimeoutClock() {
  const [state, setState] = useState<ClockState>(initialClock);
  const [now, setNow] = useState(() => Date.now());
  const running = state.startedAt !== null;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      setState((s) => (clockView(s, t).status === 'done' ? { remainingMs: 0, startedAt: null } : s));
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [running]);

  const toggle = useCallback(() => {
    const t = Date.now();
    setNow(t);
    setState((s) => toggleClock(s, t));
  }, []);
  const reset = useCallback(() => {
    setNow(Date.now());
    setState(resetClock());
  }, []);

  return { view: clockView(state, now), toggle, reset };
}

const PRIMARY_LABEL: Record<ClockView['status'], string> = {
  idle: 'Start 60s Timeout',
  running: 'Pause',
  paused: 'Resume',
  done: 'Restart 60s',
};

interface Props {
  view: ClockView;
  cadence: Record<TimeoutPhaseKey, CadenceLine>;
  onToggle: () => void;
  onReset: () => void;
  focusCallout: string | null;
  onFocus: (callout: string | null) => void;
  called: readonly CalledCallout[];
  onToggleCalled: (phase: TimeoutPhaseKey) => void;
  onClearCalled: () => void;
}

export const TimeoutClock: React.FC<Props> = ({
  view,
  cadence,
  onToggle,
  onReset,
  focusCallout,
  onFocus,
  called,
  onToggleCalled,
  onClearCalled,
}) => {
  const callable = TIMEOUT_PHASES.filter((p) => !cadence[p.key].empty);
  const done = callable.filter((p) => findCalled(called, p.key, cadence[p.key].headline)).length;
  /** Checked off earlier under a different line (another round state or pace); still in the notes. */
  const earlier = called.length - done;
  const live = view.status === 'running' || view.status === 'paused';
  const activeKey = live ? view.phase.key : null;
  const stateLabel =
    view.status === 'idle' ? 'Ready' : view.status === 'done' ? 'Time · break' : view.status === 'paused' ? `${view.phase.label} · paused` : view.phase.label;

  return (
    <section
      className={`tclock is-${view.status}${view.urgent ? ' is-urgent' : ''}`}
      aria-label="60 second tactical timeout clock"
      data-phase={activeKey ?? 'none'}
    >
      <div className="tclock-head">
        <div className="tclock-id">
          <span className="tclock-kicker">Tactical timeout · 60s</span>
          <span className="tclock-state">{stateLabel}</span>
        </div>
        <div className="tclock-time num" role="timer" aria-label={`${view.tenths} remaining`}>
          {view.clock}
          <small>{view.tenths}</small>
        </div>
        <div className="tclock-ctl">
          <button
            type="button"
            className={`btn ${view.status === 'running' ? '' : 'btn-primary clip-corner'}`}
            onClick={onToggle}
            aria-keyshortcuts="T"
            title="Start / pause the timeout clock (T)"
          >
            {view.status === 'running' ? <Pause size={13} /> : <Play size={13} />} {PRIMARY_LABEL[view.status]}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={onReset}
            disabled={view.status === 'idle'}
            aria-keyshortcuts="R"
            title="Reset to 60s (R)"
          >
            <RotateCcw size={13} /> Reset
          </button>
        </div>
      </div>

      <ol className="tclock-strip" aria-hidden="true">
        {TIMEOUT_PHASES.map((p, i) => (
          <li
            key={p.key}
            className={`tseg tseg-${p.key} ${activeKey === p.key ? 'is-active' : ''}`}
            style={{ flexGrow: p.end - p.start }}
          >
            <span className="tseg-bar">
              <i style={{ transform: `scaleX(${view.segmentFill[i]})` }} />
            </span>
            <span className="tseg-label">
              <b className="num">{p.range}</b> {p.label}
            </span>
          </li>
        ))}
      </ol>

      <div className="tcheck-head">
        <span role="status">
          Call checklist · <b className="num">{done}</b> of <span className="num">{callable.length}</span> called
          {earlier > 0 && (
            <>
              {' · '}
              <span className="num">{earlier}</span> more in the notes
            </>
          )}
        </span>
        {called.length > 0 && (
          <button type="button" className="link" onClick={onClearCalled} title="Untick every call for this team, map and side">
            Clear checks
          </button>
        )}
      </div>
      <ul className="tclock-cadence">
        {TIMEOUT_PHASES.map((p) => {
          const line = cadence[p.key];
          const focused = !!line.callout && focusCallout === line.callout;
          const call = findCalled(called, p.key, line.headline);
          return (
            <li key={p.key} className={call ? 'is-called' : undefined}>
              <button
                type="button"
                role="checkbox"
                aria-checked={!!call}
                aria-label={`Called ${p.label}: ${line.headline}`}
                className="tcheck"
                disabled={line.empty}
                onClick={() => onToggleCalled(p.key)}
                title={call ? 'Untick' : 'Tick once you have said it'}
              >
                <span className="tcheck-box" aria-hidden="true">
                  {call && <Check size={13} strokeWidth={3.5} />}
                </span>
              </button>
              <button
                type="button"
                className={`tcue tcue-${p.key} ${activeKey === p.key ? 'is-active' : ''} ${line.empty ? 'is-empty' : ''} ${
                  focused ? 'is-focus' : ''
                }`}
                disabled={!line.callout}
                onClick={() => line.callout && onFocus(focused ? null : line.callout)}
                title={line.callout ? `Spotlight ${line.callout} on the map` : undefined}
              >
                <span className="tcue-tag">
                  {p.label}
                  {call && (
                    <span className="tcue-stamp">
                      <b>Called</b> <span className="num">{stampWhen(call.remainingMs)}</span>
                    </span>
                  )}
                </span>
                <span className="tcue-text">
                  <b>{line.headline}</b>
                  <small>{line.detail}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
