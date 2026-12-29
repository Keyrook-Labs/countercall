import { AlertTriangle, Copy, Crosshair, Link2, Repeat2 } from 'lucide-react';
import { ciRange, pct, shortTeam, sideShort, titleCase } from '../format';
import type { ScoutingPack } from '../lib/scoutingPack';
import type { MatchupCall, MatchupDelta, SelfScoutAudit, SelfScoutHabit, TeamItem } from '../types';
import { ExportPackButton, usePackExport } from './ExportPack';

const HABIT_LABEL = { OP_PERCH: 'Operator perch', SETUP: 'Opening setup', UTILITY: 'Opening utility' } as const;
const CALL_LABEL: Record<MatchupCall['kind'], string> = {
  EXPLOIT: 'Exploit Opponent Habit',
  DENY_SYNC: 'Deny Opponent Op-Sync',
  BREAK_OWN: 'Break Our Own Most-Readable Habit',
};

const signedPoints = (value: number) =>
  new Intl.NumberFormat('en', { signDisplay: 'exceptZero', maximumFractionDigits: 1 }).format(value * 100);

function HabitCard({ habit }: { habit: SelfScoutHabit }) {
  return (
    <article className={`ss-habit ${habit.readable ? 'ss-readable' : ''}`}>
      <div className="ss-habit-top">
        <div>
          <span className="ss-label">{HABIT_LABEL[habit.kind]}</span>
          <h3>{habit.name}</h3>
        </div>
        <div className="ss-score" title={`Team weight ${pct(habit.teamWeight)} · league rate ${pct(habit.leagueRate)}`}>
          <strong className="num">{pct(habit.score)}</strong>
          <small>Next-series score</small>
        </div>
      </div>
      {habit.flag && <div className="ss-flag"><AlertTriangle size={12} /> {habit.flag}</div>}
      <p className="ss-evidence">
        <b>{habit.rounds}/{habit.opportunities} {habit.kind === 'OP_PERCH' ? 'Op rounds' : 'rounds'}</b>
        {' · '}Wilson 95% CI {ciRange(habit.ci)}
        {' · '}{habit.aimCoherence === null ? 'Aim R unavailable' : `Aim R ${habit.aimCoherence.toFixed(2)}`} (n={habit.aimN})
      </p>
      <p className="ss-evidence">
        Seen in {habit.seriesSeen}/{habit.seriesTotal} series
        {habit.laterSeries > 0 && ` · repeated in ${habit.laterRepeats}/${habit.laterSeries} later series`}
        {habit.medianT !== null && ` · median T+${habit.medianT}s`}
      </p>
      <p className="ss-adjust"><Repeat2 size={14} /> <span>{habit.adjustment}</span></p>
    </article>
  );
}

function AuditPanel({ audit }: { audit: SelfScoutAudit }) {
  const leads = (Object.keys(HABIT_LABEL) as SelfScoutHabit['kind'][])
    .map((kind) => audit.habits.find((habit) => habit.kind === kind))
    .filter((habit): habit is SelfScoutHabit => !!habit);
  const rest = audit.habits.filter((habit) => !leads.includes(habit));

  return (
    <>
      <div className="ss-audit-evidence">
        <p>{audit.headline}</p>
        <p className="ss-evidence">{audit.opponentRead}</p>
      </div>
      {leads.length > 0 && (
        <div className="ss-habits">
          <h3 className="ss-label">Self-Anti-Strat Counter-Adjustments</h3>
          {leads.map((habit) => <HabitCard key={habit.id} habit={habit} />)}
          {rest.length > 0 && (
            <details className="ss-more">
              <summary>Review {rest.length} more recorded {rest.length === 1 ? 'habit' : 'habits'}</summary>
              <div className="ss-habits">{rest.map((habit) => <HabitCard key={habit.id} habit={habit} />)}</div>
            </details>
          )}
        </div>
      )}
    </>
  );
}

function tendencyCell(habit: SelfScoutHabit | null, cast = false) {
  if (!habit) return <span className="ss-evidence">No repeated habit</span>;
  return (
    <>
      <b>{cast ? `${titleCase(habit.agent!)} ${habit.abilityLabel}` : habit.callout}</b>
      <small>
        {cast && `${habit.callout} · `}
        {habit.medianT !== null && `T+${habit.medianT}s · `}
        {habit.rounds}/{habit.opportunities} · 95% CI {ciRange(habit.ci)}
      </small>
    </>
  );
}

function MatchupPanel({ delta }: { delta: MatchupDelta }) {
  const gap = delta.opRate;
  return (
    <>
      <table className="ss-tendencies">
        <thead>
          <tr>
            <th scope="col">Tendency</th>
            <th scope="col">Ours · {sideShort(delta.ourSide)}</th>
            <th scope="col">Opponent · {sideShort(delta.theirSide)}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Op buy rate</th>
            {[gap.ours, gap.theirs].map((ci, i) => (
              <td key={i}>
                <b className="num">{ci.n ? pct(ci.rate) : '—'}</b>
                <small>{ci.n ? `${ci.k}/${ci.n} rounds · 95% CI ${ciRange(ci)}` : 'n=0 rounds'}</small>
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">Top Op perch</th>
            <td>{tendencyCell(delta.opPerch.ours)}</td>
            <td>{tendencyCell(delta.opPerch.theirs)}</td>
          </tr>
          <tr>
            <th scope="row">Opening cast</th>
            <td>{tendencyCell(delta.opening.ours, true)}</td>
            <td>{tendencyCell(delta.opening.theirs, true)}</td>
          </tr>
        </tbody>
      </table>
      <div className="ss-deltas">
        <p>
          <span className="ss-label">Op rate delta</span>
          {gap.verdict === 'NO_SAMPLE' ? 'Both sides need recorded rounds.' : (
            <>
              <b className="num">{signedPoints(gap.diff.diff)} pp</b>
              {' · '}Newcombe 95% CI {signedPoints(gap.diff.low)} to {signedPoints(gap.diff.high)} pp
              {gap.verdict === 'NO_CLEAR_GAP' && ' · no clear gap'}
            </>
          )}
        </p>
        <p><span className="ss-label">Opening utility timing</span>{delta.opening.summary}</p>
      </div>
      <section className="ss-calls">
        <h3 className="ss-label">Top 3 Matchup Action Calls</h3>
        <ol>
          {delta.calls.map((call) => (
            <li key={call.kind}>
              <span className="ss-call-index num" aria-hidden="true">{call.rank}</span>
              <div>
                <h4>{CALL_LABEL[call.kind]}</h4>
                <p>{call.action}</p>
                <p className="ss-evidence">{call.evidence}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

interface Props {
  audit: SelfScoutAudit | null;
  delta: MatchupDelta | null;
  mapName: string;
  ownTeam: TeamItem | null;
  opponent: TeamItem | null;
  ownSide: 'defender' | 'attacker';
  loading: boolean;
  unavailable: boolean;
  onChooseSquad: () => void;
  onChooseOpponent: () => void;
  onCopy: () => void;
  onCopyLink: () => void;
  copyLabel: string;
  linkLabel: string;
  canCopy: boolean;
  onBuildPack: () => Promise<ScoutingPack>;
}

export function SelfScoutView({
  audit, delta, mapName, ownTeam, opponent, ownSide, loading, unavailable,
  onChooseSquad, onChooseOpponent, onCopy, onCopyLink, copyLabel, linkLabel, canCopy, onBuildPack,
}: Props) {
  const pack = usePackExport(onBuildPack);
  const sameTeam = ownTeam?.teamId === opponent?.teamId;
  return (
    <div className="ss-board">
      <header className="ss-header">
        <div>
          <div className="ss-label"><Crosshair size={14} /> {mapName || 'Select a map'} · Predictability Audit</div>
          <h1>Where Are We Predictable?</h1>
        </div>
        <div className="ss-actions">
          <button type="button" className="btn btn-quiet" onClick={onCopyLink} aria-live="polite"><Link2 size={14} /> {linkLabel}</button>
          <button type="button" className="btn btn-quiet" onClick={onCopy} disabled={!canCopy} aria-live="polite"><Copy size={14} /> {copyLabel}</button>
          <ExportPackButton pack={pack} disabled={!canCopy} />
          {pack.status && <span className="ss-export-status" role="status">{pack.status}</span>}
        </div>
      </header>
      <div className="ss-grid">
        <section className="ss-panel" aria-labelledby="ss-own-heading">
          <header className="ss-panel-head">
            <div>
              <span className="ss-label ss-own">Our squad · {sideShort(ownSide)}</span>
              <h2 id="ss-own-heading">{ownTeam ? shortTeam(ownTeam.name) : 'Choose your squad'}</h2>
            </div>
            <button type="button" className="btn btn-quiet" onClick={onChooseSquad}>{ownTeam ? 'Change squad' : 'Set squad'}</button>
          </header>
          {audit ? <AuditPanel audit={audit} /> : (
            <p className="ss-empty" role="status">
              {loading ? 'Loading squad report…' : unavailable ? 'This report needs the v1.5.0 API for its habit ledger.' :
                ownTeam ? 'No squad rounds for this map and half. Try a shared map or change sides.' :
                  'Set your squad to audit its Operator perches and opening ability casts.'}
            </p>
          )}
        </section>
        <section className="ss-panel" aria-labelledby="ss-match-heading">
          <header className="ss-panel-head">
            <div>
              <span className="ss-label">Our tendency vs opponent tendency</span>
              <h2 id="ss-match-heading">Head-to-Head Matchup Delta</h2>
            </div>
            {opponent && <button type="button" className="btn btn-quiet" onClick={onChooseOpponent}>{shortTeam(opponent.name)}</button>}
          </header>
          {delta ? <MatchupPanel delta={delta} /> : (
            <p className="ss-empty" role="status">
              {loading ? 'Loading matchup reports…' : sameTeam ? 'Choose a different opponent to compare the two halves.' :
                'The matchup needs reports for both teams on this map.'}
            </p>
          )}
        </section>
      </div>
      <p className="ss-foot">
        Next-series score blends team frequency with map-side league frequency using Empirical Bayes.
        Utility is recorded as <strong>Cast Origin &amp; Aim Ray</strong>.
      </p>
    </div>
  );
}
