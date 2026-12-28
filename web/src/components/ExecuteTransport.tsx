import React, { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

export type SimSpeed = 1 | 2 | 4;

/** Execute playback time, driven by requestAnimationFrame. A new `resetKey` (route, pace, report) clears it. */
export function useExecutePlayback(pace: number, resetKey: string) {
  const [state, setState] = useState<{ key: string; t: number | null; playing: boolean }>({ key: resetKey, t: null, playing: false });
  const [speed, setSpeed] = useState<SimSpeed>(2);
  // Time recorded for another route is never shown, even for the one render before it is cleared.
  const t = state.key === resetKey ? state.t : null;
  const playing = state.key === resetKey && state.playing;

  useEffect(() => {
    setState((s) => (s.key === resetKey ? s : { key: resetKey, t: null, playing: false }));
  }, [resetKey]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (Math.max(0, now - last) / 1000) * speed;
      last = now;
      setState((s) => {
        if (!s.playing) return s;
        const next = Math.min(pace, (s.t ?? 0) + dt);
        return { ...s, t: next, playing: next < pace };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, pace]);

  const toggle = useCallback(() => {
    setState((s) => {
      const cur = s.key === resetKey ? s : { key: resetKey, t: null, playing: false };
      if (cur.playing) return { ...cur, playing: false };
      return { ...cur, t: cur.t === null || cur.t >= pace ? 0 : cur.t, playing: true };
    });
  }, [pace, resetKey]);
  const reset = useCallback(() => setState((s) => ({ ...s, t: null, playing: false })), []);

  return { t, playing, speed, setSpeed, toggle, reset };
}

export type ExecutePlayback = ReturnType<typeof useExecutePlayback>;

export const ExecuteTransport: React.FC<{ sim: ExecutePlayback; pace: number; disabled: boolean }> = ({ sim, pace, disabled }) => {
  const paused = !sim.playing && sim.t !== null && sim.t < pace;
  return (
    <div className="exec-transport" role="group" aria-label="Execute playback">
      <button
        type="button"
        className={`btn btn-play clip-corner ${sim.playing ? 'is-playing' : ''}`}
        onClick={sim.toggle}
        disabled={disabled}
        aria-keyshortcuts="Space"
        title="Play / pause the execute (Space)"
      >
        {sim.playing ? (
          <>
            <Pause size={13} /> Pause
          </>
        ) : (
          <>
            {paused ? 'Resume' : 'Simulate Execute'} <Play size={13} fill="currentColor" />
          </>
        )}
      </button>
      <button type="button" className="icon-btn" onClick={sim.reset} disabled={sim.t === null} aria-label="Reset playback">
        <RotateCcw size={13} />
      </button>
      <div className="seg seg-sm" role="group" aria-label="Playback speed">
        {([1, 2, 4] as const).map((s) => (
          <button key={s} type="button" aria-pressed={sim.speed === s} onClick={() => sim.setSpeed(s)}>
            {s}×
          </button>
        ))}
      </div>
      <span className="exec-time num" role="timer" aria-label="Execute time">
        T+{(sim.t ?? 0).toFixed(1)}s <small>/ {pace}s</small>
      </span>
      <span className="exec-progress" aria-hidden="true">
        <i style={{ transform: `scaleX(${pace > 0 ? Math.min(1, (sim.t ?? 0) / pace) : 0})` }} />
      </span>
    </div>
  );
};
