import React from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { StressTestResult } from '../types';
import type { PresetRoute } from '../presets';

interface Props {
  presets: PresetRoute[];
  waypoints: [number, number][];
  onSetWaypoints: (w: [number, number][]) => void;
  pace: number;
  onPace: (t: number) => void;
  result: StressTestResult | null;
  pending: boolean;
  focusCallout: string | null;
  onFocus: (callout: string | null) => void;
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

export const ExecutePanel: React.FC<Props> = ({
  presets,
  waypoints,
  onSetWaypoints,
  pace,
  onPace,
  result,
  pending,
  focusCallout,
  onFocus,
}) => {
  return (
    <div className="pane-body">
      <section className="block">
        <div className="exec-tools">
          {presets.map((p) => (
            <button key={p.id} type="button" className="btn" onClick={() => onSetWaypoints(p.waypoints)}>
              {p.label}
            </button>
          ))}
          <span className="exec-actions">
          <button type="button" className="btn btn-quiet" disabled={!waypoints.length} onClick={() => onSetWaypoints(waypoints.slice(0, -1))}>
            <RotateCcw size={13} /> Undo
          </button>
          <button type="button" className="btn btn-quiet" disabled={!waypoints.length} onClick={() => onSetWaypoints([])}>
            <Trash2 size={13} /> Clear <span className="num">{waypoints.length}</span>
          </button>
          </span>
        </div>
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
          <span className="muted">s · drag the blue marker on the round clock</span>
        </label>
      </section>

      {waypoints.length < 2 ? (
        <p className="empty">Click at least 2 points on the map, or pick a route above.</p>
      ) : !result ? (
        <p className="empty">{pending ? 'Scoring route…' : 'No result.'}</p>
      ) : result.verdict === 'INSUFFICIENT_DATA' ? (
        <section className="exposure is-insufficient">
          <div className="exposure-label">Exposure index (heuristic)</div>
          <div className="exposure-value display-56">n/a</div>
          <p className="exposure-verdict">{result.verdictLabel}</p>
          <code className="formula num">{result.penaltyFormula}</code>
        </section>
      ) : (
        <>
          <section className={`exposure verdict-${result.verdict.toLowerCase()}`}>
            <div className="exposure-label">Exposure index (heuristic)</div>
            <div className="exposure-row">
              <span className="exposure-value display-56">{result.exposureIndex}</span>
              <span className="exposure-verdict">{result.verdictLabel}</span>
            </div>
            <div className="formula-row">
              <span className="muted" title="Exposure index = 100 − safety score">Safety score</span>
              <code className="formula num">{result.penaltyFormula}</code>
            </div>
            <p className="note">
              <span className="num">{result.waypointsCount}</span>-point route at T+<span className="num">{result.executePaceSec}</span>s ·{' '}
              {result.totalHazardsFound > result.hazardsCount
                ? `top ${result.hazardsCount} of ${result.totalHazardsFound} hazards scored`
                : `${result.hazardsCount} hazards scored`}
            </p>
          </section>

          {result.hazards.length === 0 ? (
            <p className="empty">No historical Op zone, Op-sync cast, placeable setup, or high-volume aim ray near this route.</p>
          ) : (
            <ol className="hazards">
              {result.hazards.map((h, i) => (
                <li key={`${h.kind}-${h.callout}-${i}`}>
                  <button
                    type="button"
                    className={`hazard ${focusCallout === h.callout ? 'is-focus' : ''}`}
                    onClick={() => onFocus(focusCallout === h.callout ? null : h.callout)}
                  >
                    <span className={`hazard-num num ${KIND_TONE[h.kind] ?? ''}`}>{i + 1}</span>
                    <span className="hazard-main">
                      <span className="hazard-meta">
                        {KIND_LABEL[h.kind] ?? h.kind} · segment <span className="num">{h.segmentIndex + 1}</span> · {h.severity.toLowerCase()}
                      </span>
                      <span className="hazard-title">{h.title}</span>
                      <span className="hazard-detail">{h.detail}</span>
                      {i < 4 && <span className="hazard-fix">{h.counterAction}</span>}
                    </span>
                    <span className="hazard-pen num">−{h.penalty}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          <p className="note">{result.honestyNote}</p>
        </>
      )}
    </div>
  );
};
