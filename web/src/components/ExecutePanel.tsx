import React, { useEffect, useMemo, useRef } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { StressTestResult, TeamMapReport } from '../types';
import { TEMPO_LABEL, type PresetRoute } from '../presets';
import {
  runningSafety,
  sightlineEntries,
  timingRead,
  type CrossingState,
  type HazardContact,
} from '../lib/executePlayback';
import { ExecuteTransport, type ExecutePlayback } from './ExecuteTransport';
import { RouteCompare } from './RouteCompare';
import { sameRoute, type PinnedPlan, type RouteComparison } from '../lib/routeCompare';

interface Props {
  report: TeamMapReport;
  presets: PresetRoute[];
  /** Exposure index of each preset at its own pace, same order as `presets`. */
  previews: (number | null)[];
  onApplyPreset: (preset: PresetRoute) => void;
  waypoints: [number, number][];
  onSetWaypoints: (w: [number, number][]) => void;
  pace: number;
  onPace: (t: number) => void;
  result: StressTestResult | null;
  pending: boolean;
  sim: ExecutePlayback;
  contacts: HazardContact[];
  crossing: CrossingState;
  focusCallout: string | null;
  onFocus: (callout: string | null) => void;
  planA: PinnedPlan | null;
  comparison: RouteComparison | null;
  canAlternate: boolean;
  /** Why the one-click comparison chose these two routes. */
  pickNote: string | null;
  onPinPlanA: () => void;
  onCompareAlternate: () => void;
  onSwapPlans: () => void;
  onClearPlanA: () => void;
}

const KIND_LABEL: Record<string, string> = {
  OPERATOR_ZONE: 'Op zone',
  OP_SYNC_UTILITY: 'Op-sync utility',
  PLACEABLE_SETUP: 'Placeable',
  UTILITY_RAY: 'Aim ray',
};

const KIND_TONE: Record<string, string> = {
  OPERATOR_ZONE: 'is-threat',
  OP_SYNC_UTILITY: 'is-tell',
};

/** Scroll just enough to show `row` between the pinned console and the bottom of the pane. */
function scrollBelowPinned(pane: HTMLElement, row: HTMLElement, pinned: HTMLElement | null) {
  const view = pane.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const pinnedBottom = pinned ? parseFloat(getComputedStyle(pinned).top) + pinned.offsetHeight : 0;
  const above = box.top - (view.top + pinnedBottom + 8);
  const below = box.bottom - (view.bottom - 8);
  if (above < 0) pane.scrollTop += above;
  else if (below > 0) pane.scrollTop += Math.min(above, below);
}

/** Scroll the pane so the execute tools start right under the journey tabs. */
function revealTools(el: HTMLElement | null) {
  const pane = el?.closest<HTMLElement>('.stage-pane');
  if (el && pane) pane.scrollTop = el.offsetTop - (pane.querySelector<HTMLElement>('.journey')?.offsetHeight ?? 0);
}

export const ExecutePanel: React.FC<Props> = ({
  report,
  presets,
  previews,
  onApplyPreset,
  waypoints,
  onSetWaypoints,
  pace,
  onPace,
  result,
  pending,
  sim,
  contacts,
  crossing,
  focusCallout,
  onFocus,
  planA,
  comparison,
  canAlternate,
  pickNote,
  onPinPlanA,
  onCompareAlternate,
  onSwapPlans,
  onClearPlanA,
}) => {
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const body = useRef<HTMLDivElement | null>(null);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const running = sim.t !== null;
  // Mid-run the list folds to the live hazard; before and after, every counter-action is readable.
  const folding = running && (sim.playing || (sim.t ?? 0) < pace);
  const scored = !!result && result.verdict !== 'INSUFFICIENT_DATA' && waypoints.length >= 2;
  const liveKey = [...crossing.live].join(',');

  // Pressing play brings the cards, console and rows to the top of the pane. Only the pane
  // scrolls, so the map stays on screen when the layout is stacked on narrow windows.
  useEffect(() => {
    if (running) revealTools(body.current);
  }, [running]);

  // Pinning a plan brings the comparison, the routes and Plan B's score into view together.
  const pinned = !!planA;
  const wasPinned = useRef(pinned);
  useEffect(() => {
    if (pinned && !wasPinned.current) revealTools(body.current);
    wasPinned.current = pinned;
  }, [pinned]);

  // Keep the hazard the squad just met in view, below the pinned console.
  useEffect(() => {
    if (!running || liveKey === '') return;
    const row = rows.current[Number(liveKey.split(',')[0])];
    const pane = row?.closest<HTMLElement>('.stage-pane');
    if (row && pane) scrollBelowPinned(pane, row, consoleRef.current);
  }, [liveKey, running]);

  const unscored = useMemo(() => {
    if (!result || waypoints.length < 2) return [];
    return sightlineEntries(waypoints, report, pace).filter((e) => {
      const spot = report.operatorSpots[e.spotIndex];
      return !result.hazards.some((h) => h.kind === 'OPERATOR_ZONE' && h.u === spot.u && h.v === spot.v);
    });
  }, [result, waypoints, report, pace]);

  const termClass = (i: number) => {
    if (!running) return '';
    return crossing.live.has(i) ? 'is-live' : crossing.crossed.has(i) ? 'is-crossed' : 'is-pending';
  };

  return (
    <div className="pane-body exec" ref={body}>
      <RouteCompare
        planA={planA}
        comparison={comparison}
        canPin={waypoints.length >= 2}
        canAlternate={canAlternate}
        pickNote={pickNote}
        onPin={onPinPlanA}
        onAlternate={onCompareAlternate}
        onSwap={onSwapPlans}
        onClear={onClearPlanA}
      />
      <div className="exec-cards" role="group" aria-label="Preset executes">
        {presets.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className="exec-card"
            aria-pressed={p.pace === pace && sameRoute(p.waypoints, waypoints)}
            onClick={() => onApplyPreset(p)}
          >
            <span className="exec-card-main">
              <b>{p.label}</b>
              <small>
                {TEMPO_LABEL[p.tempo]} · <span className="num">T+{p.pace}s</span>
              </small>
            </span>
            <span className="exec-card-score" title="Exposure index of this route at its pace (heuristic)">
              <b className="num">{previews[i] ?? '–'}</b>
              <small>exposure</small>
            </span>
          </button>
        ))}
      </div>

      <div className="exec-tune">
        <label className="pace">
          <span>Hit pace</span>
          <input
            type="number"
            min={3}
            max={90}
            value={pace}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onPace(Math.max(3, Math.min(90, Math.round(v))));
            }}
            className="num"
            aria-label="Hit pace in seconds"
          />
          <span className="muted">s · click the map to add points</span>
        </label>
        <span className="exec-actions">
          <button type="button" className="btn btn-quiet" disabled={!waypoints.length} onClick={() => onSetWaypoints(waypoints.slice(0, -1))}>
            <RotateCcw size={13} /> Undo
          </button>
          <button type="button" className="btn btn-quiet" disabled={!waypoints.length} onClick={() => onSetWaypoints([])}>
            <Trash2 size={13} /> Clear <span className="num">{waypoints.length}</span>
          </button>
        </span>
      </div>

      {/* Transport and arithmetic stay pinned together while the penalty rows scroll under them. */}
      <div className="exec-console" ref={consoleRef}>
        <ExecuteTransport sim={sim} pace={pace} disabled={waypoints.length < 2} />
        {scored && result && (
          <section className={`exposure verdict-${result.verdict.toLowerCase()}`}>
            <span className="exposure-value display-56" title="Exposure index = 100 − safety score">
              {result.exposureIndex}
            </span>
            <div className="exposure-id">
              <span className="exposure-verdict">{result.verdictLabel}</span>
              <span className="exposure-label">
                Exposure index (heuristic) · <span className="num">{result.waypointsCount}</span>-point route at T+
                <span className="num">{result.executePaceSec}</span>s ·{' '}
                {result.totalHazardsFound > result.hazardsCount
                  ? `top ${result.hazardsCount} of ${result.totalHazardsFound} hazards scored`
                  : `${result.hazardsCount} hazards scored`}
              </span>
              <span className="formula-row">
                <span className="muted">Safety score</span>
                <code className={`formula num ${result.hazards.length >= 6 ? 'is-long' : ''}`} aria-label={result.penaltyFormula}>
                  100
                  {result.hazards.length === 0 && ' − 0'}
                  {result.hazards.map((h, i) => (
                    <React.Fragment key={i}>
                      {' − '}
                      <span className={`term term-${KIND_TONE[h.kind] ?? 'ink'} ${termClass(i)}`}>{h.penalty}</span>
                    </React.Fragment>
                  ))}
                  {' = '}
                  {result.safetyScore}
                </code>
              </span>
              {running && (
                <span className="tally" aria-live="polite">
                  Met <span className="num">{crossing.crossed.size}</span> of <span className="num">{result.hazardsCount}</span> · safety so
                  far <b className="num">{runningSafety(result.hazards, crossing.crossed)}</b>
                </span>
              )}
            </div>
          </section>
        )}
      </div>

      {waypoints.length < 2 ? (
        <p className="empty">Click at least 2 points on the map, or pick a route above.</p>
      ) : !result ? (
        <p className="empty">{pending ? 'Scoring route…' : 'No result.'}</p>
      ) : !scored ? (
        <section className="exposure is-insufficient">
          <div className="exposure-label">Exposure index (heuristic)</div>
          <div className="exposure-value display-56">n/a</div>
          <p className="exposure-verdict">{result.verdictLabel}</p>
          <code className="formula num">{result.penaltyFormula}</code>
        </section>
      ) : (
        <>
          {unscored.map((e) => (
            <p key={e.spotIndex} className="note">
              The route also enters the Op #{e.spotIndex + 1} sightline at T+<span className="num">{e.t.toFixed(1)}</span>s. Its perch is
              outside the scoring radius, so it adds no penalty.
            </p>
          ))}

          {result.hazards.length === 0 ? (
            <p className="empty">No historical Op zone, Op-sync cast, placeable setup, or high-volume aim ray near this route.</p>
          ) : (
            <ol className="hazards">
              {result.hazards.map((h, i) => {
                const met = running && crossing.crossed.has(i);
                const live = running && crossing.live.has(i);
                const open = !folding || live;
                const contact = contacts.find((c) => c.index === i);
                const timing = contact && met ? timingRead(report, h, contact.t) : null;
                return (
                  <li key={`${h.kind}-${h.callout}-${i}`} ref={(el) => void (rows.current[i] = el)} className={termClass(i)}>
                    <button
                      type="button"
                      className={`hazard ${focusCallout === h.callout ? 'is-focus' : ''}`}
                      onClick={() => onFocus(focusCallout === h.callout ? null : h.callout)}
                    >
                      <span className={`hazard-num num ${KIND_TONE[h.kind] ?? ''}`}>{i + 1}</span>
                      <span className="hazard-main">
                        <span className="hazard-meta">
                          {KIND_LABEL[h.kind] ?? h.kind} · segment <span className="num">{h.segmentIndex + 1}</span> · {h.severity.toLowerCase()}
                          {met && contact && (
                            <>
                              {' · '}
                              {contact.via === 'sightline' ? 'enters sightline' : contact.via === 'ray' ? 'meets aim ray' : 'closest'}{' '}
                              <span className="num">T+{contact.t.toFixed(1)}s</span>
                            </>
                          )}
                        </span>
                        <span className="hazard-title">{h.title}</span>
                        {open && <span className="hazard-detail">{h.detail}</span>}
                        {open && i < 4 && <span className="hazard-fix">{h.counterAction}</span>}
                        {open && timing && <span className={`hazard-timing ${timing.inWindow ? 'is-in' : ''}`}>{timing.text}</span>}
                      </span>
                      <span className="hazard-pen num">−{h.penalty}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          <p className="note">{result.honestyNote}</p>
          <p className="note">
            Playback moves one squad marker at an even pace to the last point at T+{pace}s. It does not simulate defenders and never changes
            the score.
          </p>
        </>
      )}
    </div>
  );
};
