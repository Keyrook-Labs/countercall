import React from 'react';
import { ArrowRight, ArrowUpRight, ShieldCheck } from 'lucide-react';
import type { LeagueBenchmark, MatchupReport, TeamMapReport } from '../types';
import { wfChip, wfForTag } from '../brief';
import { ciRange, pct } from '../format';
import { calibration, bestPick, rowDetail } from '../lib/calibration';
import { ANCHOR_RULE, PAIR_RULE, anchorChip, anchorText, isMixed } from '../lib/anchors';
import { adaptation } from '../lib/adaptation';
import { AdaptationStrip } from './AdaptationStrip';
import { CiWhisker } from './CiWhisker';

export type MatchupStatus = 'off' | 'no-squad' | 'same-team' | 'loading' | 'ready' | 'unavailable';

interface Props {
  report: TeamMapReport;
  matchup: MatchupReport | null;
  matchupStatus: MatchupStatus;
  squadName: string | null;
  focusCallout: string | null;
  onFocus: (callout: string | null) => void;
  onCounterInExecute: (callout: string) => void;
  benchmark: LeagueBenchmark | null;
  isDemo: boolean;
  onOpenMethodology: () => void;
}

function tagTone(tag: string): string {
  const t = tag.toUpperCase();
  if (t.includes('SYNC')) return 'is-tell';
  if (t.includes('OPERATOR')) return 'is-threat';
  return 'is-neutral';
}

export const ScoutPanel: React.FC<Props> = ({
  report,
  matchup,
  matchupStatus,
  squadName,
  focusCallout,
  onFocus,
  onCounterInExecute,
  benchmark,
  isDemo,
  onOpenMethodology,
}) => {
  const holders = report.operatorProfile.holders;
  const calib = calibration(report, benchmark, isDemo);
  // No squad, vs toggled off, or a self-matchup: there is nothing to compare, so the section is omitted.
  const showMatchup = matchupStatus === 'loading' || matchupStatus === 'ready' || matchupStatus === 'unavailable';
  return (
    <div className="pane-body">
      <button type="button" className={`wf-pill is-${calib.tone}`} onClick={onOpenMethodology} title={calib.tooltip}>
        <ShieldCheck size={14} aria-hidden="true" />
        <span className="wf-pill-head">
          <span className="wf-pill-k">Walk-forward</span>
          <span className="wf-pill-v">{calib.headline}</span>
        </span>
        <ArrowUpRight size={12} className="wf-pill-go" aria-label="Open Methodology" />
        {calib.rows.length > 0 && (
          <span className="wf-row wf-cols">
            <span>Top-2 next</span>
            <span title="Two random picks from the team's earlier labels">Chance</span>
            <span title="The team's two most frequent earlier picks">Team</span>
            <span title="The league's two most frequent earlier picks on this map-side">Meta</span>
            <span title="Team history shrunk toward league map meta (Empirical Bayes)">Blend</span>
            <span>{calib.rows.some((r) => r.blend) ? 'Blend 95% CI' : '95% CI'}</span>
          </span>
        )}
        {calib.rows.map((r) => {
          // League-wide counts run to thousands, so they print as rates with n beside the interval.
          const show = (hits: number) => (calib.scope === 'league' ? pct(hits / r.n) : `${hits}/${r.n}`);
          const pick = bestPick(r);
          return (
            <span key={r.label} className="wf-row" title={rowDetail(r)}>
              <span>{r.label}</span>
              <span className="num">{pct(r.chance)}</span>
              <span className="num">{show(r.hits)}</span>
              <span className="num">{r.metaHits !== null ? show(r.metaHits) : pct(r.mapMeta)}</span>
              <b className="num">{r.blend ? show(r.blend.hits) : '—'}</b>
              <span className="wf-ci">
                <CiWhisker
                  ci={pick.ci}
                  baseline={r.chance}
                  tone={r.beatsChance ? 'valid' : 'neutral'}
                  readout="none"
                  width={48}
                  label={`${r.label} ${r.blend ? 'blend ' : ''}top-2 hit rate`}
                />
                <span className="num">
                  {ciRange(pick.ci)}
                  {calib.scope === 'league' && ` n=${r.n}`}
                </span>
              </span>
            </span>
          );
        })}
      </button>

      <AdaptationStrip read={adaptation(report.seriesTimeline, report.operatorSpots.map((s) => s.callout))} onFocus={onFocus} />

      <ol className="brief">
        {report.counterCards.map((c, i) => {
          const wf = wfChip(wfForTag(report, c.tag));
          const focused = !!c.focusCallout && focusCallout === c.focusCallout;
          const counterCallout = c.focusCallout && (c.tag === 'OPERATOR COUNTER' ||
            report.operatorSpots.some((spot) => spot.callout === c.focusCallout)) ? c.focusCallout : null;
          return (
            <li key={`${c.priority}-${i}`} className={`brief-item ${focused ? 'is-focus' : ''}`}>
              <button
                type="button"
                className={`brief-btn${counterCallout ? ' has-counter' : ''}`}
                onClick={() => onFocus(focused ? null : c.focusCallout)}
                disabled={!c.focusCallout}
                aria-pressed={focused}
              >
                <span className={`brief-rank ${tagTone(c.tag)}`}>
                  <span className="num">{String(i + 1).padStart(2, '0')}</span>
                  <i className="brief-dot" aria-hidden="true" />
                </span>
                <span className="brief-main">
                  <span className="brief-tag">{c.tag.toLowerCase()}</span>
                  <span className="brief-head">{c.headline}</span>
                  <span className="brief-action">{c.action}</span>
                  <span className="brief-well">
                    <span className="brief-evidence">{c.evidence}</span>
                    <span className="brief-chips">
                      <span className="chip">{c.confidence.toLowerCase()}</span>
                      <span className={`chip ${wf.validated ? 'chip-valid' : ''}`} title={c.repeatability}>
                        {wf.label}
                      </span>
                      {c.anchorMix && (
                        <span
                          className={`chip ${isMixed(c.anchorMix) ? 'chip-mixed' : ''}`}
                          title={`${anchorText(c.anchorMix)}. ${ANCHOR_RULE}${c.tag.includes('SYNC') ? ` ${PAIR_RULE}` : ''}`}
                        >
                          {anchorChip(c.anchorMix)}
                        </span>
                      )}
                    </span>
                  </span>
                </span>
              </button>
              {counterCallout && (
                <button type="button" className={`btn brief-counter${i === 0 ? ' is-primary clip-corner' : ''}`} onClick={(event) => {
                  event.stopPropagation();
                  onCounterInExecute(counterCallout);
                }}>
                  Counter in Execute Lab <ArrowRight size={15} strokeWidth={2.5} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ol>

      <section className="block">
        <h3 className="block-title">Operator holders</h3>
        {holders.length === 0 ? (
          <p className="empty">No sniper rounds recorded on this side.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Weapon</th>
                <th>Rounds</th>
                <th>Round WR</th>
                <th>FK / FD</th>
                <th>Spots</th>
              </tr>
            </thead>
            <tbody>
              {holders.map((h) => (
                <tr key={`${h.player}-${h.weapon}`}>
                  <td>
                    <b>{h.player}</b> <span className="muted cap">{h.agent}</span>
                  </td>
                  <td className="cap">{h.weapon}</td>
                  <td className="num">{h.rounds}</td>
                  <td>
                    <CiWhisker ci={h.roundWinCI} tone="neutral" label="Round win rate" />
                  </td>
                  <td className="num">
                    {pct(h.firstKillRate)} / {pct(h.firstDeathRate)}
                  </td>
                  <td>
                    {h.topCallouts.map((c, i) => (
                      <button key={c.callout} type="button" className="link" onClick={() => onFocus(c.callout)}>
                        {c.callout} <span className="num">{c.count}</span>
                        {i < h.topCallouts.length - 1 ? ',' : ''}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <details className="fold">
        <summary>
          Opening utility <span className="num muted">{report.utilitySpots.length}</span>
        </summary>
        <p className="note">{report.validation.spatialHonestyNote}</p>
        <table className="table">
          <thead>
            <tr>
              <th>Agent · ability</th>
              <th>Cast origin</th>
              <th>Casts</th>
              <th>Timing</th>
              <th>Op-paired</th>
            </tr>
          </thead>
          <tbody>
            {report.utilitySpots.map((u, i) => (
              <tr key={`${u.ability}-${u.callout}-${i}`} className="is-clickable" onClick={() => onFocus(u.callout)}>
                <td>
                  <span className="cap">{u.agent}</span> <span className="muted">{u.abilityLabel}</span>
                </td>
                <td>{u.callout}</td>
                <td className="num">
                  {u.count} <small>({u.seriesCount} ser)</small>
                </td>
                <td className="num">
                  {u.medianT}s <small>{u.p25T}–{u.p75T}</small>
                </td>
                <td className="num">{u.opPairedCount > 0 ? u.opPairedCount : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {showMatchup && (
        <details className="fold" open={matchupStatus === 'ready' && (matchup?.calloutCollisions.length ?? 0) > 0}>
          <summary>
            Matchup collisions{squadName ? ` vs ${squadName}` : ''}{' '}
            {matchupStatus === 'ready' && <span className="num muted">{matchup?.calloutCollisions.length ?? 0}</span>}
          </summary>
          {matchupStatus === 'loading' && <p className="empty">Loading matchup…</p>}
          {matchupStatus === 'unavailable' && <p className="empty">No matchup data for both teams on this map and side.</p>}
          {matchupStatus === 'ready' && matchup && (
            <>
              <p className="note">
                {squadName} <span className="num">n={matchup.ours.sample.roundsCount}</span> {matchup.ourSide} rounds ·{' '}
                opponent <span className="num">n={matchup.opponent.sample.roundsCount}</span> {matchup.opponentSide} rounds
              </p>
              {matchup.calloutCollisions.length === 0 ? (
                <p className="empty">None of your opening utility lands on their top Operator anchors' callouts.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Callout</th>
                      <th>Their threat</th>
                      <th>Your tool</th>
                      <th>Δ timing</th>
                      <th>Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matchup.calloutCollisions.map((c, i) => (
                      <tr key={`${c.callout}-${i}`} className="is-clickable" onClick={() => onFocus(c.callout)}>
                        <td>{c.callout}</td>
                        <td className="muted">{c.opponentThreat}</td>
                        <td>{c.ourExistingTool}</td>
                        <td className="num">{c.timingDeltaSec >= 0 ? `+${c.timingDeltaSec}` : c.timingDeltaSec}s</td>
                        <td>{c.verdict.replace(/_/g, ' ').toLowerCase()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </details>
      )}
    </div>
  );
};
