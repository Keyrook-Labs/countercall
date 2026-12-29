import React from 'react';
import { X } from 'lucide-react';
import type { LeagueBenchmark, OverviewData, Repeatability, TeamMapItem } from '../types';
import { ciText, dropsBelow, liftsAbove, pct, titleCase, wilson } from '../format';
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

const points = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pp`;

/** Chance, team history, league map meta and their blend, all scored on the same held-out series. */
const RepeatBlock: React.FC<{ title: string; r: Repeatability }> = ({ title, r }) => {
  const n = r.evaluatedNextSeries;
  const chance = r.avgRandomTop2Baseline;
  const methods = [
    { name: 'Team history only', ci: r.top2Wilson },
    ...(r.mapMetaTop2Wilson ? [{ name: 'League map meta only', ci: r.mapMetaTop2Wilson }] : []),
    ...(r.blend ? [{ name: 'CounterCall blend', ci: r.blend.top2Wilson }] : []),
  ];
  const blend = r.blend;
  return (
    <div className="md-block">
      <h4>{title}</h4>
      {n === 0 ? (
        <p className="muted">Not enough chronological history in this corpus to run the walk-forward test.</p>
      ) : (
        <>
          <table className="table table-compact table-wf">
            <thead>
              <tr>
                <th>Next-series top-2</th>
                <th>Hits</th>
                <th>Rate · 95% CI</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Series-weighted chance</td>
                <td className="num muted">—</td>
                <td className="num">{pct(chance)}</td>
              </tr>
              {methods.map((m) => (
                <tr key={m.name} className={m.name === 'CounterCall blend' ? 'is-blend' : ''}>
                  <td>{m.name}</td>
                  <td className="num">
                    {m.ci.k}/{m.ci.n}
                  </td>
                  <td>
                    <CiWhisker ci={m.ci} baseline={chance} tone="valid" width={56} label={`${m.name} top-2 hit rate`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="md-dl">
            {blend ? (
              <>
                <dt>Blend vs chance</dt>
                <dd className="num">{points(blend.liftVsRandom)}</dd>
                <dt>Blend vs team history</dt>
                <dd className="num">
                  {points(blend.liftVsTeam)}
                  <small className="muted">
                    {' '}
                    · only blend hit {blend.pairedVsTeam.blendOnly}, only team {blend.pairedVsTeam.otherOnly}
                  </small>
                </dd>
                <dt>Blend vs map meta</dt>
                <dd className="num">
                  {points(blend.liftVsMapMeta)}
                  <small className="muted">
                    {' '}
                    · only blend hit {blend.pairedVsMapMeta.blendOnly}, only meta {blend.pairedVsMapMeta.otherOnly}
                  </small>
                </dd>
                <dt>Median team weight</dt>
                <dd className="num">
                  {pct(blend.medianTeamWeight)}
                  {blend.medianPriorStrength !== null && <small className="muted"> · median K {blend.medianPriorStrength} picks</small>}
                </dd>
              </>
            ) : (
              <>
                <dt>Lift vs chance</dt>
                <dd className="num">{points(r.liftVsRandom)}</dd>
              </>
            )}
            <dt>Top-1 hit</dt>
            <dd className="num">
              team {pct(r.top1Wilson.rate)}
              {blend && ` · blend ${pct(blend.top1Wilson.rate)}`}
            </dd>
            <dt>Cohorts / series</dt>
            <dd className="num">
              {r.teamMapCohorts} / {n}
            </dd>
          </dl>
        </>
      )}
    </div>
  );
};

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
            {benchmark.habitValidation && (
              <section className="md-block">
                <h4>Self-Scout readability (walk-forward)</h4>
                <p>
                  Each case is an eligible habit tested against the next series. The flag needs at least four
                  opportunities, appearances in two series, and both observed frequency and blended score at one in three or higher.
                  The league prior and team history come from strictly earlier series.
                </p>
                <dl className="md-dl">
                  <dt>Flagged habits that came back</dt>
                  <dd>{ciText(benchmark.habitValidation.all.flagged.cameBackCI)}</dd>
                  <dt>Other tested habits that came back</dt>
                  <dd>{ciText(benchmark.habitValidation.all.rest.cameBackCI)}</dd>
                </dl>
              </section>
            )}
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
            Walk-forward: for each series, two picks are made from series that started strictly earlier, then checked against what the
            team actually did. Team history, league map meta, the blend and chance are all scored on the same held-out series.
            "Validated" requires at least 3 evaluated series.
          </p>
          <p>
            CounterCall blend (Empirical Bayes): a label scores w × the team's share + (1 − w) × the league map-side share, with
            w = n / (n + K) for n earlier team picks. K is the Bühlmann–Straub ratio of a team's series-to-series variance to the
            variance between teams, re-estimated for every series from earlier series only. Nothing is tuned on the series it is
            scored on.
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
            Execute exposure index (heuristic): each historical hazard on the route subtracts an integer penalty. Op perch zone 24/15
            for passing within 14.5% of map width; aim-wedge crossing 10/6 (3+ or 2 agreeing recorded aims) for walking into the
            perch's recorded sightline, counted on top of the zone; both ×0.7 outside the timing window. Op-sync 11/7; placeable 12/8;
            aim ray 6. The top 8 penalties are subtracted from 100 and the route score is floored at 5; when the floor applies the
            formula says so. The exposure index is 100 minus the route score.
          </p>
        </section>
      </aside>
    </div>
  );
};
