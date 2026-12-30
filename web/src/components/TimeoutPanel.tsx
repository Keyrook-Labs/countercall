import React, { useMemo, useState } from 'react';
import { Check, Copy, Crosshair, X } from 'lucide-react';
import type { TeamMapReport } from '../types';
import { TIMEOUT_SITUATIONS, timeoutCall } from '../brief';
import { ciRange, liftsAbove, pct, plural } from '../format';
import type { CalledCallout } from '../lib/calloutLog';
import { executeEconomyLabel, executeTime, type TimeoutExecuteBrief } from '../lib/timeoutExecuteHandoff';
import { CiWhisker } from './CiWhisker';
import { TimeoutClock } from './TimeoutClock';
import { ExportPackButton, usePackExport } from './ExportPack';
import type { ScoutingPack } from '../lib/scoutingPack';
import type { ClockView, TimeoutPhaseKey } from '../lib/timeoutClock';
import type { CadenceLine } from '../lib/timeoutCadence';

interface Props {
  report: TeamMapReport;
  situationKey: string;
  onSituation: (key: string) => void;
  focusCallout: string | null;
  onFocus: (callout: string | null) => void;
  clock: ClockView;
  cadence: Record<TimeoutPhaseKey, CadenceLine>;
  onToggleClock: () => void;
  onResetClock: () => void;
  onBuildPack: () => Promise<ScoutingPack>;
  /** A pinned Plan A vs Plan B comparison goes into the pack. */
  hasComparison: boolean;
  /** Callouts checked off for this team, map and side. */
  called: readonly CalledCallout[];
  onToggleCalled: (phase: TimeoutPhaseKey) => void;
  onClearCalled: () => void;
  /** Checked-off calls on both sides of this map, all of which go into the pack. */
  packCalls: number;
  /** Execute Lab counter-utility plan pinned into this 60s Timeout. */
  pinnedExecute?: TimeoutExecuteBrief | null;
  hasPackExecute?: boolean;
  onEditExecute?: () => void;
  onClearExecute?: () => void;
}

export const TimeoutPanel: React.FC<Props> = ({
  report,
  situationKey,
  onSituation,
  focusCallout,
  onFocus,
  clock,
  cadence,
  onToggleClock,
  onResetClock,
  onBuildPack,
  hasComparison,
  called,
  onToggleCalled,
  onClearCalled,
  packCalls,
  pinnedExecute,
  hasPackExecute,
  onEditExecute,
  onClearExecute,
}) => {
  const [copiedExec, setCopiedExec] = useState(false);
  const pack = usePackExport(onBuildPack);
  const buckets = report.timeoutBuckets ?? {};
  const baseline = buckets.all ?? null;
  const baselineRate = baseline?.opProbCI.n ? baseline.opProbCI.rate : null;
  const active = buckets[situationKey] ?? null;
  const sit = TIMEOUT_SITUATIONS.find((s) => s.key === situationKey);
  const call = useMemo(() => timeoutCall(active, baseline, sit?.label ?? situationKey), [active, baseline, sit, situationKey]);

  const copyExecCall = () => {
    if (!pinnedExecute) return;
    navigator.clipboard?.writeText(pinnedExecute.commsLine).catch(() => {});
    setCopiedExec(true);
    window.setTimeout(() => setCopiedExec(false), 1800);
  };

  return (
    <div className="pane-body">
      <TimeoutClock
        view={clock}
        cadence={cadence}
        onToggle={onToggleClock}
        onReset={onResetClock}
        focusCallout={focusCallout}
        onFocus={onFocus}
        called={called}
        onToggleCalled={onToggleCalled}
        onClearCalled={onClearCalled}
      />
      {pinnedExecute && (
        <section className="timeout-exec-pin" aria-label="Pinned Execute Counter-Play">
          <div className="timeout-exec-head">
            <span className="timeout-exec-kicker">
              <Crosshair size={12} /> PINNED EXECUTE · {pinnedExecute.routeLabel} · {executeTime(pinnedExecute.paceSec)}
            </span>
            <span className="execute-economy num" title="Safety lift vs the same route without utility">
              {executeEconomyLabel(pinnedExecute.economy)}
            </span>
            <span className="timeout-exec-score num">
              Safety <b>{pinnedExecute.safetyScore}</b>
              {pinnedExecute.planADelta !== null && pinnedExecute.planADelta !== 0 && (
                <em className={pinnedExecute.planADelta > 0 ? 'is-gain' : 'is-cost'}>
                  {' '}({pinnedExecute.planADelta > 0 ? `+${pinnedExecute.planADelta} safer` : `${Math.abs(pinnedExecute.planADelta)} riskier`})
                </em>
              )}
            </span>
          </div>
          {pinnedExecute.rawPenalty !== null && (
            <p className="timeout-exec-math num">
              {pinnedExecute.rawPenalty} raw − {pinnedExecute.credit} counter credit = {pinnedExecute.finalPenalty} net penalty
            </p>
          )}
          {pinnedExecute.cues.length > 0 && (
            <ul className="timeout-exec-cues num">
              {pinnedExecute.cues.map((c, idx) => (
                <li key={`${c.kind}-${c.callout}-${idx}`} className={`is-${c.kind}`}>{c.summary}</li>
              ))}
            </ul>
          )}
          <div className="timeout-exec-actions">
            <button type="button" className="btn btn-quiet" onClick={copyExecCall}>
              {copiedExec ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy Call</>}
            </button>
            {onEditExecute && (
              <button type="button" className="btn btn-quiet" onClick={onEditExecute}>Edit in Execute Lab</button>
            )}
            {onClearExecute && (
              <button type="button" className="btn btn-quiet" aria-label="Clear pinned execute" onClick={onClearExecute}>
                <X size={12} />
              </button>
            )}
          </div>
        </section>
      )}
      <div className="pack-bar">
        <p className="pack-bar-text" role="status">
          {pack.status ||
            `Matchday pack: both sides, walk-forward, adaptation${hasComparison ? ', Plan A vs B' : ''}${
              packCalls ? `, ${plural(packCalls, 'call')}` : ''
            }`}
        </p>
        <ExportPackButton pack={pack} includesPinnedExecute={hasPackExecute} />
      </div>
      <section className="round-state-risk" aria-label="Round-state Op risk">
        <div className="bucket-heading">
          <h3 className="block-title">Round-state Op risk</h3>
          {baselineRate !== null && <span className="bucket-legend num">Baseline {pct(baselineRate)}</span>}
        </div>
        <ul className="buckets" role="listbox" aria-label="Round state">
          {TIMEOUT_SITUATIONS.map((s, i) => {
            const b = buckets[s.key];
            const ci = b?.opProbCI;
            const tick = s.key === 'all' ? null : baselineRate;
            const lift = liftsAbove(ci, tick);
            return (
              <li key={s.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={situationKey === s.key}
                  className={`bucket ${situationKey === s.key ? 'is-active' : ''}`}
                  disabled={!b}
                  onClick={() => onSituation(s.key)}
                  title={b ? s.hint : `${s.hint}. Not computed in this data build.`}
                >
                  <kbd>{i + 1}</kbd>
                  <span className="bucket-label">{s.label}</span>
                  <span className="bucket-n num">{b ? `n=${b.rounds}` : 'n/a'}</span>
                  {ci ? (
                    <span className="bucket-risk">
                      <span className={`rate-track bucket-track${lift ? ' is-lift' : ''}`} aria-hidden="true">
                        {ci.n > 0 && <span className="rate-fill" style={{ width: `${ci.rate * 100}%` }} />}
                        {tick !== null && <span className="bucket-baseline" style={{ left: `${tick * 100}%` }} />}
                      </span>
                      {ci.n > 0 ? (
                        <span className="bucket-readout num">
                          <b>{pct(ci.rate)}</b>
                          <small aria-label={`Wilson 95% CI ${ciRange(ci)}`} title="Wilson 95% confidence interval">{ciRange(ci)}</small>
                        </span>
                      ) : <span className="bucket-na muted">No sample</span>}
                    </span>
                  ) : (
                    <span className="muted bucket-na">not in this build</span>
                  )}
                  {lift && <span className="bucket-lift num" title="Wilson 95% lower bound exceeds the map-side baseline">Lift</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {active ? (
        <section className={`call call-${call.level}`} aria-live="polite">
          <div className="call-kicker">
            {sit?.label} · <span className="num">n={active.rounds}</span> rounds · {active.seriesCount} series · {active.confidence.toLowerCase()}
          </div>
          <p className="call-head">{call.headline}</p>
          {call.lines.length > 0 && (
            <ul className="call-lines">
              {call.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          <dl className="call-metrics">
            <dt>Op probability</dt>
            <dd>
              <CiWhisker ci={active.opProbCI} baseline={situationKey === 'all' ? null : baselineRate} tone="threat" label="Op probability" />
            </dd>
            <dt>Outlaw</dt>
            <dd>
              <CiWhisker ci={active.outlawProbCI} baseline={situationKey === 'all' ? null : baseline?.outlawProbCI.rate ?? null} tone="neutral" label="Outlaw probability" />
            </dd>
            <dt>Round win</dt>
            <dd>
              <CiWhisker ci={active.winCI} tone="neutral" label="Round win rate" />
            </dd>
            <dt>First kill</dt>
            <dd>
              <CiWhisker ci={active.firstKillCI} tone="neutral" label="First kill rate" />
            </dd>
          </dl>
        </section>
      ) : (
        <p className="empty">This round state is not available for this map side.</p>
      )}

      {active && (
        <div className="cols-2">
          <section className="block">
            <h3 className="block-title">Op anchors in this state</h3>
            {active.topOpCallouts.length === 0 ? (
              <p className="empty">No Operator rounds in this state.</p>
            ) : (
              <ul className="rows">
                {active.topOpCallouts.map((c, i) => (
                  <li key={c.callout}>
                    <button
                      type="button"
                      className={`row-btn ${focusCallout === c.callout ? 'is-focus' : ''}`}
                      onClick={() => onFocus(focusCallout === c.callout ? null : c.callout)}
                    >
                      <span className="num is-threat">{i + 1}</span>
                      <span>{c.callout}</span>
                      <span className="num muted">{c.count} rds</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="block">
            <h3 className="block-title">Opening tells (≤20s)</h3>
            {active.topOpeningTells.length === 0 ? (
              <p className="empty">No recurring early tells in this state.</p>
            ) : (
              <ul className="rows">
                {active.topOpeningTells.map((t) => (
                  <li key={t.tell} className="row-static">
                    <span>{t.tell}</span>
                    <span className="num muted">{t.count} rds</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
