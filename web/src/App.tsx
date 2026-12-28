import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Crosshair,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Swords,
  Target,
  Zap,
} from 'lucide-react';
import {
  fetchBenchmark,
  fetchMatchup,
  fetchOverview,
  fetchReport,
  fetchTeamMaps,
  fetchTeams,
  isStaticDemoActive,
} from './api';
import { TacticalMap } from './components/TacticalMap';
import type {
  LeagueBenchmark,
  MatchupReport,
  OverviewData,
  RoundReplay,
  TeamItem,
  TeamMapItem,
  TeamMapReport,
} from './types';

function pct(v: number | undefined | null): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '0%';
  return `${Math.round(v * 100)}%`;
}

export function App() {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [teams, setTeams] = useState<TeamItem[]>([]);
  const [circuit, setCircuit] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [teamMaps, setTeamMaps] = useState<TeamMapItem[]>([]);
  const [selectedMap, setSelectedMap] = useState<string>('');
  const [side, setSide] = useState<'defender' | 'attacker'>('defender');
  const [report, setReport] = useState<TeamMapReport | null>(null);
  const [benchmark, setBenchmark] = useState<LeagueBenchmark | null>(null);
  const [activeTab, setActiveTab] = useState<'brief' | 'operator' | 'utility' | 'matchup' | 'validation'>('brief');

  // Map overlay toggles
  const [showOperators, setShowOperators] = useState(true);
  const [showPairedSync, setShowPairedSync] = useState(true);
  const [showUtilities, setShowUtilities] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [focusCallout, setFocusCallout] = useState<string | null>(null);

  // Matchup tab state
  const [ourTeamId, setOurTeamId] = useState<string>('');
  const [matchup, setMatchup] = useState<MatchupReport | null>(null);

  // 2D Round Replay scrubber
  const [selectedReplayId, setSelectedReplayId] = useState<number | null>(null);
  const [replayTime, setReplayTime] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);

  const [loading, setLoading] = useState(true);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const handleCopyBrief = () => {
    if (!report) return;
    const lines = [
      `# CounterCall 10s Coach Brief — ${report.team.name} on ${report.map.name} (${report.side.toUpperCase()})`,
      `Sample: ${report.sample.roundsCount} rounds (${report.sample.gamesCount} maps, ${report.sample.seriesCount} series) · Op Rate: ${pct(report.operatorProfile.opRateCI.rate)} · Op Econ Trigger: $${report.operatorProfile.medianTeamLoadoutOnOp}`,
      '',
      ...report.counterCards.map(
        (c) => `### [${c.tag} · ${c.confidence}] ${c.headline}\n- **Call:** ${c.action}\n- **Evidence:** ${c.evidence} (${c.repeatability})`
      ),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 1800);
    });
  };

  useEffect(() => {
    (async () => {
      const [ov, tlist, bm] = await Promise.all([fetchOverview(), fetchTeams('ALL', ''), fetchBenchmark()]);
      setOverview(ov);
      setTeams(tlist);
      setBenchmark(bm);
      // Default "Our Squad" to Cloud9 VCT/Demo and "Scout Team" to a distinct opponent when available
      const c9 = tlist.find((t) => t.teamId === '79' || t.teamId === 'SYN-C9') ?? tlist[0];
      const defaultOpp =
        tlist.find((t) => t.name === 'G2 Esports') ??
        tlist.find((t) => t.teamId === 'SYN-VPR') ??
        tlist.find((t) => t.teamId !== c9?.teamId && t.circuit === c9?.circuit) ??
        tlist[0];
      if (c9) setOurTeamId(c9.teamId);
      if (defaultOpp) setSelectedTeamId(defaultOpp.teamId);
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    if (!selectedTeamId) return;
    (async () => {
      const mlist = await fetchTeamMaps(selectedTeamId);
      setTeamMaps(mlist);
      if (mlist.length > 0 && !mlist.some((m) => m.map === selectedMap)) {
        // Pick map with highest Op rounds
        const best = [...mlist].sort((a, b) => b.opRounds - a.opRounds || b.games - a.games)[0];
        setSelectedMap(best.map);
      }
    })();
  }, [selectedTeamId]);

  useEffect(() => {
    if (!selectedTeamId || !selectedMap) return;
    setSelectedReplayId(null);
    setReplayTime(null);
    setReplayPlaying(false);
    setFocusCallout(null);
    (async () => {
      const rep = await fetchReport(selectedTeamId, selectedMap, side, 35);
      setReport(rep);
    })();
  }, [selectedTeamId, selectedMap, side]);

  useEffect(() => {
    if (activeTab !== 'matchup' || !selectedTeamId || !selectedMap) return;
    // Prevent self-matchup: auto-switch ourTeamId to a distinct team in the same circuit
    let effectiveOur = ourTeamId;
    if (!effectiveOur || effectiveOur === selectedTeamId) {
      const targetTeam = teams.find((t) => t.teamId === selectedTeamId);
      const alt =
        teams.find((t) => t.isCloud9 && t.teamId !== selectedTeamId && t.circuit === targetTeam?.circuit) ??
        teams.find((t) => t.teamId !== selectedTeamId && t.circuit === targetTeam?.circuit) ??
        teams.find((t) => t.teamId !== selectedTeamId);
      if (alt) {
        effectiveOur = alt.teamId;
        setOurTeamId(alt.teamId);
      }
    }
    if (!effectiveOur) return;
    const ourSide = side === 'defender' ? 'attacker' : 'defender';
    (async () => {
      const m = await fetchMatchup(effectiveOur, selectedTeamId, selectedMap, ourSide);
      setMatchup(m);
    })();
  }, [activeTab, ourTeamId, selectedTeamId, selectedMap, side, teams]);

  const activeReplay: RoundReplay | null = useMemo(() => {
    if (!report || selectedReplayId === null) return null;
    return report.replays.find((r) => r.id === selectedReplayId) ?? null;
  }, [report, selectedReplayId]);

  const replayMaxT = useMemo(() => {
    if (!activeReplay || activeReplay.events.length === 0) return 45;
    return Math.max(25, Math.ceil(Math.max(...activeReplay.events.map((e) => e.t)) + 2));
  }, [activeReplay]);

  useEffect(() => {
    if (!replayPlaying || !activeReplay) return;
    const timer = window.setInterval(() => {
      setReplayTime((prev) => {
        const next = (prev ?? 0) + 0.5;
        if (next >= replayMaxT) {
          setReplayPlaying(false);
          return replayMaxT;
        }
        return next;
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [replayPlaying, activeReplay, replayMaxT]);

  const filteredTeams = useMemo(() => {
    return teams.filter((t) => {
      if (circuit !== 'ALL' && t.circuit.toLowerCase() !== circuit.toLowerCase()) return false;
      if (search && !t.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [teams, circuit, search]);

  const c9Teams = useMemo(() => teams.filter((t) => t.isCloud9 || t.teamId.startsWith('SYN-C9') || t.teamId.startsWith('SYN-GC')), [teams]);

  if (loading) {
    return <div className="loading-screen">Loading CounterCall Tactical Engine…</div>;
  }

  const isDemo = overview?.mode === 'synthetic_demo' || isStaticDemoActive();

  return (
    <div className="app-root">
      {/* Top Command Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Crosshair size={20} />
          </div>
          <div>
            <h1>COUNTERCALL</h1>
            <p>VALORANT &amp; Game Changers Operator + Utility Counter-Strat Workbench</p>
          </div>
        </div>

        <div className="topbar-stats">
          <span className={`mode-pill ${isDemo ? 'demo' : 'real'}`}>
            {isDemo ? 'SYNTHETIC DEMO (0-LOGIN · ZERO GRID DATA)' : 'LIVE LOCAL GRID CORPUS'}
          </span>
          {overview && (
            <div className="corpus-counters">
              <span><b>{overview.seriesProcessed.toLocaleString()}</b> series</span>
              <span><b>{overview.teamRounds.toLocaleString()}</b> rounds</span>
              <span><b>{overview.abilityCasts.toLocaleString()}</b> casts</span>
            </div>
          )}
        </div>
      </header>

      {/* Coach Selector Strip */}
      <section className="control-bar">
        <div className="control-group">
          <label>Circuit</label>
          <div className="seg-group">
            {['ALL', 'VCT', 'Game Changers'].map((c) => (
              <button
                key={c}
                className={circuit === c ? 'active' : ''}
                onClick={() => setCircuit(c)}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="control-group grow">
          <label>Scout Team ({filteredTeams.length})</label>
          <div className="team-picker">
            <input
              type="text"
              placeholder="Search team…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select value={selectedTeamId} onChange={(e) => setSelectedTeamId(e.target.value)}>
              {filteredTeams.map((t) => (
                <option key={t.teamId} value={t.teamId}>
                  {t.isCloud9 ? '★ ' : ''}
                  {t.name} ({t.circuit === 'Game Changers' ? 'GC' : t.circuit} · {t.gamesPlayed}m · {t.opRounds} Op)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="control-group">
          <label>Map</label>
          <select value={selectedMap} onChange={(e) => setSelectedMap(e.target.value)}>
            {teamMaps.map((m) => (
              <option key={m.map} value={m.map}>
                {m.map.toUpperCase()} ({m.games}g · {m.opRounds} Op)
              </option>
            ))}
          </select>
        </div>

        <div className="control-group">
          <label>Side Analyzed</label>
          <div className="seg-group">
            <button className={side === 'defender' ? 'active' : ''} onClick={() => setSide('defender')}>
              Defender
            </button>
            <button className={side === 'attacker' ? 'active' : ''} onClick={() => setSide('attacker')}>
              Attacker
            </button>
          </div>
        </div>

        {/* Quick Cloud9 Presets */}
        {c9Teams.length > 0 && (
          <div className="control-group">
            <label>Quick Focus</label>
            <div className="seg-group">
              {c9Teams.map((c) => (
                <button
                  key={c.teamId}
                  className={selectedTeamId === c.teamId ? 'active c9' : 'c9'}
                  onClick={() => setSelectedTeamId(c.teamId)}
                >
                  {c.name.replace(' (Demo)', '')}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Main Split Workspace */}
      {report && (
        <main className="workspace">
          {/* Left Column: Tactical Map + 2D Replay Scrubber */}
          <section className="left-pane">
            <div className="layer-toolbar">
              <label className="chk">
                <input type="checkbox" checked={showOperators} onChange={(e) => setShowOperators(e.target.checked)} />
                Operator Spots ({report.operatorSpots.length})
              </label>
              <label className="chk">
                <input type="checkbox" checked={showPairedSync} onChange={(e) => setShowPairedSync(e.target.checked)} />
                Op-Synced Util ({report.pairedUtilitySyncs.length})
              </label>
              <label className="chk">
                <input type="checkbox" checked={showUtilities} onChange={(e) => setShowUtilities(e.target.checked)} />
                Opening Utilities ({report.utilitySpots.length})
              </label>
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} className="mini-select">
                <option value="all">All utility types</option>
                <option value="placeable">Placeables (Traps/Setups)</option>
                <option value="smoke">Smokes</option>
                <option value="recon">Recon / Drones</option>
                <option value="flash">Flashes</option>
                <option value="stun">Stuns</option>
                <option value="mobility">Mobility / Escapes</option>
              </select>
            </div>

            <TacticalMap
              mapKey={report.map.key}
              mapName={report.map.name}
              callouts={report.map.callouts}
              operatorSpots={report.operatorSpots}
              pairedSyncs={report.pairedUtilitySyncs}
              utilitySpots={report.utilitySpots}
              showOperators={showOperators}
              showPairedSync={showPairedSync}
              showUtilities={showUtilities}
              categoryFilter={categoryFilter}
              focusCallout={focusCallout}
              replayEvents={activeReplay?.events}
              replayTime={replayTime}
              onSelectCallout={(c) => setFocusCallout((prev) => (prev === c ? null : c))}
            />

            {/* 2D Round Replay Dock */}
            <div className="replay-dock">
              <div className="replay-top">
                <span className="dock-title"><Activity size={15} /> 2D Round Replay Inspector</span>
                <select
                  value={selectedReplayId ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : null;
                    setSelectedReplayId(val);
                    setReplayTime(val !== null ? 0 : null);
                    setReplayPlaying(false);
                  }}
                >
                  <option value="">— Aggregate Tactical Overlay (click a round to replay) —</option>
                  {report.replays.map((r) => (
                    <option key={r.id} value={r.id}>
                      vs {r.opponent} · {r.summary}
                    </option>
                  ))}
                </select>
              </div>
              {activeReplay && (
                <div className="replay-controls">
                  <button
                    className="play-btn"
                    onClick={() => {
                      if ((replayTime ?? 0) >= replayMaxT) setReplayTime(0);
                      setReplayPlaying((p) => !p);
                    }}
                  >
                    {replayPlaying ? <Pause size={14} /> : <Play size={14} />}
                    {replayPlaying ? 'Pause' : 'Play'}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={replayMaxT}
                    step={0.5}
                    value={replayTime ?? 0}
                    onChange={(e) => setReplayTime(Number(e.target.value))}
                  />
                  <span className="time-readout">T+{(replayTime ?? 0).toFixed(1)}s / {replayMaxT}s</span>
                  <button
                    className="ghost-btn"
                    onClick={() => {
                      setSelectedReplayId(null);
                      setReplayTime(null);
                      setReplayPlaying(false);
                    }}
                  >
                    Exit Replay
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Right Column: 10-Second Counter-Strat Brief & Deep Analytics Tabs */}
          <section className="right-pane">
            {/* KPI Strip */}
            <div className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-lbl">Sample Analyzed</span>
                <strong>{report.sample.roundsCount} rds</strong>
                <small>{report.sample.gamesCount} maps · {report.sample.seriesCount} series · {report.sample.confidenceTier}</small>
              </div>
              <div className="kpi-card accent-red">
                <span className="kpi-lbl">Operator Buy Rate</span>
                <strong>{pct(report.operatorProfile.opRateCI.rate)}</strong>
                <small>
                  {report.operatorProfile.operatorRounds}/{report.operatorProfile.totalRounds} rds (95% CI {pct(report.operatorProfile.opRateCI.low)}–{pct(report.operatorProfile.opRateCI.high)})
                </small>
              </div>
              <div className="kpi-card accent-amber">
                <span className="kpi-lbl">Op Round Win Rate</span>
                <strong>{pct(report.operatorProfile.opRoundWinCI.rate)}</strong>
                <small>
                  vs {pct(report.operatorProfile.nonOpFullBuyWinCI.rate)} non-Op full buy · FK {pct(report.operatorProfile.sniperFirstKillCI.rate)}
                </small>
              </div>
              <div className="kpi-card accent-cyan">
                <span className="kpi-lbl">Op Econ Trigger</span>
                <strong>${report.operatorProfile.medianTeamLoadoutOnOp.toLocaleString()}</strong>
                <small>
                  P25 loadout ${report.operatorProfile.p25TeamLoadoutOnOp.toLocaleString()} · Outlaw {report.operatorProfile.outlawRounds} rds
                </small>
              </div>
            </div>

            {/* Tab Bar */}
            <div className="tabs">
              <button className={activeTab === 'brief' ? 'active' : ''} onClick={() => setActiveTab('brief')}>
                <Zap size={14} /> 10s Counter-Brief
              </button>
              <button className={activeTab === 'operator' ? 'active' : ''} onClick={() => setActiveTab('operator')}>
                <Target size={14} /> Operator Profiler
              </button>
              <button className={activeTab === 'utility' ? 'active' : ''} onClick={() => setActiveTab('utility')}>
                <Sparkles size={14} /> Utility &amp; Op-Sync
              </button>
              <button className={activeTab === 'matchup' ? 'active' : ''} onClick={() => setActiveTab('matchup')}>
                <Swords size={14} /> Matchup Lab
              </button>
              <button className={activeTab === 'validation' ? 'active' : ''} onClick={() => setActiveTab('validation')}>
                <ShieldAlert size={14} /> Validation
              </button>
            </div>

            {/* TAB 1: 10-SECOND COACH COUNTER-BRIEF */}
            {activeTab === 'brief' && (
              <div className="tab-body">
                <div className="section-intro-row">
                  <div className="section-intro">
                    <strong>Coach 10-Second Counter-Calls</strong> for <b>{report.team.name}</b> on <b>{report.map.name}</b> ({report.side}). Click any card to highlight on map.
                  </div>
                  <button className="copy-brief-btn" onClick={handleCopyBrief}>
                    {copiedBrief ? <Check size={13} /> : <Copy size={13} />}
                    {copiedBrief ? 'Copied Brief' : 'Copy Coach Brief'}
                  </button>
                </div>
                {report.counterCards.map((card) => (
                  <div
                    key={card.priority}
                    className={`counter-card sev-${card.severity.toLowerCase()} ${focusCallout && focusCallout === card.focusCallout ? 'focused' : ''}`}
                    onClick={() => card.focusCallout && setFocusCallout(card.focusCallout)}
                  >
                    <div className="cc-head">
                      <span className="cc-tag">{card.tag}</span>
                      <span className={`cc-conf tier-${card.confidence.toLowerCase()}`}>{card.confidence} CONFIDENCE</span>
                    </div>
                    <h3>{card.headline}</h3>
                    <p className="cc-action">{card.action}</p>
                    <div className="cc-meta">
                      <span>{card.evidence}</span>
                      <span className="cc-rep">{card.repeatability}</span>
                    </div>
                  </div>
                ))}

                {/* Op + Utility Sync Quick Strip */}
                {report.pairedUtilitySyncs.length > 0 && (
                  <div className="panel-box">
                    <h4>Detected Operator + Utility Sync Combos (±6.5s)</h4>
                    <div className="sync-list">
                      {report.pairedUtilitySyncs.map((ps, idx) => (
                        <div
                          key={idx}
                          className="sync-row"
                          onClick={() => setFocusCallout(ps.callout)}
                        >
                          <span className="pill-agent">{ps.agent}</span>
                          <b>{ps.abilityLabel}</b>
                          <span>from <u>{ps.callout}</u></span>
                          <span className="mono">~{ps.medianT}s</span>
                          <span className="mono accent">{ps.count} Op rds ({pct(ps.shareOfOpRounds)})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: OPERATOR & SNIPER PROFILER */}
            {activeTab === 'operator' && (
              <div className="tab-body">
                <div className="panel-box">
                  <h4>Sniper Holders (Operator / Outlaw / Marshal)</h4>
                  {report.operatorProfile.holders.length === 0 ? (
                    <p className="empty">No sniper rounds recorded for this filter.</p>
                  ) : (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Player</th>
                          <th>Agent</th>
                          <th>Weapon</th>
                          <th>Rds</th>
                          <th>WR (95% CI)</th>
                          <th>FK / FD</th>
                          <th>K/Rd</th>
                          <th>Top Spots</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.operatorProfile.holders.map((h, i) => (
                          <tr key={i}>
                            <td><b>{h.player}</b></td>
                            <td className="cap">{h.agent}</td>
                            <td><span className={`wpn wpn-${h.weapon}`}>{h.weapon}</span></td>
                            <td className="mono">{h.rounds}</td>
                            <td className="mono nowrap">{pct(h.roundWinCI.rate)} <small>({pct(h.roundWinCI.low)}–{pct(h.roundWinCI.high)})</small></td>
                            <td className="mono nowrap">{pct(h.firstKillRate)} / {pct(h.firstDeathRate)}</td>
                            <td className="mono">{h.killsPerRound.toFixed(2)}</td>
                            <td>{h.topCallouts.map((c) => `${c.callout} (${c.count})`).join(', ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="panel-box">
                  <h4>Clustered Operator Engagement Zones</h4>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Callout</th>
                        <th>Rounds</th>
                        <th>Share</th>
                        <th>Series</th>
                        <th>Contact Window (P25–P75)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.operatorSpots.map((s, idx) => (
                        <tr key={idx} className="clickable" onClick={() => setFocusCallout(s.callout)}>
                          <td className="mono">#{idx + 1}</td>
                          <td><b>{s.callout}</b></td>
                          <td className="mono">{s.count}</td>
                          <td className="mono">{pct(s.share)}</td>
                          <td className="mono">{s.seriesCount}</td>
                          <td className="mono">{s.p25T}s – {s.p75T}s (med {s.medianT}s)</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 3: UTILITY CAST ORIGINS & AIM RAYS */}
            {activeTab === 'utility' && (
              <div className="tab-body">
                <div className="honesty-banner">
                  <AlertTriangle size={15} />
                  <span>{report.validation.spatialHonestyNote}</span>
                </div>
                <div className="panel-box">
                  <h4>Top Opening Ability Cast Clusters (0–{report.phaseMaxT}s)</h4>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Agent / Ability</th>
                        <th>Type</th>
                        <th>Cast Origin</th>
                        <th>Casts (Series)</th>
                        <th>Timing</th>
                        <th>Aim Coherence</th>
                        <th>Op-Paired</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.utilitySpots.map((u, idx) => (
                        <tr key={idx} className="clickable" onClick={() => setFocusCallout(u.callout)}>
                          <td><b className="cap">{u.agent}</b> · {u.abilityLabel}</td>
                          <td><span className={`cat-pill cat-${u.category}`}>{u.isPlaceable ? 'setup' : u.category}</span></td>
                          <td><b>{u.callout}</b></td>
                          <td className="mono">{u.count} ({u.seriesCount})</td>
                          <td className="mono nowrap">{u.medianT}s <small>({u.p25T}–{u.p75T}s)</small></td>
                          <td className="mono">{pct(u.aimCoherence)}</td>
                          <td className="mono nowrap">{u.opPairedCount > 0 ? `${u.opPairedCount} ${u.opPairedCount === 1 ? 'rd' : 'rds'}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 4: CLOUD9 MATCHUP LAB */}
            {activeTab === 'matchup' && (
              <div className="tab-body">
                <div className="matchup-picker">
                  <label>Our Squad:</label>
                  <select value={ourTeamId} onChange={(e) => setOurTeamId(e.target.value)}>
                    {teams.map((t) => (
                      <option key={t.teamId} value={t.teamId}>
                        {t.name} ({t.circuit})
                      </option>
                    ))}
                  </select>
                  <span>vs <b>{report.team.name}</b> ({report.side}) on <b>{report.map.name}</b></span>
                </div>

                {matchup ? (
                  <>
                    <div className="panel-box">
                      <h4>Direct Callout Collisions ({matchup.calloutCollisions.length})</h4>
                      {matchup.calloutCollisions.length === 0 ? (
                        <p className="empty">No overlapping opening utility callouts found against opponent's primary Operator anchors — consider adding dedicated anti-Op utility to their #1 anchor.</p>
                      ) : (
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Callout</th>
                              <th>Opponent Threat</th>
                              <th>Our Current Utility</th>
                              <th>Timing Delta</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {matchup.calloutCollisions.map((c, i) => (
                              <tr key={i} className="clickable" onClick={() => setFocusCallout(c.callout)}>
                                <td><b>{c.callout}</b></td>
                                <td>{c.opponentThreat}</td>
                                <td>{c.ourExistingTool}</td>
                                <td className="mono">{c.timingDeltaSec >= 0 ? `+${c.timingDeltaSec}s` : `${c.timingDeltaSec}s`}</td>
                                <td><span className={`verdict ${c.verdict.toLowerCase()}`}>{c.verdict}</span></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="empty">Select a team and map played by both squads to run head-to-head collision analysis.</p>
                )}
              </div>
            )}

            {/* TAB 5: WALK-FORWARD OUT-OF-SAMPLE VALIDATION */}
            {activeTab === 'validation' && (
              <div className="tab-body">
                <div className="panel-box">
                  <h4>Team-Level Temporal Walk-Forward Check ({report.team.name} · {report.map.name})</h4>
                  <p className="muted">
                    Strictly predicts next-series callouts using only chronologically prior series (min 2 prior series). Tests whether a scouted habit actually repeats in the next match.
                  </p>
                  <div className="val-grid">
                    <div className="val-card">
                      <span>Operator Anchor Repeatability</span>
                      <strong>
                        {report.validation.operatorWalkForward.evaluatedSeries > 0
                          ? `${pct(report.validation.operatorWalkForward.top2Rate)} (${report.validation.operatorWalkForward.top2Hits}/${report.validation.operatorWalkForward.evaluatedSeries})`
                          : 'Insufficient prior series'}
                      </strong>
                      <small>
                        Status: {report.validation.operatorWalkForward.status}
                        {report.validation.operatorWalkForward.evaluatedSeries > 0 &&
                          ` · 95% CI ${pct(report.validation.operatorWalkForward.top2Wilson.low)}–${pct(report.validation.operatorWalkForward.top2Wilson.high)}`}
                      </small>
                    </div>
                    <div className="val-card">
                      <span>Opening Utility Repeatability</span>
                      <strong>
                        {report.validation.utilityWalkForward.evaluatedSeries > 0
                          ? `${pct(report.validation.utilityWalkForward.top2Rate)} (${report.validation.utilityWalkForward.top2Hits}/${report.validation.utilityWalkForward.evaluatedSeries})`
                          : 'Insufficient prior series'}
                      </strong>
                      <small>
                        Status: {report.validation.utilityWalkForward.status}
                        {report.validation.utilityWalkForward.evaluatedSeries > 0 &&
                          ` · Lift vs random: +${pct(report.validation.utilityWalkForward.liftVsRandom)}`}
                      </small>
                    </div>
                  </div>
                </div>

                {benchmark && (
                  <div className="panel-box">
                    <h4>Corpus-Wide Out-of-Sample Benchmark (All Eligible Team-Map Cohorts)</h4>
                    <div className="val-grid">
                      <div className="val-card">
                        <span>Operator Spot Top-2 Next-Series Hit</span>
                        <strong>{pct(benchmark.operatorSpotRepeatability.top2Wilson.rate)}</strong>
                        <small>
                          {benchmark.operatorSpotRepeatability.top2Wilson.k}/{benchmark.operatorSpotRepeatability.evaluatedNextSeries} next-series across {benchmark.operatorSpotRepeatability.teamMapCohorts} cohorts · 95% CI {pct(benchmark.operatorSpotRepeatability.top2Wilson.low)}–{pct(benchmark.operatorSpotRepeatability.top2Wilson.high)} · Lift +{pct(benchmark.operatorSpotRepeatability.liftVsRandom)} vs random
                        </small>
                      </div>
                      <div className="val-card">
                        <span>Opening Utility Top-2 Next-Series Hit</span>
                        <strong>{pct(benchmark.openingUtilityRepeatability.top2Wilson.rate)}</strong>
                        <small>
                          {benchmark.openingUtilityRepeatability.top2Wilson.k}/{benchmark.openingUtilityRepeatability.evaluatedNextSeries} next-series across {benchmark.openingUtilityRepeatability.teamMapCohorts} cohorts · 95% CI {pct(benchmark.openingUtilityRepeatability.top2Wilson.low)}–{pct(benchmark.openingUtilityRepeatability.top2Wilson.high)} · Lift +{pct(benchmark.openingUtilityRepeatability.liftVsRandom)} vs random
                        </small>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </main>
      )}

      <footer className="footer">
        <span>CounterCall · Cloud9 × JetBrains Sky's The Limit 2026 (Category 1: VALORANT / Game Changers)</span>
        <span>Not endorsed by Riot Games. VALORANT is a trademark of Riot Games, Inc. Match data provided locally via GRID.</span>
      </footer>
    </div>
  );
}

export default App;
