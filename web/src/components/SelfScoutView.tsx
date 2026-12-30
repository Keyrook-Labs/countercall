import { useMemo, useRef, useState, type MouseEvent } from 'react';
import { AlertTriangle, Copy, Crosshair, Link2, Play, Repeat2 } from 'lucide-react';
import { ciRange, pct, shortTeam, sideShort, titleCase } from '../format';
import type { ScoutingPack } from '../lib/scoutingPack';
import { matchesEvidenceRound } from '../lib/selfScout';
import { orderSeries, seriesTag } from '../lib/seriesTags';
import type { HabitEvidenceRound, MatchupCall, MatchupDelta, SelfScoutAudit, SelfScoutHabit, TeamItem, TeamMapReport } from '../types';
import { ExportPackButton, usePackExport } from './ExportPack';
import { TacticalMap, type SelfScoutMarker } from './TacticalMap';

const HABIT_LABEL = { OP_PERCH: 'Operator perch', SETUP: 'Opening setup', UTILITY: 'Opening utility' } as const;
const CALL_LABEL: Record<MatchupCall['kind'], string> = {
  EXPLOIT: 'Exploit Opponent Habit',
  DENY_SYNC: 'Deny Opponent Op-Sync',
  BREAK_OWN: 'Break Our Own Most-Readable Habit',
};

const signedPoints = (value: number) =>
  new Intl.NumberFormat('en', { signDisplay: 'exceptZero', maximumFractionDigits: 1 }).format(value * 100);

const MAP_LAYERS = { operators: false, sync: false, utilities: false };
const MAP_FILTERS = { both: 'Both', ours: 'Our Readable Habits', theirs: 'Opponent Tendencies' } as const;
type MapFilter = keyof typeof MAP_FILTERS;

export interface EvidenceJump {
  habit: SelfScoutHabit;
  round: HabitEvidenceRound;
  replayId: number;
}

interface HabitControls {
  activeId: string | null;
  selectedId: string | null;
  ownReplays: TeamMapReport['replays'];
  ownTags: Map<string, string>;
  onPreview: (id: string | null) => void;
  onSelect: (id: string) => void;
  onWatch: (jump: EvidenceJump, trigger: HTMLButtonElement) => void;
}

function watchChips(habit: SelfScoutHabit, group: SelfScoutMarker['group'], controls: HabitControls) {
  const chips = habit.evidenceRounds.flatMap((round) => {
    const replay = controls.ownReplays.find((candidate) => (
      (group === 'theirs' || candidate.id === round.replayId) && matchesEvidenceRound(candidate, round)
    ));
    if (!replay) return [];
    const anchor = Number(round.anchorSec.toFixed(2));
    const tag = controls.ownTags.get(replay.seriesId) ?? round.seriesTag;
    return (
      <button key={replay.id} type="button" className="ss-watch num" onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        controls.onSelect(`${group}:${habit.id}`);
        controls.onWatch({ habit, round: { ...round, seriesTag: tag }, replayId: replay.id }, e.currentTarget);
      }}>
        <Play size={10} fill="currentColor" aria-hidden="true" />
        Watch {tag} · R{round.roundNumber} (T+{anchor}s)
      </button>
    );
  });
  return chips.length ? <div className="ss-watch-list">{chips}</div> : null;
}

function habitInteraction(id: string, controls: HabitControls) {
  return {
    'data-habit-card': id,
    onMouseEnter: () => controls.onPreview(id),
    onMouseLeave: () => controls.onPreview(null),
    onFocus: () => controls.onPreview(id),
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) controls.onPreview(null);
    },
    onClick: () => controls.onSelect(id),
  };
}

function HabitCard({ habit, controls }: { habit: SelfScoutHabit; controls: HabitControls }) {
  const id = `ours:${habit.id}`;
  return (
    <article {...habitInteraction(id, controls)}
      className={`ss-habit ${controls.activeId === id ? 'is-focus' : ''}`}>
      <div className="ss-habit-top">
        <div>
          <span className="ss-label">{HABIT_LABEL[habit.kind]}</span>
          <h3><button type="button" className="ss-habit-select" aria-pressed={controls.selectedId === id}>{habit.name}</button></h3>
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
      {watchChips(habit, 'ours', controls)}
    </article>
  );
}

function AuditPanel({ audit, controls }: { audit: SelfScoutAudit; controls: HabitControls }) {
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
          {leads.map((habit) => <HabitCard key={habit.id} habit={habit} controls={controls} />)}
          {rest.length > 0 && (
            <details className="ss-more">
              <summary>Review {rest.length} more recorded {rest.length === 1 ? 'habit' : 'habits'}</summary>
              <div className="ss-habits">{rest.map((habit) => <HabitCard key={habit.id} habit={habit} controls={controls} />)}</div>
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

function OpponentTendency({ habit, controls, paired, cast = false }: {
  habit: SelfScoutHabit | null;
  controls: HabitControls;
  paired?: MatchupDelta['pairedOpening'];
  cast?: boolean;
}) {
  if (!habit) return <td>{tendencyCell(null)}</td>;
  const id = `theirs:${habit.id}`;
  return (
    <td {...habitInteraction(id, controls)} className={`ss-opponent-habit ${controls.activeId === id ? 'is-focus' : ''}`}>
      <button type="button" className="ss-habit-select" aria-pressed={controls.selectedId === id}>
        {tendencyCell(habit, cast)}
      </button>
      {paired && <small>Paired on {paired.ci.k}/{paired.ci.n} perch rounds · Wilson 95% CI {ciRange(paired.ci)}</small>}
      {habit.laterSeries > 0 && <small>Repeated in {habit.laterRepeats}/{habit.laterSeries} later series</small>}
      {watchChips(habit, 'theirs', controls)}
    </td>
  );
}

function MatchupPanel({ delta, controls }: { delta: MatchupDelta; controls: HabitControls }) {
  const gap = delta.opRate;
  const theirOpening = delta.pairedOpening?.habit ?? delta.opening.theirs;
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
            {(['ours', 'theirs'] as const).map((team) => {
              const ci = gap[team];
              return <td key={team}>
                <b className="num">{ci.n ? pct(ci.rate) : '—'}</b>
                <span className={`rate-track ss-op-meter is-${team}`} aria-hidden="true">
                  {ci.n > 0 && <span className="rate-fill" style={{ width: `${ci.rate * 100}%` }} />}
                </span>
                <small>{ci.n ? `${ci.k}/${ci.n} rounds · 95% CI ${ciRange(ci)}` : 'n=0 rounds'}</small>
              </td>;
            })}
          </tr>
          <tr>
            <th scope="row">Top Op perch</th>
            <td>{tendencyCell(delta.opPerch.ours)}</td>
            <OpponentTendency habit={delta.opPerch.theirs} controls={controls} />
          </tr>
          <tr>
            <th scope="row">{delta.pairedOpening ? 'Opening cast / Op-sync' : 'Opening cast'}</th>
            <td>{tendencyCell(delta.opening.ours, true)}</td>
            <OpponentTendency habit={theirOpening} controls={controls} paired={delta.pairedOpening} cast />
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
  map: TeamMapReport['map'] | null;
  mapName: string;
  ownReport: TeamMapReport | null;
  ownReplays: TeamMapReport['replays'];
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
  onWatch: HabitControls['onWatch'];
}

export function SelfScoutView({
  audit, delta, map, mapName, ownReport, ownReplays, ownTeam, opponent, ownSide, loading, unavailable,
  onChooseSquad, onChooseOpponent, onCopy, onCopyLink, copyLabel, linkLabel, canCopy, onBuildPack, onWatch,
}: Props) {
  const pack = usePackExport(onBuildPack);
  const boardRef = useRef<HTMLDivElement>(null);
  const sameTeam = ownTeam?.teamId === opponent?.teamId;
  const [filter, setFilter] = useState<MapFilter>('both');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const activeId = previewId ?? selectedId;
  const opposingHabits = [delta?.opPerch.theirs, delta?.pairedOpening?.habit ?? delta?.opening.theirs];
  const allMarkers: SelfScoutMarker[] = [
    ...((audit?.habits ?? []).map((habit): SelfScoutMarker => ({ id: `ours:${habit.id}`, group: 'ours', habit }))),
    ...opposingHabits.flatMap((habit): SelfScoutMarker[] => habit ? [{ id: `theirs:${habit.id}`, group: 'theirs', habit }] : []),
  ];
  const markers = allMarkers.filter(({ id, group, habit }) => id === previewId || (
    (filter === 'both' || filter === group) && (group === 'theirs' || habit.readable || id === selectedId)
  ));

  const onSelect = (id: string) => {
    setSelectedId(id);
    const group = allMarkers.find((marker) => marker.id === id)?.group;
    if (filter !== 'both' && group !== filter) setFilter('both');
  };
  const ownTags = useMemo(() => new Map(orderSeries(ownReport?.seriesTimeline ?? []).map(
    (series, i) => [series.seriesId, seriesTag(i)]
  )), [ownReport]);
  const controls: HabitControls = {
    activeId, selectedId, ownReplays, ownTags, onSelect, onPreview: setPreviewId, onWatch,
  };

  return (
    <div className="ss-board" ref={boardRef}>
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
          {audit ? <AuditPanel audit={audit} controls={controls} /> : (
            <p className="ss-empty" role="status">
              {loading ? 'Loading squad report…' : unavailable ? 'This report needs a newer API for its habit ledger.' :
                ownTeam ? 'No squad rounds for this map and half. Try a shared map or change sides.' :
                  'Set your squad to audit its Operator perches and opening ability casts.'}
            </p>
          )}
        </section>
        <section className="ss-map-panel" aria-labelledby="ss-map-heading">
          <header className="ss-map-head">
            <h2 id="ss-map-heading">Self-Scout Tactical Map</h2>
            <div className="seg seg-sm ss-map-filter" role="group" aria-label="Self-Scout map filter">
              {(Object.keys(MAP_FILTERS) as MapFilter[]).map((group) => (
                <button key={group} type="button" aria-pressed={filter === group} onClick={() => {
                  setFilter(group);
                  setPreviewId(null);
                  if (group !== 'both' && !selectedId?.startsWith(`${group}:`)) setSelectedId(null);
                }}>{MAP_FILTERS[group]}</button>
              ))}
            </div>
          </header>
          {map && (audit || delta) ? (
            <>
              <TacticalMap key={map.key} mapKey={map.key} mapName={map.name} callouts={map.callouts}
                operatorSpots={[]} utilitySpots={[]} pairedSyncs={[]} layers={MAP_LAYERS}
                selfScout={{
                  markers, activeId, selectedId, onPreview: setPreviewId,
                  onSelect: (id) => {
                    onSelect(id);
                    const card = Array.from(boardRef.current?.querySelectorAll<HTMLElement>('[data-habit-card]') ?? [])
                      .find((el) => el.dataset.habitCard === id);
                    const details = card?.closest('details');
                    if (details) details.open = true;
                    card?.querySelector<HTMLElement>('.ss-habit-select')?.focus({ preventScroll: true });
                    card?.scrollIntoView?.({ block: 'nearest' });
                  },
                }}
              />
              <div className="ss-map-key">
                <span><i className="sw sw-threat" /> Our Op</span>
                <span><i className="sw sw-tell" /> Our cast</span>
                <span><i className="sw ss-sw-opp" /> Opponent</span>
              </div>
              <p className="ss-map-caption">Recorded Op aim · Cast Origin &amp; Aim Ray</p>
            </>
          ) : <p className="ss-empty">Select a map with squad rounds to plot habits.</p>}
        </section>
        <section className="ss-panel" aria-labelledby="ss-match-heading">
          <header className="ss-panel-head">
            <div>
              <span className="ss-label">Our tendency vs opponent tendency</span>
              <h2 id="ss-match-heading">Head-to-Head Matchup Delta</h2>
            </div>
            {opponent && <button type="button" className="btn btn-quiet" onClick={onChooseOpponent}>{shortTeam(opponent.name)}</button>}
          </header>
          {delta ? <MatchupPanel delta={delta} controls={controls} /> : (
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
