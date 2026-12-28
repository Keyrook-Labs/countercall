import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Printer } from 'lucide-react';
import type { TeamItem } from '../types';
import { isAbortError } from '../api';
import { COPY_LABELS, createCopyFeedback, writeClipboard, type CopyState } from '../brief';
import { loadDossier, type Dossier, type DossierParams, type DossierSide, type DossierTimeoutCell } from '../dossier';
import { ciRange, pct, sideShort } from '../format';
import { TacticalMap } from './TacticalMap';
import { CiWhisker } from './CiWhisker';

interface Props {
  params: DossierParams;
  teams: TeamItem[];
  isDemo: boolean;
  onBack: () => void;
}

const SideBlock: React.FC<{ s: DossierSide }> = ({ s }) => {
  const r = s.report;
  return (
    <div className="dz-side">
      {r ? (
        <TacticalMap
          variant="print"
          title={sideShort(s.side)}
          mapKey={r.map.key}
          mapName={r.map.name}
          callouts={r.map.callouts}
          operatorSpots={r.operatorSpots}
          pairedSyncs={r.pairedUtilitySyncs}
          utilitySpots={r.utilitySpots}
          opRounds={r.operatorProfile.operatorRounds}
          layers={{ operators: true, sync: true, utilities: true }}
        />
      ) : (
        <div className="dz-missing">
          <b>{sideShort(s.side)}</b>
          <span>{s.sampleLine}</span>
        </div>
      )}
      {r && (
        <div className="dz-side-facts">
          <div className="dz-line">
            <span className="num">{s.sampleLine}</span>
          </div>
          <div className="dz-line">
            <span>Op rate</span>
            <CiWhisker ci={s.opRateCI} tone="threat" label={`${sideShort(s.side)} Op rate`} />
          </div>
          {s.topSpots.length === 0 ? (
            <div className="dz-line muted">No clustered Op anchor</div>
          ) : (
            <ol className="dz-spots">
              {s.topSpots.map((o) => (
                <li key={o.callout}>
                  <span className="num is-threat">{o.rank}</span> {o.callout}{' '}
                  <span className="num muted">
                    n={o.count} · {o.window}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {s.topCards[0] && (
            <p className="dz-card">
              <b>{s.topCards[0].headline}</b> {s.topCards[0].action}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

const Cell: React.FC<{ c: DossierTimeoutCell | null }> = ({ c }) =>
  c ? (
    <td className={`num ${c.lift ? 'is-threat' : ''}`}>
      {c.rounds === 0 ? (
        <span className="muted">n=0</span>
      ) : (
        <>
          {pct(c.opProbCI.rate)} <small>{ciRange(c.opProbCI)}</small> <small className="muted">n={c.rounds}</small>
          {c.lift && <b className="dz-lift"> lift</b>}
        </>
      )}
    </td>
  ) : (
    <td className="muted">n/a</td>
  );

export const DossierView: React.FC<Props> = ({ params, teams, isDemo, onBack }) => {
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const copyFeedback = useRef<ReturnType<typeof createCopyFeedback> | null>(null);
  if (!copyFeedback.current) copyFeedback.current = createCopyFeedback(setCopyState);
  useEffect(() => () => copyFeedback.current?.dispose(), []);
  const paramsKey = `${params.teamId}|${params.maps.join(',')}|${params.vsTeamId ?? ''}`;

  useEffect(() => {
    const ctrl = new AbortController();
    setDossier(null);
    setError(null);
    loadDossier(params, teams, isDemo, ctrl.signal)
      .then((d) => {
        if (!ctrl.signal.aborted) setDossier(d);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(String(err));
      });
    return () => ctrl.abort();
  }, [paramsKey, teams, isDemo]);

  const copyBrief = () => {
    if (!dossier) return;
    void copyFeedback.current?.copy(dossier.discordBrief, writeClipboard);
  };

  return (
    <div className="dossier">
      <div className="dz-toolbar no-print">
        <button type="button" className="btn btn-quiet" onClick={onBack}>
          <ArrowLeft size={14} /> Back to console
        </button>
        <span className="spacer" />
        <button type="button" className="btn" onClick={copyBrief} disabled={!dossier} aria-live="polite">
          {copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />} {copyState === 'idle' ? 'Copy Discord brief' : COPY_LABELS[copyState]}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={!dossier}>
          <Printer size={14} /> Print / PDF
        </button>
      </div>

      {error && <p className="empty no-print">Could not build the dossier: {error}</p>}
      {!dossier && !error && <p className="empty no-print">Building dossier…</p>}
      {dossier && dossier.pages.length === 0 && <p className="empty">No maps recorded for this team.</p>}

      {dossier?.pages.map((p) => (
        <article key={p.mapKey} className="dz-page">
          {dossier.watermark && (
            <div className="dz-watermark" aria-hidden="true">
              {dossier.watermark}
            </div>
          )}
          <header className="dz-head">
            <div>
              <div className="dz-kicker">Matchday coach dossier{dossier.vsTeamName ? ` · prep for ${dossier.vsTeamName}` : ''}</div>
              <h1 className="dz-title">
                {dossier.teamName} <span>·</span> {p.mapName}
              </h1>
            </div>
            {dossier.watermark && <div className="dz-flag">{dossier.watermark}</div>}
          </header>

          <div className="dz-grid">
            <SideBlock s={p.defense} />
            <SideBlock s={p.attack} />
            <div className="dz-aside">
              <h2 className="dz-h2">Timeout · Op probability (95% CI)</h2>
              <table className="dz-table">
                <thead>
                  <tr>
                    <th>Round state</th>
                    <th>DEF</th>
                    <th>ATK</th>
                  </tr>
                </thead>
                <tbody>
                  {p.timeoutRows.map((r) => (
                    <tr key={r.key}>
                      <td>{r.label}</td>
                      <Cell c={r.defense} />
                      <Cell c={r.attack} />
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="dz-foot">"lift" = CI lower bound above that side's all-rounds baseline (n ≥ 4).</p>

              <h2 className="dz-h2">Top Op holders</h2>
              {p.holders.length === 0 ? (
                <p className="muted">No sniper rounds.</p>
              ) : (
                <table className="dz-table">
                  <tbody>
                    {p.holders.map((h) => (
                      <tr key={`${h.side}-${h.player}-${h.weapon}`}>
                        <td>
                          <b>{h.player}</b> <span className="cap muted">{h.agent}</span>
                        </td>
                        <td>{sideShort(h.side)}</td>
                        <td className="cap">{h.weapon}</td>
                        <td className="num">{h.rounds} {h.rounds === 1 ? 'rd' : 'rds'}</td>
                        <td className="num">
                          WR {pct(h.roundWinCI.rate)} <small>{ciRange(h.roundWinCI)}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="dz-foot">Maps show cast origin & aim ray at cast time. Landing points are not recorded.</p>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
};
