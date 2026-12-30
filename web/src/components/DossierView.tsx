import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Link2, Printer } from 'lucide-react';
import type { LeagueBenchmark, SelfScoutAudit, TeamItem } from '../types';
import { fetchOwnMapReports, isAbortError } from '../api';
import { createCopyFeedback, writeClipboard, type CopyState } from '../brief';
import {
  DOSSIER_SETUPS,
  buildDossierBrief,
  buildDossierLink,
  loadDossier,
  type Dossier,
  type DossierPage,
  type DossierParams,
  type DossierSide,
  type DossierTimeoutCell,
} from '../dossier';
import { ciRange, pct, plural, sideShort, wilson } from '../format';
import {
  NEEDS_SERIES,
  adaptationSummary,
  oneSeriesNote,
  trendLabel,
  type HalfRead,
  type PerchCall,
} from '../lib/adaptation';
import { bestPick, rowDetail, type WfRow } from '../lib/calibration';
import type { CalloutLog } from '../lib/calloutLog';
import { selfScoutAudit } from '../lib/selfScout';
import { buildScoutingPack, type PinnedComparison } from '../lib/scoutingPack';
import { executeEconomyLabel, executeTime, type ScopedExecuteBrief, type TimeoutExecuteBrief } from '../lib/timeoutExecuteHandoff';
import { ExportPackButton, usePackExport } from './ExportPack';
import { TacticalMap } from './TacticalMap';

interface Props {
  params: DossierParams;
  teams: TeamItem[];
  benchmark: LeagueBenchmark | null;
  isDemo: boolean;
  /** Plan A vs Plan B from the Execute Lab, added to the pack of the map it was pinned on. */
  comparison: PinnedComparison | null;
  pinnedExecute?: ScopedExecuteBrief | null;
  /** Callouts checked off in the 60s timeout, added to the pack of their map. */
  calloutLog: CalloutLog;
  ownTeamId?: string | null;
  onBack: () => void;
}

/** A4 landscape at 96 CSS px per inch. */
const PAGE_W = 1122.5;
const PAGE_H = 793.7;
const TOOLBAR_H = 48;

const BRIEF_LABELS: Record<CopyState, string> = { idle: 'Copy Discord Brief', copied: 'Copied brief', failed: 'Copy failed' };
const LINK_LABELS: Record<CopyState, string> = { idle: 'Copy View Link', copied: 'Copied link', failed: 'Copy failed' };

/** On screen, one whole A4 page fits under the toolbar. Printing ignores this. */
function useSheetFit(): number {
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const measure = () => {
      const scale = Math.min(1, (window.innerWidth - 32) / PAGE_W, (window.innerHeight - TOOLBAR_H - 24) / PAGE_H);
      setFit(Math.max(0.6, Math.floor(scale * 1000) / 1000));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return fit;
}

function useCopyState(): [CopyState, (text: string) => void] {
  const [state, setState] = useState<CopyState>('idle');
  const feedback = useRef<ReturnType<typeof createCopyFeedback> | null>(null);
  if (!feedback.current) feedback.current = createCopyFeedback(setState);
  useEffect(() => () => feedback.current?.dispose(), []);
  return [state, (text) => void feedback.current?.copy(text, writeClipboard)];
}

const OpHalf: React.FC<{ h: HalfRead }> = ({ h }) => (
  <td className="num">
    {pct(h.opRateCI.rate)} <small>{ciRange(h.opRateCI)} n={h.rounds}</small>
  </td>
);

const PerchHalf: React.FC<{ call: PerchCall | null; h: HalfRead }> = ({ call, h }) => (
  <td>
    {call ? (
      <>
        {call.callout}{' '}
        <span className="num">
          {call.count}/{h.sniperRounds} <small>{ciRange(wilson(call.count, h.sniperRounds))}</small>
        </span>
      </>
    ) : (
      <span className="muted num">no #1 · {plural(h.sniperRounds, 'rd')}</span>
    )}
  </td>
);

/** Early vs recent series for one side, pinned to the foot of its column. */
const Adapt: React.FC<{ s: DossierSide }> = ({ s }) => {
  const a = s.adaptation;
  if (!a) return null;
  if (a.status === 'needs_series') {
    return (
      <p className="dz-adapt dz-none">
        Early vs recent: {NEEDS_SERIES}, this side has {a.seriesCount}.
      </p>
    );
  }
  const note = oneSeriesNote(a);
  return (
    <table className="dz-table dz-adapt" title={adaptationSummary(a)}>
      <thead>
        <tr>
          <th>Early vs recent</th>
          <th>{a.early.tags}</th>
          <th>{a.recent.tags}</th>
          <th>Shift</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Op buy</td>
          <OpHalf h={a.early} />
          <OpHalf h={a.recent} />
          <td>
            <b>{trendLabel(a)}</b>
          </td>
        </tr>
        <tr>
          <td>#1 perch</td>
          <PerchHalf call={a.perch.early} h={a.early} />
          <PerchHalf call={a.perch.recent} h={a.recent} />
          <td>
            <b>{a.perch.status}</b>
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={4}>
            Op change {a.separated ? 'beyond' : 'within'} sampling noise.{note && ` ${note}.`}
          </td>
        </tr>
      </tfoot>
    </table>
  );
};

const SideColumn: React.FC<{ s: DossierSide }> = ({ s }) => {
  const r = s.report;
  const tag = sideShort(s.side);
  return (
    <section className="dz-side" aria-label={s.side === 'defender' ? 'Their defense' : 'Their attack'}>
      <header className="dz-side-head">
        <b>{tag}</b>
        <span>{s.side === 'defender' ? 'Their defense' : 'Their attack'}</span>
        <span className="num dz-side-n">{s.sampleLine}</span>
      </header>
      {r ? (
        <>
          <TacticalMap
            variant="print"
            mapKey={r.map.key}
            mapName={`${r.map.name} ${tag}`}
            callouts={r.map.callouts}
            operatorSpots={r.operatorSpots}
            pairedSyncs={r.pairedUtilitySyncs}
            utilitySpots={r.utilitySpots}
            opRounds={r.operatorProfile.operatorRounds}
            layers={{ operators: true, sync: true, utilities: false }}
            maxSyncs={DOSSIER_SETUPS}
            letterSyncs
          />
          <p className="dz-legend">
            <span>
              <i className="sw-wedge" />{' '}
              {s.topSpots.some((o) => o.wedge) ? 'Op wedge: recorded aim, not range' : 'No Op wedge: too few matching aims'}
            </span>
            <span>
              <i className="dz-ray" /> Cast origin & aim ray
            </span>
          </p>

          <h3 className="dz-h3">{s.pooledSnipers ? 'Sniper perches' : 'Op perches'}</h3>
          {s.topSpots.length === 0 ? (
            <p className="dz-none">No clustered Op anchor</p>
          ) : (
            <ol className="dz-list">
              {s.topSpots.map((o) => (
                <li key={`${o.rank}-${o.callout}`}>
                  <i className="dz-n num">{o.rank}</i>
                  <span>
                    <b>{o.callout}</b> at {o.window}
                    {o.wedge && <span className="dz-wedge num"> · wedge {o.wedge}</span>}
                    <small className="num">
                      {o.share} · {plural(o.seriesCount, 'series', 'series')}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          )}

          <h3 className="dz-h3">
            Paired setups <span>{s.setups.some((p) => p.mixedTiming) ? '† not all contact-timed' : 'cast near sniper timing'}</span>
          </h3>
          {s.setups.length === 0 ? (
            <p className="dz-none">No recurring Op-sync cast</p>
          ) : (
            <ol className="dz-list">
              {s.setups.map((p) => (
                <li key={p.letter}>
                  <i className="dz-l num">{p.letter}</i>
                  <span>
                    <b>{p.name}</b> from {p.from}
                    {p.to ? ` → ${p.to}` : ''}
                    <small className="num">
                      {p.time}
                      {p.mixedTiming && '†'} · {p.share}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          )}
          <Adapt s={s} />
        </>
      ) : (
        <div className="dz-missing">
          <b>{tag}</b>
          <span>{s.sampleLine}</span>
        </div>
      )}
    </section>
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

/** Chance, team history, map meta and the blend for one side and habit, on the same held-out series. */
const WfLine: React.FC<{ label: string; r: WfRow }> = ({ label, r }) => (
  <tr title={rowDetail(r)}>
    <td>{label}</td>
    <td className="num muted">{pct(r.chance)}</td>
    <td className="num">
      {r.hits}/{r.n}
    </td>
    <td className="num">{r.metaHits !== null ? `${r.metaHits}/${r.n}` : '—'}</td>
    <td className={`num dz-blend ${r.beatsChance ? 'is-valid' : ''}`}>
      {r.blend ? `${r.blend.hits}/${r.n}` : '—'} <small>{ciRange(bestPick(r).ci)}</small>
    </td>
  </tr>
);

const WalkForward: React.FC<{ page: DossierPage; league: WfRow[] }> = ({ page, league }) => {
  const sides = [page.defense, page.attack];
  // Both sides usually fail for the same reason, so it is printed once.
  const notes = new Map<string, string[]>();
  for (const s of sides) {
    if (s.walkForwardNote) notes.set(s.walkForwardNote, [...(notes.get(s.walkForwardNote) ?? []), sideShort(s.side)]);
  }
  // An untested side gets a sentence below instead of empty rows: the page has no height to spare.
  const rows = sides.flatMap((s) => s.walkForward.map((r) => ({ key: `${sideShort(s.side)} ${r.label}`, r })));
  const rate = (w: WfRow) => {
    const share = (hits: number) => Math.round((hits / w.n) * 100);
    return `${w.blend ? share(w.blend.hits) : '—'}/${share(w.hits)}/${w.mapMeta === null ? '—' : Math.round(w.mapMeta * 100)}/${pct(w.chance)}`;
  };
  return (
    <section>
      <h2 className="dz-h2">Walk-forward · next-series top-2 hits</h2>
      {rows.length > 0 && (
        <table className="dz-table dz-wf">
          <thead>
            <tr>
              <th>Predicting</th>
              <th>Chance</th>
              <th>Team</th>
              <th>Meta</th>
              <th>Blend · 95% CI</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, r }) => (
              <WfLine key={key} label={key} r={r} />
            ))}
          </tbody>
        </table>
      )}
      <p className="dz-foot">
        Strictly earlier series only. Blend = team history shrunk toward map meta.
        {[...notes].map(([note, tags]) => ` ${tags.join(' & ')} ${note.charAt(0).toLowerCase()}${note.slice(1)}.`)}
        {league.length > 0 && ` League blend/team/meta/chance: ${league.map((w) => `${w.label} ${rate(w)}`).join(', ')}.`}
      </p>
    </section>
  );
};

const PinnedExecuteCard: React.FC<{ pin: TimeoutExecuteBrief }> = ({ pin }) => {
  const { safetyDelta } = pin.economy;
  return (
    <section className="dz-execute" aria-label="Pinned Anti-Op Execute">
      <div className="dz-execute-head">
        <h2>PINNED ANTI-OP EXECUTE</h2>
        <strong>{pin.routeLabel} · vs {sideShort(pin.side)} · Hit {executeTime(pin.paceSec)}</strong>
        <span className="num">
          Safety {pin.safetyScore} ({safetyDelta > 0 ? '+' : ''}{safetyDelta} with utility) · {executeEconomyLabel(pin.economy)}
        </span>
      </div>
      {pin.cues.length > 0 && (
        <ol className="dz-execute-cues num">
          {pin.cues.map((cue, i) => <li key={i}>{cue.summary}</li>)}
        </ol>
      )}
      <p className="dz-execute-comms"><b>Comms</b> {pin.commsLine}</p>
    </section>
  );
};

const Sheet: React.FC<{ dossier: Dossier; page: DossierPage; index: number }> = ({ dossier, page, index }) => {
  const sides = [page.defense, page.attack];
  const rounds = sides.reduce((n, s) => n + (s.report?.sample.roundsCount ?? 0), 0);
  return (
    <article className="dz-page">
      {dossier.watermark && (
        <div className="dz-watermark" aria-hidden="true">
          <span>{dossier.watermark}</span>
        </div>
      )}
      <header className="dz-band">
        <div className="dz-band-id">
          <div className="dz-kicker">
            CounterCall · Matchday coach dossier{dossier.vsTeamName ? ` · prep for ${dossier.vsTeamName}` : ''}
          </div>
          <h1 className="dz-title">
            {dossier.teamName} <span>·</span> {page.mapName}
          </h1>
        </div>
        <dl className="dz-stats">
          <div>
            <dt>Sample</dt>
            <dd className="num">n={rounds} rds</dd>
          </div>
          {sides.map((s) => (
            <div key={s.side}>
              <dt>{sideShort(s.side)} Op rate</dt>
              <dd className="num">
                {s.opRateCI && s.opRateCI.n > 0 ? (
                  <>
                    {pct(s.opRateCI.rate)} <small>CI {ciRange(s.opRateCI)}</small>
                  </>
                ) : (
                  'n=0'
                )}
              </dd>
            </div>
          ))}
        </dl>
        <div className="dz-band-end">
          {dossier.watermark && <div className="dz-flag">{dossier.watermark}</div>}
          <div className="dz-pageno num">
            Page {index + 1} / {dossier.pages.length}
          </div>
        </div>
      </header>

      {page.pinnedExecute && <PinnedExecuteCard pin={page.pinnedExecute} />}

      <div className="dz-grid">
        <SideColumn s={page.defense} />
        <SideColumn s={page.attack} />
        <aside className="dz-calls-col">
          <section>
            <h2 className="dz-h2">Top {page.callouts.length || 3} voice callouts</h2>
            {page.callouts.length === 0 ? (
              <p className="dz-none">No call clears the evidence bar on this map.</p>
            ) : (
              <ol className="dz-calls">
                {page.callouts.map((c, i) => (
                  <li key={`${c.side}-${c.kind}`} className={`is-${c.kind}`}>
                    <span className="dz-call-n num">{i + 1}</span>
                    <span>
                      <b>
                        <em>vs {c.side}</em> {c.say}
                      </b>
                      <small className="num">
                        {c.evidence} · {c.wf}
                      </small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section>
            <h2 className="dz-h2">60s timeout · Op probability (95% CI)</h2>
            <table className="dz-table">
              <thead>
                <tr>
                  <th>Round state</th>
                  <th>DEF</th>
                  <th>ATK</th>
                </tr>
              </thead>
              <tbody>
                {page.timeoutRows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.label}</td>
                    <Cell c={r.defense} />
                    <Cell c={r.attack} />
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="dz-foot">"lift" = CI lower bound above that side's all-rounds baseline (n ≥ 4).</p>
          </section>

          <WalkForward page={page} league={dossier.league} />

          <section>
            <h2 className="dz-h2">Op holders</h2>
            {page.holders.length === 0 ? (
              <p className="dz-none">No sniper rounds.</p>
            ) : (
              <table className="dz-table">
                <tbody>
                  {page.holders.map((h) => (
                    <tr key={`${h.side}-${h.player}-${h.weapon}`}>
                      <td>
                        <b>{h.player}</b> <span className="cap muted">{h.agent}</span>
                      </td>
                      <td>{sideShort(h.side)}</td>
                      <td className="cap">{h.weapon}</td>
                      <td className="num">
                        {h.rounds} {h.rounds === 1 ? 'rd' : 'rds'}
                      </td>
                      <td className="num">
                        WR {pct(h.roundWinCI.rate)} <small>{ciRange(h.roundWinCI)}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </aside>
      </div>

      <footer className="dz-footline">
        <span>Cast origin & aim ray at cast time; landing points are not recorded. Every rate carries its sample and Wilson 95% CI.</span>
        <span>CounterCall · Cloud9 × JetBrains Sky's The Limit 2026</span>
      </footer>
    </article>
  );
};

export const DossierView: React.FC<Props> = ({ params, teams, benchmark, isDemo, comparison, pinnedExecute, calloutLog, ownTeamId, onBack }) => {
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [briefState, copyBrief] = useCopyState();
  const [linkState, copyLink] = useCopyState();
  const fit = useSheetFit();
  const paramsKey = `${params.teamId}|${params.maps.join(',')}|${params.vsTeamId ?? ''}`;
  // One pack per map; the first page (the map that was open) unless another is picked.
  const [packMap, setPackMap] = useState('');
  const packPage = dossier?.pages.find((p) => p.mapKey === packMap) ?? dossier?.pages[0] ?? null;
  const watchMap = packPage?.mapKey;
  const watchKey = ownTeamId && watchMap ? `${ownTeamId}|${watchMap}` : '';
  const [watch, setWatch] = useState<{ key: string; audits: SelfScoutAudit[] } | null>(null);
  const ownWatches = watch?.key === watchKey ? watch.audits : [];
  const watchLoading = !!watchKey && watch?.key !== watchKey;
  useEffect(() => {
    if (!ownTeamId || !watchMap) return;
    const ctrl = new AbortController();
    fetchOwnMapReports(ownTeamId, watchMap, ctrl.signal)
      .then((reports) => {
        if (ctrl.signal.aborted) return;
        const audits = Object.values(reports).flatMap((rep) => rep?.habitLedger ? [selfScoutAudit(rep)] : []);
        setWatch({ key: watchKey, audits });
      })
      .catch((err) => {
        if (!isAbortError(err)) setWatch({ key: watchKey, audits: [] });
      });
    return () => ctrl.abort();
  }, [watchKey, ownTeamId, watchMap]);

  const copyDossierBrief = () => {
    if (!dossier) return;
    copyBrief(ownWatches.length ? buildDossierBrief(dossier, ownWatches) : dossier.discordBrief);
  };

  const pack = usePackExport(() => {
    if (!dossier || !packPage) throw new Error('Dossier is still loading');
    return buildScoutingPack({
      team: { teamId: dossier.teamId, name: dossier.teamName },
      vsTeam: params.vsTeamId && dossier.vsTeamName ? { teamId: params.vsTeamId, name: dossier.vsTeamName } : null,
      mapKey: packPage.mapKey,
      defense: packPage.defense.report,
      attack: packPage.attack.report,
      benchmark,
      isSynthetic: dossier.isSynthetic,
      comparison,
      pinnedExecute: packPage.pinnedExecute,
      calloutLog,
      ownWatches,
    });
  });

  useEffect(() => {
    const ctrl = new AbortController();
    setDossier(null);
    setError(null);
    loadDossier(params, teams, isDemo, ctrl.signal, benchmark, pinnedExecute)
      .then((d) => {
        if (!ctrl.signal.aborted) setDossier(d);
      })
      .catch((err) => {
        if (!isAbortError(err)) setError(String(err));
      });
    return () => ctrl.abort();
  }, [paramsKey, teams, isDemo, benchmark, pinnedExecute]);

  // Browsers offer the document title as the PDF file name.
  useEffect(() => {
    if (!dossier) return;
    const before = document.title;
    document.title = `CounterCall dossier - ${dossier.teamName}${dossier.isSynthetic ? ' (synthetic demo)' : ''}`;
    return () => {
      document.title = before;
    };
  }, [dossier]);

  const handleLink = () => {
    if (!dossier) return;
    copyLink(buildDossierLink(window.location, { ...params, maps: dossier.pages.map((p) => p.mapKey) }));
  };

  return (
    <div className="dossier" style={{ '--dz-fit': fit } as React.CSSProperties}>
      <div className="dz-toolbar no-print">
        <button type="button" className="btn btn-quiet" onClick={onBack}>
          <ArrowLeft size={14} /> Back to Workbench
        </button>
        {dossier && dossier.pages.length > 0 && (
          <span className="dz-toolbar-meta">A4 landscape · {plural(dossier.pages.length, 'page')}</span>
        )}
        <span className="spacer pack-status" role="status" title={pack.status || undefined}>
          {pack.status}
        </span>
        <button type="button" className="btn" onClick={copyDossierBrief} disabled={!dossier || watchLoading} aria-live="polite">
          {briefState === 'copied' ? <Check size={14} /> : <Copy size={14} />} {BRIEF_LABELS[briefState]}
        </button>
        <button type="button" className="btn" onClick={handleLink} disabled={!dossier} aria-live="polite">
          {linkState === 'copied' ? <Check size={14} /> : <Link2 size={14} />} {LINK_LABELS[linkState]}
        </button>
        {dossier && dossier.pages.length > 1 && (
          <select className="pack-map" value={packPage?.mapKey} onChange={(e) => setPackMap(e.target.value)} aria-label="Scouting pack map">
            {dossier.pages.map((p) => (
              <option key={p.mapKey} value={p.mapKey}>
                {p.mapName}
              </option>
            ))}
          </select>
        )}
        <ExportPackButton
          pack={pack}
          disabled={!packPage || watchLoading}
          title={packPage ? `Download the ${packPage.mapName} scouting pack as Markdown` : undefined}
          includesPinnedExecute={!!packPage?.pinnedExecute}
        />
        <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={!dossier}>
          <Printer size={14} /> Print / Save A4 PDF
        </button>
      </div>

      {error && <p className="empty no-print">Could not build the dossier: {error}</p>}
      {!dossier && !error && <p className="empty no-print">Building dossier…</p>}
      {dossier && dossier.pages.length === 0 && <p className="empty">No maps recorded for this team.</p>}

      {dossier?.pages.map((p, i) => (
        <Sheet key={p.mapKey} dossier={dossier} page={p} index={i} />
      ))}
    </div>
  );
};
