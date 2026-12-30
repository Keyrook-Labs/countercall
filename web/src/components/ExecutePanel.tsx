import React, { useEffect, useRef } from 'react';
import { Check, Circle, Copy, Crosshair, RotateCcw, Send, ShieldCheck, Trash2, X, Zap } from 'lucide-react';
import { SAFETY_FLOOR } from '../api';
import type { CounterKind, CounterRead, CounterUtility, StressTestResult, TeamMapReport } from '../types';
import { TEMPO_LABEL, type PresetRoute } from '../presets';
import { runningSafety, timingRead, type CrossingState, type HazardContact } from '../lib/executePlayback';
import { ExecuteTransport, type ExecutePlayback } from './ExecuteTransport';
import { RouteCompare } from './RouteCompare';
import { describeHazard, sameRoute, type PinnedPlan, type RouteComparison } from '../lib/routeCompare';
import { COUNTER_LABEL, COUNTER_LIMIT, counterActive } from '../lib/sightline';
import { ciRange } from '../format';
import { executeEconomyLabel, scoredCounterEconomy } from '../lib/timeoutExecuteHandoff';
import { DEFAULT_COUNTER_BUDGET, type OptimalCounterPlan } from '../lib/counterWhiteboard';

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
  whiteboard?: {
    tool: CounterKind | null;
    onTool: (kind: CounterKind) => void;
    suggestion: CounterUtility | null;
    onSuggest: () => void;
    optimalPlan?: OptimalCounterPlan | null;
    budget?: number;
    onBudget?: (credits: number) => void;
    onOptimize?: () => void;
    onRemove: (index: number) => void;
    onTiming: (index: number, start: number) => void;
    note: string;
    onSendToTimeout?: () => void;
    onCopyComms?: () => void;
    commsCopied?: boolean;
  };
}

const KIND_LABEL: Record<string, string> = {
  OPERATOR_ZONE: 'Op zone',
  OP_SIGHTLINE: 'Op aim wedge',
  OP_SYNC_UTILITY: 'Op-sync utility',
  PLACEABLE_SETUP: 'Placeable',
  UTILITY_RAY: 'Aim ray',
};

const KIND_TONE: Record<string, string> = {
  OPERATOR_ZONE: 'is-threat',
  OP_SIGHTLINE: 'is-threat',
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

function counterStatus(counter: CounterRead): string {
  const { crossingSec, zoneArrivalSec, wedgeCredit, zoneCredit } = counter;
  if (counter.kind === 'flash') {
    if (crossingSec === null) return 'No wedge crossing';
    if (crossingSec < counter.startSec) return `T+${crossingSec}s crossing before flash`;
    if (crossingSec > counter.endSec) return `T+${crossingSec}s crossing after flash`;
    return `T+${crossingSec}s crossing in flash · ${wedgeCredit} wedge credit`;
  }
  if (!counter.blocksLine) return 'Smoke misses the scored sightline';
  const arrival = crossingSec ?? zoneArrivalSec;
  const crossing = arrival === null ? '' : `T+${arrival}s ${crossingSec === null ? 'zone arrival' : 'crossing'} ${counterActive(arrival, counter) ? 'in' : 'outside'} smoke · `;
  return `${crossing}${wedgeCredit} wedge + ${zoneCredit} zone credit`;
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
  whiteboard,
}) => {
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const body = useRef<HTMLDivElement | null>(null);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const running = sim.t !== null;
  // Mid-run the list folds to the live hazard; before and after, every counter-action is readable.
  const folding = running && (sim.playing || (sim.t ?? 0) < pace);
  const scored = !!result && result.verdict !== 'INSUFFICIENT_DATA' && waypoints.length >= 2;
  const economy = result?.mitigation ? scoredCounterEconomy(result) : null;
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

  const penaltyTotal = result?.hazards.reduce((sum, h) => sum + h.penalty, 0) ?? 0;
  const metTotal = result?.hazards.reduce((sum, h, i) => (crossing.crossed.has(i) ? sum + h.penalty : sum), 0) ?? 0;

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
          <span className="muted">s · {whiteboard?.tool ? 'map places counter-utility' : 'click the map to add points'}</span>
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

      {whiteboard && scored && (
        <section className="exec-whiteboard" aria-label="Anti-Op Counter-Utility Whiteboard">
          <div className="exec-counter-head">
            <h3>Anti-Op Counter-Utility Whiteboard</h3>
            <div className="execute-economy-readout">
              <span className="num muted">{result?.mitigation?.counters.length ?? 0}/{COUNTER_LIMIT}</span>
              {whiteboard.onBudget && (
                <span className="exec-budget-pills" role="group" aria-label="Counter-utility credit budget">
                  {([['Eco', 250], ['Std', 450], ['Full', 500]] as const).map(([label, cr]) => (
                    <button
                      key={cr}
                      type="button"
                      className="exec-budget-pill"
                      aria-pressed={(whiteboard.budget ?? DEFAULT_COUNTER_BUDGET) === cr}
                      onClick={() => whiteboard.onBudget?.(cr)}
                    >
                      {label} ≤{cr}
                    </button>
                  ))}
                </span>
              )}
              {economy && <span className="execute-economy num" title="Safety lift vs the same route without utility">{executeEconomyLabel(economy)}</span>}
            </div>
          </div>
          <div className="exec-counter-tools" role="group" aria-label="Counter-utility placement">
            {whiteboard.onOptimize && (
              <button className="btn exec-counter-optimize" id="optimize-counter-plan" type="button" onClick={whiteboard.onOptimize} disabled={!whiteboard.optimalPlan}
                title={whiteboard.optimalPlan
                  ? `Best ≤${whiteboard.budget ?? DEFAULT_COUNTER_BUDGET} cr counter: +${whiteboard.optimalPlan.safetyGain} safety (${executeEconomyLabel(whiteboard.optimalPlan.economy)}) and pins baseline as Plan A`
                  : 'No counter-utility placement improves safety on this route'}>
                <ShieldCheck size={13} /> Optimize (≤{whiteboard.budget ?? DEFAULT_COUNTER_BUDGET} cr)
              </button>
            )}
            <button className="btn exec-counter-suggest" type="button" onClick={whiteboard.onSuggest} disabled={!whiteboard.suggestion}
              title={whiteboard.suggestion ? COUNTER_LABEL[whiteboard.suggestion.kind] + ' at ' + report.operatorSpots[whiteboard.suggestion.perchIndex].callout
                : 'Requires an exposed scored aim wedge and a free slot'}>
              <Crosshair size={13} /> Counter Top Op Wedge
            </button>
            {(['smoke', 'flash'] as const).map((kind) => {
              const Icon = kind === 'smoke' ? Circle : Zap;
              return (
                <button className={`btn btn-quiet exec-counter-tool is-${kind}`} key={kind} type="button"
                  aria-pressed={whiteboard.tool === kind} onClick={() => whiteboard.onTool(kind)}>
                  <Icon size={13} /> {COUNTER_LABEL[kind]}
                </button>
              );
            })}
          </div>
          {whiteboard.tool && <p className="exec-counter-help">Select an Op perch to toggle, or click the map to place.</p>}
          {whiteboard.note && <p className="exec-counter-help" role="status">{whiteboard.note}</p>}
          {result?.mitigation && (
            <ul className="exec-counter-list">
              {result.mitigation.counters.map((c, i) => {
                const name = `${COUNTER_LABEL[c.kind]} at ${report.operatorSpots[c.perchIndex].callout}`;
                return (
                  <li className={`is-${c.kind}`} key={`${c.kind}-${c.perchIndex}`}>
                    <span className="exec-counter-read"><b>{name}</b><small>{counterStatus(c)}</small></span>
                    <label className="exec-counter-time num">
                      T+<input type="number" aria-label={`Start time for ${name}`} min={0} max={95} step={0.1} value={Number(c.startSec.toFixed(1))}
                        onChange={(e) => {
                          if (Number.isFinite(e.target.valueAsNumber)) whiteboard.onTiming(i, e.target.valueAsNumber);
                        }} />–{c.endSec.toFixed(1)}s
                    </label>
                    <button className="btn btn-quiet exec-counter-remove" type="button" aria-label={`Remove ${name}`} onClick={() => whiteboard.onRemove(i)}>
                      <X size={13} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {(whiteboard.onSendToTimeout || whiteboard.onCopyComms) && (
            <div className="exec-handoff">
              {whiteboard.onSendToTimeout && (
                <button type="button" className="btn exec-handoff-btn" id="send-to-timeout" onClick={whiteboard.onSendToTimeout}>
                  <Send size={13} /> Send to 60s Timeout
                </button>
              )}
              {whiteboard.onCopyComms && (
                <button type="button" className="btn btn-quiet" id="copy-comms-call" onClick={whiteboard.onCopyComms}>
                  {whiteboard.commsCopied ? <><Check size={13} /> Copied Call</> : <><Copy size={13} /> Copy Comms Call</>}
                </button>
              )}
            </div>
          )}
        </section>
      )}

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
                <code className="formula num">{result.penaltyFormula}</code>
              </span>
              {result.mitigation && (
                <span className="exec-counter-arithmetic num">
                  Raw {result.mitigation.rawPenalty} − {result.mitigation.credit} counter credit = {result.mitigation.finalPenalty} penalty
                </span>
              )}
              {result.hazards.length > 0 && (
                <span className={`penalty-terms num ${result.hazards.length >= 6 ? 'is-long' : ''}`}>
                  <span className="muted">Penalties </span>
                  {result.hazards.map((h, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && ' + '}
                      <span className={`term term-${KIND_TONE[h.kind] ?? 'ink'} ${termClass(i)}`}>{h.penalty}</span>
                    </React.Fragment>
                  ))}
                  {result.hazards.length > 1 && ` = ${penaltyTotal}`}
                </span>
              )}
              {running && (
                <span className="tally" aria-live="polite">
                  Met <span className="num">{crossing.crossed.size}</span> of <span className="num">{result.hazardsCount}</span> · safety so
                  far <b className="num">{runningSafety(result.hazards, crossing.crossed)}</b>
                  {metTotal > 100 - SAFETY_FLOOR && ` (floor ${SAFETY_FLOOR})`}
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
          {result.hazards.length === 0 ? (
            <p className="empty">No historical Op zone, aim wedge, Op-sync cast, placeable setup, or high-volume aim ray on this route.</p>
          ) : (
            <ol className="hazards">
              {result.hazards.map((h, i) => {
                const met = running && crossing.crossed.has(i);
                const live = running && crossing.live.has(i);
                const open = !folding || live;
                const contact = contacts.find((c) => c.index === i);
                const timing = contact && met ? timingRead(report, h, contact.t) : null;
                const counter = h.counterIndex === undefined ? null : result.mitigation?.counters[h.counterIndex];
                const wf = report.validation.operatorWalkForward;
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
                        {open && i < 4 && h.penalty > 0 && <span className="hazard-fix">{h.counterAction}</span>}
                        {counter && h.rawPenalty !== undefined && (
                          <span className="hazard-counter num">
                            {COUNTER_LABEL[counter.kind]} · {h.rawPenalty} − {h.rawPenalty - h.penalty} = {h.penalty}
                          </span>
                        )}
                        {open && counter && (
                          <span className="hazard-detail">
                            {h.kind === 'OPERATOR_ZONE' && `${describeHazard(report, h).evidence} · `}
                            {wf.evaluatedSeries ? `Op perch walk-forward top-2 ${wf.top2Hits}/${wf.evaluatedSeries} (Wilson 95% CI ${ciRange(wf.top2Wilson)})`
                              : 'Op perch walk-forward requires more series'}
                          </span>
                        )}
                        {open && timing && <span className={`hazard-timing ${timing.inWindow ? 'is-in' : ''}`}>{timing.text}</span>}
                      </span>
                      <span className="hazard-pen num">{h.penalty > 0 ? `−${h.penalty}` : 0}</span>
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
