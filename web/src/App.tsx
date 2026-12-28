import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  fetchBenchmark,
  fetchMatchup,
  fetchOverview,
  fetchReport,
  fetchTeamMaps,
  fetchTeams,
  isStaticDemoActive,
  runStressTest,
} from './api';
import { TacticalMap } from './components/TacticalMap';
import type {
  LeagueBenchmark,
  MatchupReport,
  OverviewData,
  RoundReplay,
  StressTestResult,
  TeamItem,
  TeamMapItem,
  TeamMapReport,
} from './types';

function pct(v: number | undefined | null): string {
  if (v === undefined || v === null || Number.isNaN(v)) return '0%';
  return `${Math.round(v * 100)}%`;
}

const TIMEOUT_SITUATIONS: { key: string; label: string; hint: string }[] = [
  { key: 'full_buy', label: 'Full Buy', hint: 'Rifle / Operator economy' },
  { key: 'half_force', label: 'Half / Force', hint: 'Outlaw / force-buy rounds' },
  { key: 'eco', label: 'Eco', hint: 'Thrift / save rounds' },
  { key: 'pistol', label: 'Pistol', hint: 'Rounds 1 & 13 openers' },
  { key: 'post_loss', label: 'After Loss', hint: 'Next round after a loss' },
  { key: 'post_win', label: 'After Win', hint: 'Momentum / streak rounds' },
  { key: 'late_clutch', label: 'Late / Clutch', hint: 'Rds 9–12 & 20+ pressure' },
  { key: 'all', label: 'All Rounds', hint: 'Full map-side baseline' },
];

interface PresetRoute {
  id: string;
  label: string;
  waypoints: [number, number][];
}

function clampUv(x: number): number {
  return Number(Math.max(0.04, Math.min(0.96, x)).toFixed(4));
}

function buildPresetRoutes(report: TeamMapReport): PresetRoute[] {
  const callouts = report.map.callouts;
  const atkSpawn =
    callouts.find((c) => c.label.toLowerCase().includes('attacker') && c.region.toLowerCase().includes('spawn')) ??
    callouts.find((c) => c.superRegion.toLowerCase().includes('attacker'));
  const startPt: [number, number] = atkSpawn ? [clampUv(atkSpawn.u), clampUv(atkSpawn.v)] : [0.5, 0.86];

  const sites = callouts
    .filter((c) => c.region.toLowerCase() === 'site')
    .sort((a, b) => a.superRegion.localeCompare(b.superRegion));

  const presets: PresetRoute[] = [];
  for (const site of sites) {
    const sr = site.superRegion.toLowerCase();
    const mid =
      callouts.find(
        (c) =>
          c.superRegion.toLowerCase() === sr &&
          /(main|long|lobby|short|garden|rubble|tree|arcade)/i.test(c.region)
      ) ?? null;
    const midPt: [number, number] = mid
      ? [clampUv(mid.u), clampUv(mid.v)]
      : [clampUv((startPt[0] + site.u) / 2), clampUv((startPt[1] + site.v) / 2)];
    presets.push({
      id: `exec-${site.superRegion}`,
      label: `${site.superRegion} Execute`,
      waypoints: [startPt, midPt, [clampUv(site.u), clampUv(site.v)]],
    });
  }

  if (report.operatorSpots.length > 0) {
    const op0 = report.operatorSpots[0];
    const targetSite =
      sites.reduce<(typeof sites)[number] | null>((best, s) => {
        if (!best) return s;
        const db = Math.hypot(best.u - op0.u, best.v - op0.v);
        const ds = Math.hypot(s.u - op0.u, s.v - op0.v);
        return ds < db ? s : best;
      }, null) ?? null;
    const endPt: [number, number] = targetSite
      ? [clampUv(targetSite.u), clampUv(targetSite.v)]
      : [clampUv(op0.u + 0.08), clampUv(op0.v - 0.08)];
    presets.push({
      id: 'probe-op1',
      label: `Probe #1 (${op0.callout})`,
      waypoints: [startPt, [clampUv(op0.u), clampUv(op0.v)], endPt],
    });
  }

  return presets.slice(0, 4);
}

/** Custom sharp architectural CounterCall brand reticle mark */
const BrandMark: React.FC = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M2 7V2H7M17 2H22V7M22 17V22H17M7 22H2V17" stroke="#ece8e1" strokeWidth="1.6" />
    <rect x="8.5" y="8.5" width="7" height="7" stroke="#ff4655" strokeWidth="1.6" />
    <circle cx="12" cy="12" r="1.5" fill="#00aeef" />
  </svg>
);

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
  const [activeTab, setActiveTab] = useState<
    'brief' | 'timeout' | 'stress' | 'operator' | 'utility' | 'matchup' | 'validation'
  >('brief');

  // Clean map defaults: Operator Spots + Op-Synced Utility ON; Opening Utilities OFF until toggled or Utility tab active
  const [showOperators, setShowOperators] = useState(true);
  const [showPairedSync, setShowPairedSync] = useState(true);
  const [showUtilities, setShowUtilities] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [focusCallout, setFocusCallout] = useState<string | null>(null);

  // Tactical Timeout Mode
  const [timeoutSituation, setTimeoutSituation] = useState<string>('full_buy');
  const [copiedTimeout, setCopiedTimeout] = useState(false);

  // Interactive Execute Stress-Test
  const [waypoints, setWaypoints] = useState<[number, number][]>([]);
  const [executePace, setExecutePace] = useState<number>(18);
  const [stressResult, setStressResult] = useState<StressTestResult | null>(null);
  const stressAutoSeededRef = useRef<string>('');

  // Matchup Lab
  const [ourTeamId, setOurTeamId] = useState<string>('');
  const [matchup, setMatchup] = useState<MatchupReport | null>(null);

  // 2D Round Replay
  const [selectedReplayId, setSelectedReplayId] = useState<number | null>(null);
  const [replayTime, setReplayTime] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);

  const [loading, setLoading] = useState(true);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const handleCopyBrief = () => {
    if (!report) return;
    const lines = [
      `# CounterCall 10s Coach Brief — ${report.team.name} on ${report.map.name} (${report.side.toUpperCase()})`,
      `Sample: ${report.sample.roundsCount} rds (${report.sample.gamesCount} maps, ${report.sample.seriesCount} series) · Op Rate: ${pct(report.operatorProfile.opRateCI.rate)} · Op Trigger: $${report.operatorProfile.medianTeamLoadoutOnOp}`,
      '',
      ...report.counterCards.map(
        (c) => `### [${c.tag} · ${c.confidence}] ${c.headline}\n- Call: ${c.action}\n- Evidence: ${c.evidence} (${c.repeatability})`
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
    setWaypoints([]);
    setStressResult(null);
    (async () => {
      const rep = await fetchReport(selectedTeamId, selectedMap, side, 35);
      setReport(rep);
    })();
  }, [selectedTeamId, selectedMap, side]);

  const presetRoutes = useMemo(() => (report ? buildPresetRoutes(report) : []), [report]);

  // Context-aware clean map layering when switching tabs
  const handleSelectTab = (tab: typeof activeTab) => {
    setActiveTab(tab);
    if (tab === 'utility') {
      setShowUtilities(true);
    } else if (tab === 'operator' || tab === 'brief' || tab === 'timeout') {
      setShowOperators(true);
    } else if (tab === 'stress') {
      if (selectedReplayId !== null) {
        setSelectedReplayId(null);
        setReplayTime(null);
        setReplayPlaying(false);
      }
      const key = `${selectedTeamId}|${selectedMap}|${side}`;
      if (stressAutoSeededRef.current !== key && waypoints.length === 0 && presetRoutes.length > 0) {
        stressAutoSeededRef.current = key;
        setWaypoints(presetRoutes[0].waypoints);
      }
    }
  };

  // Auto-seed preset ONCE per team/map/side if user is already on Stress-Test when report loads
  useEffect(() => {
    if (activeTab !== 'stress' || presetRoutes.length === 0) return;
    const key = `${selectedTeamId}|${selectedMap}|${side}`;
    if (stressAutoSeededRef.current !== key) {
      stressAutoSeededRef.current = key;
      setWaypoints(presetRoutes[0].waypoints);
    }
  }, [activeTab, presetRoutes, selectedTeamId, selectedMap, side]);

  useEffect(() => {
    if (!report || waypoints.length < 2) {
      setStressResult(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const res = await runStressTest(report, waypoints, executePace);
      if (!cancelled) setStressResult(res);
    })();
    return () => {
      cancelled = true;
    };
  }, [report, waypoints, executePace]);

  useEffect(() => {
    if (activeTab !== 'matchup' || !selectedTeamId || !selectedMap) return;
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

  const activeTimeoutBucket = useMemo(() => {
    if (!report?.timeoutBuckets) return null;
    return report.timeoutBuckets[timeoutSituation] ?? report.timeoutBuckets.all ?? null;
  }, [report, timeoutSituation]);

  const baselineTimeoutBucket = useMemo(() => report?.timeoutBuckets?.all ?? null, [report]);

  const timeoutVoiceCall = useMemo(() => {
    if (!report || !activeTimeoutBucket) return '';
    const sitMeta = TIMEOUT_SITUATIONS.find((s) => s.key === timeoutSituation);
    const sitLabel = sitMeta?.label ?? timeoutSituation;
    const topOp = activeTimeoutBucket.topOpCallouts[0]?.callout ?? report.operatorSpots[0]?.callout ?? 'primary main';
    const topTell = activeTimeoutBucket.topOpeningTells[0]?.tell ?? 'early opening utility';
    const fkT = activeTimeoutBucket.medianFirstKillT ? `~${activeTimeoutBucket.medianFirstKillT}s` : '~18s';
    if (activeTimeoutBucket.rounds < 4) {
      return `Thin ${sitLabel} sample (n=${activeTimeoutBucket.rounds}) — use full-map Counter-Brief before over-committing.`;
    }
    if (activeTimeoutBucket.opProbCI.rate >= 0.45) {
      return `HIGH OP ALERT (${pct(activeTimeoutBucket.opProbCI.rate)} on ${sitLabel}): expect sniper at ${topOp}. Break sightline before ${fkT} and trade in pairs.`;
    }
    if (activeTimeoutBucket.outlawProbCI.rate >= 0.15) {
      return `OUTLAW / FORCE WATCH (${pct(activeTimeoutBucket.outlawProbCI.rate)} Outlaw): avoid solo light-armor dry peeks; clear ${topTell} first.`;
    }
    if (activeTimeoutBucket.opProbCI.rate <= 0.1) {
      return `LOW OP RISK (${pct(activeTimeoutBucket.opProbCI.rate)} on ${sitLabel}): respect close-angle setups (${topTell}) and accelerate trades after first contact (${fkT}).`;
    }
    return `BALANCED LOOK (${pct(activeTimeoutBucket.opProbCI.rate)} Op · ${pct(activeTimeoutBucket.winCI.rate)} WR): respect ${topOp}, bait ${topTell}, then scale.`;
  }, [report, activeTimeoutBucket, timeoutSituation]);

  const handleCopyTimeout = () => {
    if (!report || !activeTimeoutBucket) return;
    const sitMeta = TIMEOUT_SITUATIONS.find((s) => s.key === timeoutSituation);
    const lines = [
      `[TIMEOUT · ${sitMeta?.label.toUpperCase() ?? timeoutSituation}] ${report.team.name} — ${report.map.name} (${report.side.toUpperCase()})`,
      `Op Prob: ${pct(activeTimeoutBucket.opProbCI.rate)} (95% CI ${pct(activeTimeoutBucket.opProbCI.low)}–${pct(activeTimeoutBucket.opProbCI.high)}, n=${activeTimeoutBucket.rounds}) · WR: ${pct(activeTimeoutBucket.winCI.rate)} · FK: ${pct(activeTimeoutBucket.firstKillCI.rate)} (${activeTimeoutBucket.medianFirstKillT ?? '—'}s)`,
      `Call: ${timeoutVoiceCall}`,
      activeTimeoutBucket.topOpeningTells.length > 0
        ? `Early Tells: ${activeTimeoutBucket.topOpeningTells.map((t) => `${t.tell} (${t.count})`).join(' | ')}`
        : '',
    ].filter(Boolean);
    navigator.clipboard?.writeText(lines.join('\n')).then(() => {
      setCopiedTimeout(true);
      window.setTimeout(() => setCopiedTimeout(false), 1800);
    });
  };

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

  const c9Teams = useMemo(
    () => teams.filter((t) => t.isCloud9 || t.teamId.startsWith('SYN-C9') || t.teamId.startsWith('SYN-GC')),
    [teams]
  );

  if (loading) {
    return <div className="loading-screen">INITIALIZING COUNTERCALL…</div>;
  }

  const isDemo = overview?.mode === 'synthetic_demo' || isStaticDemoActive();

  return (
    <div className="app-root">
      {/* Row 1: Ultra-Slim Architectural Command Bar */}
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <span className="brand-word">COUNTERCALL</span>
          <span className="brand-sep">/</span>
          <span className="brand-sub">VCT &amp; GAME CHANGERS SCOUTING</span>
        </div>

        <div className="topbar-telemetry">
          <span className={`live-indicator ${isDemo ? 'demo' : 'live'}`}>
            <i />
            {isDemo ? 'SYNTHETIC DEMO · 0-LOGIN' : 'LOCAL GRID CORPUS'}
          </span>
          {overview && (
            <div className="telemetry-nums">
              <span><b>{overview.seriesProcessed.toLocaleString()}</b> SER</span>
              <span><b>{overview.teamRounds.toLocaleString()}</b> RDS</span>
              <span>
                <b>
                  {overview.abilityCasts >= 1_000_000
                    ? `${(overview.abilityCasts / 1_000_000).toFixed(2)}M`
                    : `${(overview.abilityCasts / 1000).toFixed(0)}K`}
                </b>{' '}
                CASTS
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Row 2: Unified Single-Row Selector Rail */}
      <nav className="selector-rail" aria-label="Scouting filters">
        <div className="rail-seg">
          {(['ALL', 'VCT', 'Game Changers'] as const).map((c) => (
            <button
              key={c}
              type="button"
              className={circuit === c ? 'active' : ''}
              onClick={() => setCircuit(c)}
            >
              {c === 'Game Changers' ? 'GC' : c}
            </button>
          ))}
        </div>

        <span className="rail-divider" />

        <div className="rail-team">
          <input
            type="text"
            placeholder="Filter team…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter team list"
          />
          <select
            value={selectedTeamId}
            onChange={(e) => setSelectedTeamId(e.target.value)}
            aria-label="Select team to scout"
          >
            {filteredTeams.map((t) => (
              <option key={t.teamId} value={t.teamId}>
                {t.name} · {t.circuit === 'Game Changers' ? 'GC' : t.circuit} ({t.opRounds} Op)
              </option>
            ))}
          </select>
        </div>

        <span className="rail-divider" />

        <select
          className="rail-map-select"
          value={selectedMap}
          onChange={(e) => setSelectedMap(e.target.value)}
          aria-label="Select map"
        >
          {teamMaps.map((m) => (
            <option key={m.map} value={m.map}>
              {m.map.toUpperCase()} ({m.games}m · {m.opRounds} Op)
            </option>
          ))}
        </select>

        <div className="rail-seg">
          <button type="button" className={side === 'defender' ? 'active' : ''} onClick={() => setSide('defender')}>
            DEF
          </button>
          <button type="button" className={side === 'attacker' ? 'active' : ''} onClick={() => setSide('attacker')}>
            ATK
          </button>
        </div>

        {c9Teams.length > 0 && (
          <>
            <span className="rail-divider" />
            <div className="rail-c9">
              {c9Teams.map((c) => (
                <button
                  key={c.teamId}
                  type="button"
                  className={selectedTeamId === c.teamId ? 'active' : ''}
                  onClick={() => setSelectedTeamId(c.teamId)}
                >
                  {c.name.replace(' (Demo)', '').replace(' Kia', '')}
                </button>
              ))}
            </div>
          </>
        )}
      </nav>

      {/* Main Split Tactical Stage */}
      {report && (
        <main className="workspace">
          {/* Left Stage: Uncluttered Tactical Map + Integrated Replay Bar */}
          <section className="left-pane">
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
              onToggleOperators={() => setShowOperators((v) => !v)}
              onTogglePairedSync={() => setShowPairedSync((v) => !v)}
              onToggleUtilities={() => setShowUtilities((v) => !v)}
              categoryFilter={categoryFilter}
              onChangeCategoryFilter={setCategoryFilter}
              focusCallout={focusCallout}
              replayEvents={activeReplay?.events}
              replayTime={replayTime}
              stressMode={activeTab === 'stress'}
              waypoints={waypoints}
              stressHazards={stressResult?.hazards ?? []}
              stressVerdict={stressResult?.verdict}
              onAddWaypoint={(u, v) =>
                setWaypoints((prev) => (prev.length >= 8 ? [...prev.slice(0, 7), [u, v]] : [...prev, [u, v]]))
              }
              onSelectCallout={(c) => setFocusCallout((prev) => (prev === c ? null : c))}
            />

            {/* Integrated 2D Round Replay Strip */}
            <div className="replay-strip">
              <div className="replay-top">
                <span className="replay-label">2D REPLAY</span>
                <select
                  value={selectedReplayId ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : null;
                    setSelectedReplayId(val);
                    setReplayTime(val !== null ? 0 : null);
                    setReplayPlaying(false);
                  }}
                  aria-label="Select round replay"
                >
                  <option value="">Aggregate tactical view (select round to scrub)</option>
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
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      if ((replayTime ?? 0) >= replayMaxT) setReplayTime(0);
                      setReplayPlaying((p) => !p);
                    }}
                  >
                    {replayPlaying ? <Pause size={12} /> : <Play size={12} />}
                    {replayPlaying ? 'PAUSE' : 'PLAY'}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={replayMaxT}
                    step={0.5}
                    value={replayTime ?? 0}
                    onChange={(e) => setReplayTime(Number(e.target.value))}
                  />
                  <span className="time-readout">T+{(replayTime ?? 0).toFixed(1)}s</span>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => {
                      setSelectedReplayId(null);
                      setReplayTime(null);
                      setReplayPlaying(false);
                    }}
                  >
                    EXIT
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Right Stage: Telemetry Strip + Underline Tabs + Editorial Intel */}
          <section className="right-pane">
            {/* Hairline Telemetry Strip (Zero Bubbly Boxes) */}
            <div className="telemetry-strip">
              <div className="stat-cell">
                <span className="stat-lbl">SAMPLE</span>
                <div className="stat-val">{report.sample.roundsCount} <small>RDS</small></div>
                <span className="stat-meta">
                  {report.sample.gamesCount} maps · {report.sample.seriesCount} ser · {report.sample.confidenceTier}
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-lbl">OP BUY RATE</span>
                <div className="stat-val accent-red">{pct(report.operatorProfile.opRateCI.rate)}</div>
                <span className="stat-meta">
                  {report.operatorProfile.operatorRounds}/{report.operatorProfile.totalRounds} · CI {pct(report.operatorProfile.opRateCI.low)}–{pct(report.operatorProfile.opRateCI.high)}
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-lbl">OP ROUND WR</span>
                <div className="stat-val">{pct(report.operatorProfile.opRoundWinCI.rate)}</div>
                <span className="stat-meta">
                  vs {pct(report.operatorProfile.nonOpFullBuyWinCI.rate)} rifle · FK {pct(report.operatorProfile.sniperFirstKillCI.rate)}
                </span>
              </div>
              <div className="stat-cell">
                <span className="stat-lbl">OP ECON TRIGGER</span>
                <div className="stat-val accent-sky">${report.operatorProfile.medianTeamLoadoutOnOp.toLocaleString()}</div>
                <span className="stat-meta">
                  P25 ${report.operatorProfile.p25TeamLoadoutOnOp.toLocaleString()} · Outlaw {report.operatorProfile.outlawRounds}r
                </span>
              </div>
            </div>

            {/* Clean Underline Navigation */}
            <div className="tab-nav" role="tablist">
              {(
                [
                  ['brief', '10s Brief'],
                  ['timeout', 'Timeout'],
                  ['stress', 'Stress-Test'],
                  ['operator', 'Op Profiler'],
                  ['utility', 'Utility Sync'],
                  ['matchup', 'Matchup'],
                  ['validation', 'Validation'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === id}
                  className={activeTab === id ? 'active' : ''}
                  onClick={() => handleSelectTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* TAB 1: 10-SECOND COUNTER-BRIEF */}
            {activeTab === 'brief' && (
              <div className="tab-body">
                <div className="section-head">
                  <div className="section-title">
                    <b>{report.team.name}</b> · {report.map.name.toUpperCase()} ({report.side.toUpperCase()})
                    <span> — click any directive to isolate callout</span>
                  </div>
                  <button type="button" className="btn-outline" onClick={handleCopyBrief}>
                    {copiedBrief ? <Check size={12} /> : <Copy size={12} />}
                    {copiedBrief ? 'COPIED' : 'COPY BRIEF'}
                  </button>
                </div>

                <div className="card-stack">
                  {report.counterCards.map((card) => (
                    <article
                      key={card.priority}
                      className={`directive-card sev-${card.severity.toLowerCase()} ${
                        focusCallout && focusCallout === card.focusCallout ? 'focused' : ''
                      }`}
                      onClick={() => card.focusCallout && setFocusCallout(card.focusCallout)}
                    >
                      <div className="dir-meta">
                        <span className="dir-tag">{card.tag}</span>
                        <span className={`conf-dot tier-${card.confidence.toLowerCase()}`}>{card.confidence}</span>
                      </div>
                      <h3>{card.headline}</h3>
                      <p className="dir-action">{card.action}</p>
                      <div className="dir-foot">
                        <span>{card.evidence}</span>
                        <span className="dir-rep">{card.repeatability}</span>
                      </div>
                    </article>
                  ))}
                </div>

                {report.pairedUtilitySyncs.length > 0 && (
                  <div className="panel">
                    <div className="panel-title">OPERATOR + UTILITY SYNC (±6.5S)</div>
                    <div className="sync-table">
                      {report.pairedUtilitySyncs.map((ps, idx) => (
                        <div
                          key={idx}
                          className={`sync-line ${focusCallout === ps.callout ? 'focused' : ''}`}
                          onClick={() => setFocusCallout(ps.callout)}
                        >
                          <span className="sync-agent">{ps.agent}</span>
                          <b>{ps.abilityLabel}</b>
                          <span className="muted">from {ps.callout}</span>
                          <span className="mono muted">~{ps.medianT}s</span>
                          <span className="mono sync-share">
                            {ps.count}r · {pct(ps.shareOfOpRounds)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: TACTICAL TIMEOUT MODE */}
            {activeTab === 'timeout' && activeTimeoutBucket && (
              <div className="tab-body">
                <div className="section-head">
                  <div className="section-title">
                    <b>60s Tactical Timeout</b>
                    <span> — select incoming round state for instant 15s voice call</span>
                  </div>
                  <button type="button" className="btn-outline" onClick={handleCopyTimeout}>
                    {copiedTimeout ? <Check size={12} /> : <Copy size={12} />}
                    {copiedTimeout ? 'COPIED' : 'COPY CALL'}
                  </button>
                </div>

                <div className="sit-grid">
                  {TIMEOUT_SITUATIONS.map((sit) => {
                    const b = report.timeoutBuckets?.[sit.key];
                    return (
                      <button
                        key={sit.key}
                        type="button"
                        className={`sit-btn ${timeoutSituation === sit.key ? 'active' : ''}`}
                        onClick={() => setTimeoutSituation(sit.key)}
                        title={sit.hint}
                      >
                        <span>{sit.label}</span>
                        <small className="mono">{b?.rounds ?? 0}</small>
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const baseRate = baselineTimeoutBucket?.opProbCI.rate ?? 0;
                  const deltaPp = Math.round((activeTimeoutBucket.opProbCI.rate - baseRate) * 100);
                  const isHighOp = activeTimeoutBucket.opProbCI.rate >= 0.45;
                  return (
                    <div className={`timeout-panel ${isHighOp ? 'alert' : ''}`}>
                      <div className="dir-meta">
                        <span className="dir-tag">
                          {TIMEOUT_SITUATIONS.find((s) => s.key === timeoutSituation)?.label.toUpperCase()} · {report.team.name.toUpperCase()}
                        </span>
                        <span className={`conf-dot tier-${activeTimeoutBucket.confidence.toLowerCase()}`}>
                          {activeTimeoutBucket.confidence} · N={activeTimeoutBucket.rounds}
                        </span>
                      </div>
                      <h3 className="timeout-call">{timeoutVoiceCall}</h3>

                      <div className="timeout-metrics">
                        <div>
                          <span className="stat-lbl">OP PROBABILITY</span>
                          <strong className={isHighOp ? 'accent-red' : 'accent-sky'}>
                            {pct(activeTimeoutBucket.opProbCI.rate)}
                          </strong>
                          <small className="mono">
                            CI {pct(activeTimeoutBucket.opProbCI.low)}–{pct(activeTimeoutBucket.opProbCI.high)}
                            {timeoutSituation !== 'all' && ` (${deltaPp >= 0 ? `+${deltaPp}` : deltaPp}pp)`}
                          </small>
                        </div>
                        <div>
                          <span className="stat-lbl">ROUND WR</span>
                          <strong>{pct(activeTimeoutBucket.winCI.rate)}</strong>
                          <small className="mono">
                            {activeTimeoutBucket.winCI.k}/{activeTimeoutBucket.winCI.n} · {activeTimeoutBucket.seriesCount} ser
                          </small>
                        </div>
                        <div>
                          <span className="stat-lbl">FIRST KILL</span>
                          <strong>{pct(activeTimeoutBucket.firstKillCI.rate)}</strong>
                          <small className="mono">
                            med {activeTimeoutBucket.medianFirstKillT !== null ? `${activeTimeoutBucket.medianFirstKillT}s` : '—'}
                          </small>
                        </div>
                        <div>
                          <span className="stat-lbl">OUTLAW</span>
                          <strong>{pct(activeTimeoutBucket.outlawProbCI.rate)}</strong>
                          <small className="mono">
                            {activeTimeoutBucket.outlawProbCI.k}/{activeTimeoutBucket.outlawProbCI.n} rds
                          </small>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="two-col">
                  <div className="panel">
                    <div className="panel-title">LIKELY OPERATOR ANCHORS</div>
                    {activeTimeoutBucket.topOpCallouts.length === 0 ? (
                      <p className="empty">No Operator deployments in this round state.</p>
                    ) : (
                      <div className="list-rows">
                        {activeTimeoutBucket.topOpCallouts.map((c, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={`anchor-row ${focusCallout === c.callout ? 'focused' : ''}`}
                            onClick={() => setFocusCallout(c.callout)}
                          >
                            <span>#{idx + 1} {c.callout}</span>
                            <span className="mono muted">{c.count}r</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="panel">
                    <div className="panel-title">EARLY OPENING TELLS (≤20S)</div>
                    {activeTimeoutBucket.topOpeningTells.length === 0 ? (
                      <p className="empty">No recurring ≤20s tells in this split.</p>
                    ) : (
                      <div className="list-rows">
                        {activeTimeoutBucket.topOpeningTells.map((t, idx) => (
                          <div key={idx} className="tell-line">
                            <span>{t.tell}</span>
                            <span className="mono accent-amber">{t.count}r</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: INTERACTIVE EXECUTE STRESS-TEST */}
            {activeTab === 'stress' && (
              <div className="tab-body">
                <div className="panel stress-bar">
                  <div className="panel-title">EXECUTE ROUTE STRESS-TEST — CLICK MAP TO PLOT (2–8 WAYPOINTS)</div>
                  <div className="preset-row">
                    {presetRoutes.map((pr) => (
                      <button
                        key={pr.id}
                        type="button"
                        className="btn-preset"
                        onClick={() => setWaypoints(pr.waypoints)}
                      >
                        {pr.label}
                      </button>
                    ))}
                    <div className="preset-spacer" />
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={waypoints.length === 0}
                      onClick={() => setWaypoints((prev) => prev.slice(0, -1))}
                    >
                      <RotateCcw size={11} /> UNDO
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={waypoints.length === 0}
                      onClick={() => setWaypoints([])}
                    >
                      <Trash2 size={11} /> CLEAR ({waypoints.length})
                    </button>
                  </div>

                  <div className="pace-row">
                    <span className="mono">
                      HIT PACE <b>T+{executePace}S</b> ({executePace <= 12 ? 'RUSH' : executePace <= 25 ? 'DEFAULT' : 'LATE'})
                    </span>
                    <input
                      type="range"
                      min={6}
                      max={45}
                      step={1}
                      value={executePace}
                      onChange={(e) => setExecutePace(Number(e.target.value))}
                    />
                  </div>
                </div>

                {stressResult ? (
                  <>
                    <div className={`score-panel verdict-${stressResult.verdict.toLowerCase()}`}>
                      <div className="score-top">
                        <div className="score-big">
                          <strong>{stressResult.safetyScore}</strong>
                          <span>/ 100 SAFETY</span>
                        </div>
                        <div className="score-verdict">
                          <span className="verdict-tag">{stressResult.verdictLabel}</span>
                          <small className="mono muted">
                            {stressResult.hazardsCount} historical threats intersecting {stressResult.waypointsCount}-pt route @ T+{stressResult.executePaceSec}s
                          </small>
                        </div>
                      </div>

                      <div className="score-meter">
                        <div className="score-meter-fill" style={{ width: `${stressResult.safetyScore}%` }} />
                      </div>

                      {stressResult.preClearChecklist.length > 0 && (
                        <ol className="preclear-list">
                          {stressResult.preClearChecklist.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      )}
                    </div>

                    <div className="panel">
                      <div className="panel-title">INTERSECTED THREATS ({stressResult.hazards.length})</div>
                      {stressResult.hazards.length === 0 ? (
                        <p className="empty">No historical Operator anchors, setups, or high-volume cast rays intersect this route.</p>
                      ) : (
                        <div className="hazard-stack">
                          {stressResult.hazards.map((h, i) => (
                            <div
                              key={i}
                              className={`hazard-row sev-${h.severity.toLowerCase()}`}
                              onClick={() => setFocusCallout(h.callout)}
                            >
                              <div className="hazard-head">
                                <span className="hazard-kind">{h.kind.replace(/_/g, ' ')}</span>
                                <span className="mono hazard-pen">-{h.penalty}</span>
                              </div>
                              <b>{h.title}</b>
                              <p>{h.detail}</p>
                              <span className="hazard-fix">→ {h.counterAction}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <p className="honesty-note">{stressResult.honestyNote}</p>
                  </>
                ) : (
                  <div className="panel">
                    <p className="empty">Click 2+ points on the minimap or choose a preset route above to evaluate lane exposure.</p>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: OPERATOR PROFILER */}
            {activeTab === 'operator' && (
              <div className="tab-body">
                <div className="panel">
                  <div className="panel-title">SNIPER HOLDERS (OPERATOR · OUTLAW · MARSHAL)</div>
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
                          <th>Primary Spots</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.operatorProfile.holders.map((h, i) => (
                          <tr key={i}>
                            <td><b>{h.player}</b></td>
                            <td className="cap muted">{h.agent}</td>
                            <td><span className={`wpn wpn-${h.weapon}`}>{h.weapon}</span></td>
                            <td className="mono">{h.rounds}</td>
                            <td className="mono nowrap">
                              {pct(h.roundWinCI.rate)} <small className="muted">({pct(h.roundWinCI.low)}–{pct(h.roundWinCI.high)})</small>
                            </td>
                            <td className="mono nowrap">{pct(h.firstKillRate)} / {pct(h.firstDeathRate)}</td>
                            <td className="mono">{h.killsPerRound.toFixed(2)}</td>
                            <td className="muted">{h.topCallouts.map((c) => `${c.callout} (${c.count})`).join(', ')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-title">CLUSTERED OPERATOR ENGAGEMENT ZONES</div>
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
                          <td className="mono muted">#{idx + 1}</td>
                          <td><b>{s.callout}</b></td>
                          <td className="mono">{s.count}</td>
                          <td className="mono">{pct(s.share)}</td>
                          <td className="mono">{s.seriesCount}</td>
                          <td className="mono muted">{s.p25T}s–{s.p75T}s (med {s.medianT}s)</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 5: UTILITY CAST ORIGINS & AIM RAYS */}
            {activeTab === 'utility' && (
              <div className="tab-body">
                <p className="honesty-note">{report.validation.spatialHonestyNote}</p>
                <div className="panel">
                  <div className="panel-title">OPENING ABILITY CAST CLUSTERS (0–{report.phaseMaxT}S)</div>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Agent · Ability</th>
                        <th>Type</th>
                        <th>Cast Origin</th>
                        <th>Casts (Ser)</th>
                        <th>Timing</th>
                        <th>Coherence</th>
                        <th>Op-Paired</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.utilitySpots.map((u, idx) => (
                        <tr key={idx} className="clickable" onClick={() => setFocusCallout(u.callout)}>
                          <td><b className="cap">{u.agent}</b> <span className="muted">· {u.abilityLabel}</span></td>
                          <td><span className="cat-tag">{u.isPlaceable ? 'setup' : u.category}</span></td>
                          <td><b>{u.callout}</b></td>
                          <td className="mono">{u.count} <span className="muted">({u.seriesCount})</span></td>
                          <td className="mono nowrap">{u.medianT}s <small className="muted">({u.p25T}–{u.p75T}s)</small></td>
                          <td className="mono">{pct(u.aimCoherence)}</td>
                          <td className="mono nowrap muted">{u.opPairedCount > 0 ? `${u.opPairedCount}r` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 6: HEAD-TO-HEAD MATCHUP LAB */}
            {activeTab === 'matchup' && (
              <div className="tab-body">
                <div className="matchup-bar">
                  <span className="stat-lbl">OUR SQUAD</span>
                  <select value={ourTeamId} onChange={(e) => setOurTeamId(e.target.value)}>
                    {teams.map((t) => (
                      <option key={t.teamId} value={t.teamId}>
                        {t.name} ({t.circuit === 'Game Changers' ? 'GC' : t.circuit})
                      </option>
                    ))}
                  </select>
                  <span className="muted">
                    vs <b>{report.team.name}</b> ({report.side}) on <b>{report.map.name}</b>
                  </span>
                </div>

                {matchup ? (
                  <div className="panel">
                    <div className="panel-title">DIRECT CALLOUT COLLISIONS ({matchup.calloutCollisions.length})</div>
                    {matchup.calloutCollisions.length === 0 ? (
                      <p className="empty">
                        No overlapping opening utility callouts against opponent's primary Operator anchors — assign dedicated anti-Op utility to their #1 zone.
                      </p>
                    ) : (
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Callout</th>
                            <th>Opponent Threat</th>
                            <th>Our Utility</th>
                            <th>Delta</th>
                            <th>Verdict</th>
                          </tr>
                        </thead>
                        <tbody>
                          {matchup.calloutCollisions.map((c, i) => (
                            <tr key={i} className="clickable" onClick={() => setFocusCallout(c.callout)}>
                              <td><b>{c.callout}</b></td>
                              <td className="muted">{c.opponentThreat}</td>
                              <td>{c.ourExistingTool}</td>
                              <td className="mono">{c.timingDeltaSec >= 0 ? `+${c.timingDeltaSec}s` : `${c.timingDeltaSec}s`}</td>
                              <td><span className={`verdict ${c.verdict.toLowerCase()}`}>{c.verdict.replace(/_/g, ' ')}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : (
                  <p className="empty">Select a team and map played by both squads to run collision analysis.</p>
                )}
              </div>
            )}

            {/* TAB 7: WALK-FORWARD OUT-OF-SAMPLE VALIDATION */}
            {activeTab === 'validation' && (
              <div className="tab-body">
                <div className="panel">
                  <div className="panel-title">CHRONOLOGICAL WALK-FORWARD CHECK · {report.team.name.toUpperCase()}</div>
                  <p className="muted" style={{ margin: '0 0 12px', fontSize: 12.5 }}>
                    Predicts next-series primary callouts using strictly prior series (min 2 prior series) to test out-of-sample habit stability.
                  </p>
                  <div className="two-col">
                    <div className="metric-box">
                      <span className="stat-lbl">OP ANCHOR REPEATABILITY</span>
                      <strong>
                        {report.validation.operatorWalkForward.evaluatedSeries > 0
                          ? `${pct(report.validation.operatorWalkForward.top2Rate)} (${report.validation.operatorWalkForward.top2Hits}/${report.validation.operatorWalkForward.evaluatedSeries})`
                          : 'Insufficient history'}
                      </strong>
                      <small className="mono muted">
                        {report.validation.operatorWalkForward.status}
                        {report.validation.operatorWalkForward.evaluatedSeries > 0 &&
                          ` · CI ${pct(report.validation.operatorWalkForward.top2Wilson.low)}–${pct(report.validation.operatorWalkForward.top2Wilson.high)}`}
                      </small>
                    </div>
                    <div className="metric-box">
                      <span className="stat-lbl">OPENING UTILITY REPEATABILITY</span>
                      <strong>
                        {report.validation.utilityWalkForward.evaluatedSeries > 0
                          ? `${pct(report.validation.utilityWalkForward.top2Rate)} (${report.validation.utilityWalkForward.top2Hits}/${report.validation.utilityWalkForward.evaluatedSeries})`
                          : 'Insufficient history'}
                      </strong>
                      <small className="mono muted">
                        {report.validation.utilityWalkForward.status}
                        {report.validation.utilityWalkForward.evaluatedSeries > 0 &&
                          ` · +${pct(report.validation.utilityWalkForward.liftVsRandom)} lift vs random`}
                      </small>
                    </div>
                  </div>
                </div>

                {benchmark && (
                  <div className="panel">
                    <div className="panel-title">CORPUS-WIDE OUT-OF-SAMPLE BENCHMARK</div>
                    <div className="two-col">
                      <div className="metric-box">
                        <span className="stat-lbl">OP SPOT TOP-2 NEXT-SERIES HIT</span>
                        <strong className="accent-mint">{pct(benchmark.operatorSpotRepeatability.top2Wilson.rate)}</strong>
                        <small className="mono muted">
                          {benchmark.operatorSpotRepeatability.top2Wilson.k}/{benchmark.operatorSpotRepeatability.evaluatedNextSeries} series · {benchmark.operatorSpotRepeatability.teamMapCohorts} cohorts · +{pct(benchmark.operatorSpotRepeatability.liftVsRandom)} lift
                        </small>
                      </div>
                      <div className="metric-box">
                        <span className="stat-lbl">OPENING UTILITY TOP-2 HIT</span>
                        <strong className="accent-mint">{pct(benchmark.openingUtilityRepeatability.top2Wilson.rate)}</strong>
                        <small className="mono muted">
                          {benchmark.openingUtilityRepeatability.top2Wilson.k}/{benchmark.openingUtilityRepeatability.evaluatedNextSeries} series · {benchmark.openingUtilityRepeatability.teamMapCohorts} cohorts · +{pct(benchmark.openingUtilityRepeatability.liftVsRandom)} lift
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
        <span>COUNTERCALL · CLOUD9 × JETBRAINS SKY&apos;S THE LIMIT 2026</span>
        <span>Not endorsed by Riot Games. VALORANT is a trademark of Riot Games, Inc.</span>
      </footer>
    </div>
  );
}

export default App;
