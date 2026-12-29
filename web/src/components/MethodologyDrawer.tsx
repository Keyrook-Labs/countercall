import React from 'react';
import { X } from 'lucide-react';
import type { LeagueBenchmark, OverviewData, TeamMapItem } from '../types';
import { dropsBelow, liftsAbove, pct, titleCase, wilson } from '../format';
import { ANCHOR_RULE, PAIR_RULE } from '../lib/anchors';
import { CiWhisker } from './CiWhisker';

interface Props {
  open: boolean;
  onClose: () => void;
  overview: OverviewData | null;
  benchmark: LeagueBenchmark | null;
  isDemo: boolean;
  teamName: string;
  teamMaps: TeamMapItem[];
}

type Rep = LeagueBenchmark['operatorSpotRepeatability'];

const RepeatBlock: React.FC<{ title: string; r: Rep }> = ({ title, r }) => (
  <div className="md-block">
    <h4>{title}</h4>
    {r.evaluatedNextSeries === 0 ? (
      <p className="muted">Not enough chronological history in this corpus to run the walk-forward test.</p>
    ) : (
      <dl className="md-dl">
        <dt>Top-2 next-series hit</dt>
        <dd>
          <CiWhisker ci={r.top2Wilson} baseline={r.avgRandomTop2Baseline} tone="valid" label="Top-2 hit rate" />
        </dd>
        <dt>Top-1 next-series hit</dt>
        <dd>
          <CiWhisker ci={r.top1Wilson} tone="valid" label="Top-1 hit rate" />
        </dd>
        <dt>Random top-2 baseline</dt>
        <dd className="num">{pct(r.avgRandomTop2Baseline)}</dd>
        <dt>Lift vs random</dt>
        <dd className="num">{r.liftVsRandom >= 0 ? '+' : ''}{Math.round(r.liftVsRandom * 100)} pp</dd>
        {typeof r.mapMetaTop2Baseline === 'number' && typeof r.liftVsMapMeta === 'number' && (
          <>
            <dt>League map-meta top-2</dt>
            <dd className="num">{pct(r.mapMetaTop2Baseline)}</dd>
            <dt>Lift vs map meta</dt>
            <dd className="num">{r.liftVsMapMeta >= 0 ? '+' : ''}{(r.liftVsMapMeta * 100).toFixed(1)} pp</dd>
          </>
        )}
        <dt>Cohorts / series</dt>
        <dd className="num">
          {r.teamMapCohorts} / {r.evaluatedNextSeries}
        </dd>
      </dl>
    )}
  </div>
);

export const MethodologyDrawer: React.FC<Props> = ({ open, onClose, overview, benchmark, isDemo, teamName, teamMaps }) => {
  if (!open) return null;
  const meta = benchmark?.mapMeta ?? [];
  const metaRows = meta
    .map((row) => {
      const tm = teamMaps.find((m) => m.map === row.map);
      const teamCI = tm ? wilson(tm.opRounds, tm.rounds) : null;
      const lift = teamCI && row.opRateCI.rate > 0 ? teamCI.rate / row.opRateCI.rate : null;
      const verdict = !teamCI
        ? 'not played'
        : liftsAbove(teamCI, row.opRateCI.rate)
        ? 'above meta'
        : dropsBelow(teamCI, row.opRateCI.rate)
        ? 'below meta'
        : 'within meta';
      return { row, teamCI, lift, verdict };
    })
    .filter((r) => r.teamCI);

  return (
    <div className="overlay overlay-right" onMouseDown={onClose}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Methodology and corpus" onMouseDown={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2 className="display-18">Methodology & corpus</h2>
          <button type="button" className="icon-btn" aria-label="Close (Esc)" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <section className="md-block">
          <h4>Corpus</h4>
          {isDemo && <p className="demo-note">Synthetic demo league. No GRID data, team names, or player names are bundled.</p>}
          {overview ? (
            <dl className="md-dl">
              <dt>Series</dt>
              <dd className="num">{overview.seriesProcessed.toLocaleString()}</dd>
              <dt>Team rounds</dt>
              <dd className="num">{overview.teamRounds.toLocaleString()}</dd>
              <dt>Sniper rounds</dt>
              <dd className="num">{overview.sniperRounds.toLocaleString()}</dd>
              <dt>Ability casts</dt>
              <dd className="num">{overview.abilityCasts.toLocaleString()}</dd>
              <dt>Teams</dt>
              <dd className="num">{overview.teamsIndexed}</dd>
            </dl>
          ) : (
            <p className="muted">Corpus summary unavailable from this backend.</p>
          )}
        </section>

        {benchmark && (
          <>
            <RepeatBlock title="Operator anchor repeatability (walk-forward)" r={benchmark.operatorSpotRepeatability} />
            <RepeatBlock title="Opening utility repeatability (walk-forward)" r={benchmark.openingUtilityRepeatability} />
          </>
        )}

        <section className="md-block">
          <h4>Map-meta lift · {teamName}</h4>
          {metaRows.length === 0 ? (
            <p className="muted">League map-meta rates are not exposed by this backend build.</p>
          ) : (
            <table className="table table-compact table-meta">
              <thead>
                <tr>
                  <th>Map</th>
                  <th>League Op</th>
                  <th>Team Op</th>
                  <th>Lift</th>
                </tr>
              </thead>
              <tbody>
                {metaRows.map(({ row, teamCI, lift, verdict }) => (
                  <tr key={row.map}>
                    <td className="display-cell">{titleCase(row.map)}</td>
                    <td>
                      <CiWhisker ci={row.opRateCI} tone="neutral" width={44} label="League Op rate" />
                    </td>
                    <td>
                      <CiWhisker ci={teamCI} baseline={row.opRateCI.rate} tone="threat" width={44} label="Team Op rate" />
                    </td>
                    <td className="num">
                      {lift !== null ? `${lift.toFixed(2)}×` : '—'}
                      <small className={verdict === 'above meta' ? 'is-threat' : ''}> {verdict}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="md-block md-prose">
          <h4>How to read the numbers</h4>
          <p>
            Every rate shows its 95% Wilson interval and sample size. A whisker bar spans the interval; the tick marks the observed rate;
            a dashed tick marks the comparison baseline.
          </p>
          <p>
            Walk-forward: for each series, the top-ranked callouts are predicted from strictly earlier series only, then checked against
            what the team actually did. "Validated" requires at least 3 evaluated series. The league chance baseline is averaged over the
            same held-out series as the hit rate.
          </p>
          <p>
            Sniper timing: {ANCHOR_RULE} {PAIR_RULE} A card says "contact-timed" only when every round behind it is.
          </p>
          <p>
            Timeout lift: a round state is flagged as a high Op alert only when its CI lower bound is above the map-side baseline rate.
            Otherwise the call reads "No clear lift vs baseline".
          </p>
          <p>
            Spatial data: GRID ability events record the caster's position, view direction, and velocity at the cast moment. Maps show
            the cast origin and an aim ray that fades along the view direction. Landing points are not recorded and never drawn.
          </p>
          <p>
            Execute exposure index (heuristic): each historical hazard near the route subtracts an integer penalty (Op zone 24/15, ×0.7
            outside the timing window; Op-sync 11/7; placeable 12/8; aim ray 6). The top 8 penalties are subtracted from 100 and the
            route score is floored at 5; when the floor applies the formula says so. The exposure index is 100 minus the route score. An
            Op zone penalty is for passing within 14.5% of map width of a perch; crossing its aim wedge adds nothing.
          </p>
        </section>
      </aside>
    </div>
  );
};
