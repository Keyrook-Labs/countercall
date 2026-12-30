import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, Check, ChevronDown, Copy, FileText, LayoutGrid, Link2 } from 'lucide-react';
import {
  evaluateExecutePlanClient,
  isOpHazard,
  fetchBenchmark,
  fetchMapPool,
  fetchMatchup,
  fetchOverview,
  fetchOwnMapReports,
  fetchReport,
  fetchTeamMaps,
  fetchTeams,
  isAbortError,
  isStaticDemoActive,
  reportKey,
  reportMatches,
  runStressTest,
} from './api';
import { COPY_LABELS, TIMEOUT_SITUATIONS, coachBriefMarkdown, createCopyFeedback, writeClipboard, type CopyState } from './brief';
import { buildDossierHash, dossierMaps, parseDossierHash } from './dossier';
import { shortTeam } from './format';
import { DEFAULT_PACE, buildPresetRoutes, presetForCallout } from './presets';
import { pickDefaultMap, pickDefaultTeams } from './selection';
import { CiWhisker, type WhiskerTone } from './components/CiWhisker';
import { CommandPalette } from './components/CommandPalette';
import { DossierView } from './components/DossierView';
import { ExecutePanel } from './components/ExecutePanel';
import { useExecutePlayback } from './components/ExecuteTransport';
import { MapPoolMatrix, MapPoolStrip } from './components/MapPool';
import { MethodologyDrawer } from './components/MethodologyDrawer';
import { RoundClock, type ReplaySpeed } from './components/RoundClock';
import { ScoutPanel, type MatchupStatus } from './components/ScoutPanel';
import { SelfScoutView, type EvidenceJump } from './components/SelfScoutView';
import { TacticalMap, type MapLayer, type MapSim } from './components/TacticalMap';
import { TimeoutPanel } from './components/TimeoutPanel';
import { useTimeoutClock } from './components/TimeoutClock';
import { callRecord, calledIn, clearCalled, toggleCalled, type CalloutLog } from './lib/calloutLog';
import { DEFAULT_COUNTER_BUDGET, optimizeCounterPlan, placeOnMap, planCounter, suggestCounter, type OptimalCounterPlan } from './lib/counterWhiteboard';
import {
  buildTimeoutExecuteBrief,
  executeEconomyLabel,
  matchingPinnedExecute,
  readPinnedExecute,
  storePinnedExecute,
  type ScopedExecuteBrief,
} from './lib/timeoutExecuteHandoff';
import { crossingState, hazardContacts, pointAt, progressAt } from './lib/executePlayback';
import { COUNTER_LIMIT, counterTime, type Pt } from './lib/sightline';
import { replayTimeline, seekTime } from './lib/replayEvents';
import {
  compareRoutes,
  nextAlternate,
  pickFirstComparison,
  pickNote,
  routeLabel,
  samePlan,
  scopedPlan,
  type PinnedPlan,
  type RoutePlan,
} from './lib/routeCompare';
import { buildScoutingPack, type PinnedComparison, type ScoutingPack } from './lib/scoutingPack';
import { evidenceReplayPool, matchesEvidenceRound, matchupDelta, pickOwnTeam, selfScoutAudit } from './lib/selfScout';
import { buildCadence } from './lib/timeoutCadence';
import type { TimeoutPhaseKey } from './lib/timeoutClock';
import { buildViewLink, buildViewPath, parseViewSearch, resolveKnown, type ViewState } from './lib/urlState';
import type {
  CounterKind,
  CounterUtility,
  LeagueBenchmark,
  MapPoolResponse,
  MatchupReport,
  OverviewData,
  StressTestResult,
  TeamItem,
  TeamMapItem,
  TeamMapReport,
  WilsonCI,
} from './types';

type Mode = 'scout' | 'self-scout' | 'timeout' | 'execute';
type Side = 'defender' | 'attacker';
type Waypoints = [number, number][];

/** The matchday journey from pre-match reads to timeout calls, route prep and print. */
const JOURNEY: { id: Mode; num: string; label: string; hint: string }[] = [
  { id: 'scout', num: '01', label: 'Scout', hint: 'Pre-match' },
  { id: 'self-scout', num: '02', label: 'Self-Scout', hint: 'Audit our habits' },
  { id: 'timeout', num: '03', label: '60s Timeout', hint: 'Live call' },
  { id: 'execute', num: '04', label: 'Execute Lab', hint: 'Stress-test' },
];
const SQUAD_STORAGE_KEY = 'countercall.squad';
const LINK_LABELS: Record<CopyState, string> = { idle: 'Copy view link', copied: 'Copied', failed: 'Copy failed' };

/** Telemetry cell: headline rate as a large numeral, whisker and Wilson 95% CI + n underneath. */
const TeleCI: React.FC<{ ci: WilsonCI; baseline?: number | null; tone?: WhiskerTone; label: string }> = ({
  ci,
  baseline = null,
  tone = 'neutral',
  label,
}) => (
  <>
    <span className="tele-value num">{ci.n ? `${Math.round(ci.rate * 100)}%` : '–'}</span>
    <span className="tele-ci">
      <CiWhisker ci={ci} baseline={baseline} tone={tone} readout="none" width={56} label={label} />
      <small className="num">
        {ci.n ? `${Math.round(ci.low * 100)}–${Math.round(ci.high * 100)} · ` : ''}n={ci.n}
      </small>
    </span>
  </>
);

function ignoreAbort(err: unknown) {
  if (!isAbortError(err)) console.error(err);
}

function isTypingTarget(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLElement &&
    (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
  );
}

function readStoredSquad(): string | null {
  try {
    return window.localStorage.getItem(SQUAD_STORAGE_KEY);
  } catch {
    return null;
  }
}

const BrandMark: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M2 7V2H7M17 2H22V7M22 17V22H17M7 22H2V17" stroke="currentColor" strokeWidth="1.8" />
    <rect x="8.5" y="8.5" width="7" height="7" stroke="var(--threat)" strokeWidth="1.8" />
  </svg>
);

export function App() {
  // Permalink requested on load (?team=&map=&side=&bucket=). Values are format-sanitized here and
  // resolved against the loaded catalogue later; anything unknown falls back to the defaults.
  const initialView = useRef<ViewState>(parseViewSearch(window.location.search));
  const pendingMapRef = useRef<string | null>(initialView.current.map);
  const [hash, setHash] = useState<string>(() => window.location.hash);
  const [boot, setBoot] = useState<'loading' | 'ready' | 'error'>('loading');
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [benchmark, setBenchmark] = useState<LeagueBenchmark | null>(null);
  const [teams, setTeams] = useState<TeamItem[]>([]);

  const [squadId, setSquadId] = useState<string | null>(null);
  const [scoutId, setScoutId] = useState<string>('');
  const [vsOn, setVsOn] = useState(false);
  const [teamMapsState, setTeamMapsState] = useState<{ teamId: string; maps: TeamMapItem[] } | null>(null);
  const [poolState, setPoolState] = useState<{ key: string; pool: MapPoolResponse } | null>(null);
  const [selectedMap, setSelectedMap] = useState('');
  const [side, setSide] = useState<Side>(() => initialView.current.side ?? 'defender');
  const [reportState, setReportState] = useState<{
    key: string;
    status: 'loading' | 'ready' | 'unavailable';
    report: TeamMapReport | null;
  } | null>(null);

  const [mode, setMode] = useState<Mode>(() => initialView.current.view ?? (initialView.current.bucket ? 'timeout' : 'scout'));
  const [layers, setLayers] = useState<Record<MapLayer, boolean>>({ operators: true, sync: true, utilities: false });
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [focusCallout, setFocusCallout] = useState<string | null>(null);
  const [timeoutKey, setTimeoutKey] = useState(() => initialView.current.bucket ?? 'full_buy');

  const [waypoints, setWaypoints] = useState<Waypoints>([]);
  const [pace, setPace] = useState(DEFAULT_PACE);
  const [counters, setCounters] = useState<CounterUtility[]>([]);
  const [counterTool, setCounterTool] = useState<CounterKind | null>(null);
  const [counterNote, setCounterNote] = useState('');
  const [counterBudget, setCounterBudget] = useState<number>(DEFAULT_COUNTER_BUDGET);
  const [liveStress, setLiveStress] = useState<{ key: string; result: StressTestResult } | null>(null);
  const [pinnedPlan, setPinnedPlan] = useState<PinnedPlan | null>(null);
  const [calloutLog, setCalloutLog] = useState<CalloutLog>({});
  const seededRef = useRef('');
  const stagePane = useRef<HTMLElement>(null);

  const [matchupState, setMatchupState] = useState<{
    key: string;
    status: 'loading' | 'ready' | 'unavailable';
    data: MatchupReport | null;
  } | null>(null);

  const [selectedReplayId, setSelectedReplayId] = useState<number | null>(null);
  const [replayTime, setReplayTime] = useState<number | null>(null);
  const [evidenceJump, setEvidenceJump] = useState<(EvidenceJump & { scope: string }) | null>(null);
  const backToSelfScout = useRef<HTMLButtonElement>(null);
  const evidenceTrigger = useRef<HTMLButtonElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);

  const [palette, setPalette] = useState<null | 'scout' | 'squad'>(null);
  const [poolOpen, setPoolOpen] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const copyFeedback = useRef<ReturnType<typeof createCopyFeedback> | null>(null);
  if (!copyFeedback.current) copyFeedback.current = createCopyFeedback(setCopyState);
  useEffect(() => () => copyFeedback.current?.dispose(), []);
  const [linkState, setLinkState] = useState<CopyState>('idle');
  const linkFeedback = useRef<ReturnType<typeof createCopyFeedback> | null>(null);
  if (!linkFeedback.current) linkFeedback.current = createCopyFeedback(setLinkState);
  useEffect(() => () => linkFeedback.current?.dispose(), []);
  const [pinnedExecute, setPinnedExecute] = useState<ScopedExecuteBrief | null>(null);
  const [commsCopied, setCommsCopied] = useState(false);
  const timeoutClock = useTimeoutClock();

  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const dossierParams = useMemo(() => parseDossierHash(hash), [hash]);

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([fetchOverview(ctrl.signal), fetchTeams('ALL', '', ctrl.signal), fetchBenchmark(ctrl.signal)])
      .then(([ov, tlist, bm]) => {
        if (ctrl.signal.aborted) return;
        setOverview(ov);
        setTeams(tlist);
        setBenchmark(bm);
        setPinnedExecute(readPinnedExecute(ov?.mode === 'synthetic_demo' || isStaticDemoActive()));
        const d = pickDefaultTeams(tlist, readStoredSquad());
        const linkedSquad = resolveKnown(initialView.current.own, tlist.map((t) => t.teamId)) ?? d.squadId;
        setSquadId(linkedSquad);
        setVsOn(!!linkedSquad);
        const scout = resolveKnown(initialView.current.team, tlist.map((t) => t.teamId)) ?? d.scoutId;
        if (scout) setScoutId(scout);
        setBoot('ready');
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        console.error(err);
        setBoot('error');
      });
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    if (!scoutId) return;
    const ctrl = new AbortController();
    fetchTeamMaps(scoutId, ctrl.signal)
      .then((maps) => {
        if (ctrl.signal.aborted) return;
        setTeamMapsState({ teamId: scoutId, maps });
        const linked = resolveKnown(pendingMapRef.current, maps.map((m) => m.map));
        pendingMapRef.current = null;
        setSelectedMap((prev) => linked ?? (maps.some((m) => m.map === prev) ? prev : pickDefaultMap(maps)));
      })
      .catch(ignoreAbort);
    return () => ctrl.abort();
  }, [scoutId]);

  const vsId = vsOn && squadId && squadId !== scoutId ? squadId : null;
  const poolKey = scoutId ? `${scoutId}|${vsId ?? ''}` : '';
  useEffect(() => {
    if (!poolKey) return;
    const ctrl = new AbortController();
    fetchMapPool(scoutId, vsId, ctrl.signal)
      .then((pool) => {
        if (!ctrl.signal.aborted) setPoolState({ key: poolKey, pool });
      })
      .catch(ignoreAbort);
    return () => ctrl.abort();
  }, [poolKey]);
  const pool = poolState?.key === poolKey ? poolState.pool : null;

  const mapsReady =
    !!teamMapsState && teamMapsState.teamId === scoutId && teamMapsState.maps.some((m) => m.map === selectedMap);
  const currentKey = scoutId && selectedMap ? reportKey(scoutId, selectedMap, side) : '';

  useEffect(() => {
    if (!mapsReady || !currentKey) return;
    const ctrl = new AbortController();
    const key = currentKey;
    const [teamId, mapKey] = [scoutId, selectedMap];
    setReportState({ key, status: 'loading', report: null });
    fetchReport(teamId, mapKey, side, 35, ctrl.signal)
      .then((rep) => {
        if (ctrl.signal.aborted) return;
        const ok = reportMatches(rep, teamId, mapKey, side);
        setReportState({ key, status: ok ? 'ready' : 'unavailable', report: ok ? rep : null });
      })
      .catch(ignoreAbort);
    return () => ctrl.abort();
  }, [currentKey, mapsReady]);

  const report =
    reportState && reportState.key === currentKey && reportState.status === 'ready' ? reportState.report : null;
  const reportStatus: 'loading' | 'ready' | 'unavailable' | 'no-maps' =
    teamMapsState?.teamId === scoutId && teamMapsState.maps.length === 0
      ? 'no-maps'
      : reportState && reportState.key === currentKey
      ? reportState.status
      : 'loading';

  useEffect(() => {
    setFocusCallout(null);
    setSelectedReplayId(null);
    setReplayTime(null);
    setPlaying(false);
    setWaypoints([]);
    setPace(DEFAULT_PACE);
    setPinnedPlan(null);
    setCounters([]);
    setCounterTool(null);
    setCounterNote('');
    seededRef.current = '';
  }, [currentKey]);

  const presets = useMemo(() => (report ? buildPresetRoutes(report) : []), [report]);

  useEffect(() => {
    if (mode !== 'execute' || !report || waypoints.length > 0 || presets.length === 0) return;
    if (seededRef.current === currentKey) return;
    seededRef.current = currentKey;
    setWaypoints((presets.find((p) => p.tempo === 'default') ?? presets[0]).waypoints);
  }, [mode, report, presets, waypoints.length, currentKey]);

  const stressKey = report && waypoints.length >= 2 ? `${currentKey}|${pace}|${JSON.stringify([waypoints, counters])}` : '';
  const clientStress = useMemo(
    () => (report && waypoints.length >= 2 ? evaluateExecutePlanClient(report, waypoints, pace, counters) : null),
    [report, waypoints, pace, counters]
  );
  useEffect(() => {
    if (!stressKey || !report || mode !== 'execute' || isStaticDemoActive()) return;
    const ctrl = new AbortController();
    const key = stressKey;
    const timer = window.setTimeout(() => {
      runStressTest(report, waypoints, pace, ctrl.signal, counters)
        .then((result) => {
          if (!ctrl.signal.aborted) setLiveStress({ key, result });
        })
        .catch(ignoreAbort);
    }, 120);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [stressKey, mode]);
  const stressResult = liveStress?.key === stressKey ? liveStress.result : clientStress;
  const previews = useMemo(
    () => (report ? presets.map((p) => evaluateExecutePlanClient(report, p.waypoints, p.pace).exposureIndex) : []),
    [report, presets]
  );

  // Plan A is the pinned route; Plan B is whatever is live. The scope check hides a plan from
  // another team, map or side even on the render before it is cleared.
  const planA = scopedPlan(pinnedPlan, currentKey);
  const planB = useMemo<RoutePlan | null>(
    () => (waypoints.length >= 2 ? { label: routeLabel(presets, waypoints), waypoints, pace, counters } : null),
    [presets, waypoints, pace, counters]
  );
  const comparison = useMemo(() => (report && planA && planB ? compareRoutes(report, planA, planB) : null), [report, planA, planB]);
  const executeBrief = useMemo(() => {
    if (mode !== 'execute' || !report || !planB || !stressResult || stressResult.verdict === 'INSUFFICIENT_DATA') return null;
    const planADelta = comparison && comparison.a.exposure !== null && comparison.b.exposure !== null
      ? comparison.a.exposure - comparison.b.exposure : null;
    return buildTimeoutExecuteBrief({ report, routeLabel: planB.label, paceSec: pace, result: stressResult, planADelta });
  }, [mode, report, planB, pace, stressResult, comparison]);
  const alternate = nextAlternate(presets, waypoints, planA?.waypoints ?? null);
  const applyPreset = (p: Pick<RoutePlan, 'waypoints' | 'pace' | 'counters'>) => {
    setWaypoints(p.waypoints);
    setPace(p.pace);
    setCounters(p.counters ?? []);
    setCounterTool(null);
    setCounterNote('');
    setFocusCallout(null);
  };
  const pinPlanA = () => {
    if (planB) setPinnedPlan({ ...planB, scope: currentKey });
  };
  // The first click picks both routes so the safer one reads as Plan B; later clicks step through presets.
  const compareAlternate = () => {
    if (planA) {
      if (alternate) applyPreset(alternate);
      return;
    }
    const pick = report && planB ? pickFirstComparison(report, presets, planB) : null;
    if (!pick) return;
    setPinnedPlan({ ...pick.planA, scope: currentKey, pick });
    applyPreset(pick.planB);
  };
  // The reason for the pick is shown only while both picked routes are still on screen.
  const autoPickNote = planA?.pick && planB && samePlan(planB, planA.pick.planB) ? pickNote(planA.pick) : null;
  const swapPlans = () => {
    if (!planA || !planB) return;
    setPinnedPlan({ ...planB, scope: currentKey });
    applyPreset(planA);
  };

  const suggestion = useMemo(() => mode === 'execute' && report && clientStress
    ? suggestCounter(report, waypoints, pace, counters, clientStress) : null, [mode, report, clientStress, waypoints, pace, counters]);
  const optimalPlan = useMemo(() => mode === 'execute' && report && waypoints.length >= 2
    ? optimizeCounterPlan(report, waypoints, pace, counterBudget) : null, [mode, report, waypoints, pace, counterBudget]);
  const applyCounterOptimization = (result: OptimalCounterPlan) => {
    setCounters(result.counters);
    setCounterTool(null);
    setCounterNote(`Optimal ${result.counters.length}-piece counter: +${result.safetyGain} safety (${executeEconomyLabel(result.economy)}).`);
  };
  const applyOptimalCounter = () => {
    if (!optimalPlan || !planB) return;
    if (!planA) setPinnedPlan({ ...planB, counters: [], scope: currentKey });
    applyCounterOptimization(optimalPlan);
  };
  const removeCounter = (index: number) => {
    setCounters((current) => current.filter((_, i) => index !== i));
    setCounterNote('');
  };
  const putCounter = (placement: CounterUtility | null) => {
    if (!placement) {
      setCounterNote('This route has no eligible crossing for that counter.');
      return;
    }
    const existing = counters.findIndex((c) => c.kind === placement.kind && c.perchIndex === placement.perchIndex);
    if (existing < 0 && counters.length >= COUNTER_LIMIT) {
      setCounterNote('Both slots are in use. Remove a counter to place another.');
      return;
    }
    setCounters(existing < 0 ? [...counters, placement] : counters.map((c, i) => i === existing ? placement : c));
    setCounterNote('');
  };
  const togglePerchCounter = (perch: number) => {
    if (!counterTool || !report || !planB) return;
    const existing = counters.findIndex((c) => c.kind === counterTool && c.perchIndex === perch);
    if (existing >= 0) removeCounter(existing);
    else putCounter(planCounter(report, waypoints, pace, counterTool, perch));
  };
  const clickMap = (u: number, v: number) => {
    if (counterTool && report && planB) putCounter(placeOnMap(report, waypoints, pace, counterTool, [u, v]));
    else setWaypoints((w) => w.length >= 8 ? w : [...w, [u, v]]);
  };
  const selectCounterTool = (kind: CounterKind) => {
    setCounterTool((current) => current === kind ? null : kind);
    setCounterNote('');
  };
  const editRoute = (route: Pt[]) => {
    setWaypoints(route);
    if (route.length < 2) {
      setCounterTool(null);
      setCounterNote('');
    }
    if (!route.length) setCounters([]);
  };

  const sim = useExecutePlayback(pace, stressKey);
  const contacts = useMemo(
    () => (report && stressResult ? hazardContacts(waypoints, stressResult.hazards, report, pace) : []),
    [report, stressResult, waypoints, pace]
  );
  const crossing = useMemo(() => crossingState(contacts, sim.t), [contacts, sim.t]);

  const ourSide: Side = side === 'defender' ? 'attacker' : 'defender';
  const ownId = pickOwnTeam(teams, { squadId, scoutedId: scoutId });
  const ownMapKey = mapsReady && ownId ? `${ownId}|${selectedMap}` : '';
  const [ownMapState, setOwnMapState] = useState<{
    key: string;
    reports: Awaited<ReturnType<typeof fetchOwnMapReports>>;
  } | null>(null);
  useEffect(() => {
    if (!ownMapKey || !ownId) return;
    const ctrl = new AbortController();
    fetchOwnMapReports(ownId, selectedMap, ctrl.signal)
      .then((reports) => {
        if (!ctrl.signal.aborted) setOwnMapState({ key: ownMapKey, reports });
      })
      .catch(ignoreAbort);
    return () => ctrl.abort();
  }, [ownMapKey, ownId, selectedMap]);
  const ownReports = ownMapState?.key === ownMapKey ? ownMapState.reports : null;
  const ownReport = ownReports?.[ourSide] ?? null;
  const ownReplays = useMemo(() => ownReport ? evidenceReplayPool(ownReport) : [], [ownReport]);
  const selfScoutScope = `${currentKey}|${ownId ?? ''}`;
  const ownAudit = useMemo(() => ownReport?.habitLedger ? selfScoutAudit(ownReport) : null, [ownReport]);
  const delta = useMemo(() => {
    if (!ownAudit || !ownReport || !report?.habitLedger || ownId === scoutId || !report.sample.roundsCount) return null;
    return matchupDelta(ownReport, report);
  }, [ownAudit, ownReport, report, ownId, scoutId]);

  const matchupKey = vsId && report ? `${vsId}|${currentKey}` : '';
  useEffect(() => {
    if (!matchupKey || !vsId) return;
    const ctrl = new AbortController();
    const key = matchupKey;
    setMatchupState({ key, status: 'loading', data: null });
    fetchMatchup(vsId, scoutId, selectedMap, ourSide, ctrl.signal)
      .then((m) => {
        if (!ctrl.signal.aborted) setMatchupState({ key, status: m ? 'ready' : 'unavailable', data: m });
      })
      .catch(ignoreAbort);
    return () => ctrl.abort();
  }, [matchupKey]);
  const matchupStatus: MatchupStatus = !vsOn
    ? 'off'
    : !squadId
    ? 'no-squad'
    : squadId === scoutId
    ? 'same-team'
    : matchupState?.key === matchupKey
    ? matchupState.status
    : 'loading';
  const matchup = matchupState?.key === matchupKey ? matchupState.data : null;

  const evidenceReplay = mode === 'self-scout' && evidenceJump?.scope === selfScoutScope ? evidenceJump : null;
  const replayReport = evidenceReplay ? ownReport : report;
  const activeReplay = (evidenceReplay ? ownReplays : report?.replays)?.find((r) => r.id === selectedReplayId) ?? null;
  const watchingEvidence = !!(evidenceReplay && activeReplay);
  useEffect(() => {
    if (watchingEvidence) backToSelfScout.current?.focus();
    else if (evidenceTrigger.current) {
      evidenceTrigger.current.focus({ preventScroll: true });
      evidenceTrigger.current = null;
    }
  }, [watchingEvidence]);
  useEffect(() => setEvidenceJump(null), [selfScoutScope]);

  const replayMaxT = useMemo(() => {
    if (!activeReplay || activeReplay.events.length === 0) return 45;
    return Math.max(25, Math.ceil(Math.max(evidenceReplay?.round.anchorSec ?? 0, ...activeReplay.events.map((e) => e.t)) + 2));
  }, [activeReplay, evidenceReplay]);
  const timeline = useMemo(
    () =>
      replayReport && activeReplay
        ? replayTimeline(activeReplay.events, {
            callouts: replayReport.map.callouts,
            scoutedTeamId: replayReport.team.teamId,
            syncs: replayReport.pairedUtilitySyncs,
          })
        : [],
    [replayReport, activeReplay]
  );
  const jumpToEvent = useCallback(
    (eventT: number) => {
      setPlaying(false);
      setReplayTime(seekTime(eventT, replayMaxT));
    },
    [replayMaxT]
  );

  const selectReplay = (id: number | null) => {
    sim.reset();
    setSelectedReplayId(id);
    setReplayTime(id !== null ? 0 : null);
    setPlaying(false);
    setEvidenceJump(null);
    // Selecting a replay while on Timeout or Execute switches back to Scout so live overlays are never masked.
    if (id !== null && mode !== 'scout') setMode('scout');
  };

  const watchEvidence = (jump: EvidenceJump, trigger: HTMLButtonElement) => {
    if (!ownReplays.some((replay) => replay.id === jump.replayId && matchesEvidenceRound(replay, jump.round))) return;
    sim.reset();
    evidenceTrigger.current = trigger;
    setEvidenceJump({ ...jump, scope: selfScoutScope });
    setSelectedReplayId(jump.replayId);
    setReplayTime(jump.round.seekSec);
    setPlaying(false);
  };

  const changeMode = (m: Mode) => {
    if (m !== 'execute') sim.reset();
    setMode(m);
    // The 60s Timeout and Execute Lab read off the live map, whose Op perches, wedges and tells a replay hides.
    if (m !== 'scout' && selectedReplayId !== null) selectReplay(null);
  };

  const counterInExecute = (callout: string) => {
    if (!report) return;
    if (stagePane.current) stagePane.current.scrollTop = 0;
    changeMode('execute');
    const route = presetForCallout(report, presets, callout) ?? planB ?? presets.find((p) => p.tempo === 'default') ?? presets[0];
    if (!route) return;

    const baseline = { ...route, counters: [] };
    seededRef.current = currentKey;
    applyPreset(baseline);
    setPinnedPlan({ ...baseline, scope: currentKey });
    setCounterBudget(DEFAULT_COUNTER_BUDGET);
    const optimized = optimizeCounterPlan(report, route.waypoints, route.pace, DEFAULT_COUNTER_BUDGET);
    if (optimized) applyCounterOptimization(optimized);
    else setCounterNote('No eligible counter-utility crossing on this route.');
  };

  const teamById = (id: string | null) => (id ? teams.find((t) => t.teamId === id) ?? null : null);
  const scoutTeam = teamById(scoutId);
  const squadTeam = teamById(squadId);
  const squadName = squadTeam ? shortTeam(squadTeam.name) : null;
  const isDemo = overview?.mode === 'synthetic_demo' || isStaticDemoActive();
  const activeExecute = matchingPinnedExecute(pinnedExecute, scoutId, selectedMap, side);
  const updatePinnedExecute = (pin: ScopedExecuteBrief | null) => {
    setPinnedExecute(pin);
    storePinnedExecute(isDemo, pin);
  };

  const activeBucket = report?.timeoutBuckets?.[timeoutKey] ?? null;
  const cadence = useMemo(
    () => (report ? buildCadence(report, timeoutKey, presets, pace) : null),
    [report, timeoutKey, presets, pace]
  );
  const clockLive = timeoutClock.view.status === 'running' || timeoutClock.view.status === 'paused';
  const phaseCallout = clockLive && cadence ? cadence[timeoutClock.view.phase.key].callout : null;

  const toggleCallout = (phase: TimeoutPhaseKey) => {
    if (!cadence) return;
    const situation = TIMEOUT_SITUATIONS.find((s) => s.key === timeoutKey)?.label ?? timeoutKey;
    const call = callRecord(cadence[phase], situation, timeoutClock.view);
    setCalloutLog((log) => toggleCalled(log, currentKey, call));
  };
  /** Checked-off calls that go into this map's pack: both sides. */
  const packCalls = report
    ? (['defender', 'attacker'] as const).reduce((n, s) => n + calledIn(calloutLog, reportKey(report.team.teamId, report.map.key, s)).length, 0)
    : 0;

  const pinnedComparison: PinnedComparison | null =
    report && comparison
      ? { teamId: report.team.teamId, mapKey: report.map.key, side, result: comparison }
      : null;

  /** The open report plus the other side of the same map. */
  const buildPack = async (): Promise<ScoutingPack> => {
    if (!report) throw new Error('No report loaded');
    const [otherReport, squadReports] = await Promise.all([
      fetchReport(report.team.teamId, report.map.key, ourSide, 35),
      ownReports ?? (ownId ? fetchOwnMapReports(ownId, report.map.key) : null),
    ]);
    return buildScoutingPack({
      team: report.team,
      vsTeam: ownId !== scoutId ? teamById(ownId) : null,
      mapKey: report.map.key,
      defense: side === 'defender' ? report : otherReport,
      attack: side === 'attacker' ? report : otherReport,
      benchmark,
      isSynthetic: isDemo,
      comparison: pinnedComparison,
      pinnedExecute,
      calloutLog,
      ownWatches: Object.values(squadReports ?? {}).flatMap((rep) => rep?.habitLedger ? [selfScoutAudit(rep)] : []),
    });
  };

  const view: ViewState = {
    team: scoutId || null,
    map: selectedMap || null,
    side,
    bucket: mode === 'timeout' ? timeoutKey : null,
    view: mode === 'self-scout' || mode === 'execute' ? mode : null,
    own: squadId ?? (mode === 'self-scout' ? ownId : null),
  };
  const viewReady = boot === 'ready' && !!scoutId && mapsReady;
  useEffect(() => {
    if (!viewReady) return;
    const next = buildViewPath(window.location, view);
    const cur = window.location.pathname + window.location.search + window.location.hash;
    if (next !== cur) window.history.replaceState(window.history.state, '', next);
  }, [viewReady, view.team, view.map, view.side, view.bucket, view.view, view.own, hash]);

  const handleCopyLink = () => {
    void linkFeedback.current?.copy(buildViewLink(window.location, view), writeClipboard);
  };

  const openDossier = () => {
    if (!scoutId) return;
    const ordered = pool?.maps.map((m) => m.map) ?? teamMapsState?.maps.map((m) => m.map) ?? [];
    const dossierSquad = mode === 'self-scout' ? (ownId === scoutId ? null : ownId) : vsId;
    window.location.hash = buildDossierHash({ teamId: scoutId, maps: dossierMaps(selectedMap, ordered), vsTeamId: dossierSquad });
  };

  const closeDossier = () => {
    window.history.pushState(null, '', window.location.pathname + window.location.search);
    setHash('');
  };

  const copyText = (): string | null =>
    report ? coachBriefMarkdown(report, {
      mode, timeoutKey, stress: stressResult, synthetic: isDemo, calloutLog, ownAudit, delta, pinnedExecute: activeExecute,
    }) : null;

  const handleCopy = () => {
    const text = copyText();
    if (!text) return;
    void copyFeedback.current?.copy(text, writeClipboard);
  };

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      setPalette((p) => (p ? null : 'scout'));
      return;
    }
    if (e.key === 'Escape') {
      if (palette || poolOpen || methodOpen) {
        setPalette(null);
        setPoolOpen(false);
        setMethodOpen(false);
      } else if (watchingEvidence) {
        selectReplay(null);
      } else {
        setFocusCallout(null);
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      }
      return;
    }
    if (palette || poolOpen || methodOpen || dossierParams) return;
    if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.shiftKey && (e.key === 'P' || e.key === 'p')) {
      e.preventDefault();
      setPoolOpen((v) => !v);
      return;
    }
    if (e.key === 'd') setSide('defender');
    else if (e.key === 'a') setSide('attacker');
    else if (e.key === ' ' && (activeReplay || (mode === 'execute' && waypoints.length >= 2))) {
      const t = e.target as HTMLElement | null;
      // Focused buttons keep their native Space. Waypoints have no Space action, so it falls through to playback.
      if (t && !t.classList.contains('wp') && (t.tagName === 'BUTTON' || t.getAttribute('role') === 'button')) return;
      e.preventDefault();
      if (activeReplay) {
        if ((replayTime ?? 0) >= replayMaxT) setReplayTime(0);
        setPlaying((p) => !p);
      } else sim.toggle();
    } else if ((e.key === '[' || e.key === ']') && activeReplay) {
      e.preventDefault();
      const delta = e.key === '[' ? -1 : 1;
      setPlaying(false);
      setReplayTime((t) => Math.max(0, Math.min(replayMaxT, (t ?? 0) + delta)));
    } else if (mode === 'timeout' && /^[1-9]$/.test(e.key)) {
      const sit = TIMEOUT_SITUATIONS[Number(e.key) - 1];
      if (sit && report?.timeoutBuckets?.[sit.key]) setTimeoutKey(sit.key);
    } else if (mode === 'timeout' && (e.key === 't' || e.key === 'T')) {
      e.preventDefault();
      timeoutClock.toggle();
    } else if (mode === 'timeout' && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault();
      timeoutClock.reset();
    }
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);

  if (boot === 'loading') return <div className="boot">Loading CounterCall</div>;
  if (boot === 'error') return <div className="boot">Could not load teams. Check the API server or reload.</div>;

  if (dossierParams) {
    return (
      <DossierView
        params={dossierParams}
        teams={teams}
        benchmark={benchmark}
        isDemo={isDemo}
        comparison={pinnedComparison}
        pinnedExecute={pinnedExecute}
        calloutLog={calloutLog}
        ownTeamId={dossierParams.vsTeamId ?? ownId}
        onBack={closeDossier}
      />
    );
  }

  const op = report?.operatorProfile;
  const simActive = mode === 'execute' && sim.t !== null && waypoints.length >= 2 && !activeReplay;
  const simProgress = progressAt(sim.t ?? 0, pace);
  const mapSim: MapSim | null = simActive
    ? {
        t: sim.t ?? 0,
        progress: simProgress,
        point: pointAt(waypoints, simProgress),
        crossed: crossing.crossed,
        live: crossing.live,
        playing: sim.playing,
      }
    : null;

  const journey = (
    <nav className="journey" aria-label="Matchday workflow">
      <div className="journey-tabs" role="tablist" aria-label="Matchday workflow steps">
        {JOURNEY.map((step, i) => (
          <button
            key={step.id}
            type="button"
            role="tab"
            className={`step ${JOURNEY.findIndex((x) => x.id === mode) > i ? 'is-done' : ''}`}
            aria-selected={mode === step.id}
            onClick={() => changeMode(step.id)}
          >
            <span className="step-num num">{step.num}</span>
            <span className="step-text">
              <b>{step.label}</b>
              <small>{step.hint}</small>
            </span>
          </button>
        ))}
      </div>
      <button type="button" className="step step-link" onClick={openDossier} title="Open the printable A4 dossier">
        <span className="step-num num">05</span>
        <span className="step-text">
          <b>
            Dossier <ArrowUpRight size={12} aria-hidden="true" />
          </b>
          <small>A4 print</small>
        </span>
      </button>
    </nav>
  );

  return (
    <div className={mode === 'self-scout' && !watchingEvidence ? 'app app-self-scout' : 'app'}>
      <header className="topbar">
        <div className="brand">
          <BrandMark />
          <span className="brand-word">CounterCall</span>
          {isDemo && <span className="demo-pill">Synthetic demo</span>}
        </div>

        <button
          type="button"
          className="team-trigger"
          onClick={() => setPalette('scout')}
          aria-keyshortcuts="Meta+K Control+K"
          aria-label="Change scouted team"
        >
          <span className="team-trigger-k">{mode === 'self-scout' ? 'Opponent' : 'Scouting'}</span>
          <b>{scoutTeam ? shortTeam(scoutTeam.name) : 'Pick a team'}</b>
          <kbd>⌘K</kbd>
        </button>

        <MapPoolStrip pool={pool} selectedMap={selectedMap} side={side} onSelect={setSelectedMap} />

        <button type="button" className="btn btn-quiet" onClick={() => setPoolOpen(true)} aria-keyshortcuts="Shift+P">
          <LayoutGrid size={14} /> Pool
        </button>

        <div className="seg" role="group" aria-label={mode === 'self-scout' ? 'Opponent side' : 'Side'}>
          <button type="button" aria-pressed={side === 'defender'} onClick={() => setSide('defender')} aria-keyshortcuts="D">
            DEF
          </button>
          <button type="button" aria-pressed={side === 'attacker'} onClick={() => setSide('attacker')} aria-keyshortcuts="A">
            ATK
          </button>
        </div>

        {mode !== 'self-scout' && <div className="vs-toggle">
          <button
            type="button"
            className="vs-main"
            aria-pressed={vsOn && !!squadId}
            onClick={() => (squadId ? setVsOn((v) => !v) : setPalette('squad'))}
            title={squadId ? 'Compare against your squad' : 'Pick your squad'}
          >
            <i className="vs-dot" /> vs {squadName ?? 'squad'}
          </button>
          <button type="button" className="vs-edit" aria-label="Change squad" onClick={() => setPalette('squad')}>
            <ChevronDown size={14} />
          </button>
        </div>}

        <button type="button" className="btn btn-quiet" onClick={() => setMethodOpen(true)}>
          <BookOpen size={14} /> Methodology
        </button>
        <button type="button" className="btn btn-primary clip-corner" onClick={openDossier} disabled={!scoutId}>
          <FileText size={14} /> Dossier
        </button>
      </header>

      {mode === 'self-scout' ? (
        <main className="self-workbench" hidden={watchingEvidence}>
          {journey}
          <SelfScoutView
            key={selfScoutScope}
            audit={ownAudit}
            delta={delta}
            map={ownReport?.map ?? report?.map ?? null}
            mapName={ownReport?.map.name ?? report?.map.name ?? selectedMap}
            ownReport={ownReport}
            ownReplays={ownReplays}
            ownTeam={teamById(ownId)}
            opponent={scoutTeam}
            ownSide={ourSide}
            loading={!!ownId && !!ownMapKey && ownReports === null}
            unavailable={!!ownReport?.sample.roundsCount && !ownReport.habitLedger}
            onChooseSquad={() => setPalette('squad')}
            onChooseOpponent={() => setPalette('scout')}
            onCopy={handleCopy}
            onCopyLink={handleCopyLink}
            copyLabel={COPY_LABELS[copyState]}
            linkLabel={LINK_LABELS[linkState]}
            canCopy={!!report && (!ownMapKey || !!ownReports)}
            onBuildPack={buildPack}
            onWatch={watchEvidence}
          />
        </main>
      ) : (
      <main className="stage">
        <section className="stage-map" aria-label="Tactical map">
          {report ? (
            <TacticalMap
              mapKey={report.map.key}
              mapName={report.map.name}
              callouts={report.map.callouts}
              operatorSpots={report.operatorSpots}
              pairedSyncs={report.pairedUtilitySyncs}
              utilitySpots={report.utilitySpots}
              opRounds={report.operatorProfile.operatorRounds}
              holders={report.operatorProfile.holders}
              operatorWF={report.validation.operatorWalkForward}
              utilityWF={report.validation.utilityWalkForward}
              layers={layers}
              onToggleLayer={(l) => setLayers((s) => ({ ...s, [l]: !s[l] }))}
              categoryFilter={categoryFilter}
              onChangeCategoryFilter={setCategoryFilter}
              focusCallout={focusCallout}
              emphasisCallouts={
                mode === 'timeout'
                  ? phaseCallout
                    ? [phaseCallout]
                    : activeBucket?.topOpCallouts.map((c) => c.callout) ?? []
                  : []
              }
              onSelectCallout={(c) => setFocusCallout((p) => (p === c ? null : c))}
              replayEvents={activeReplay?.events}
              replayTime={activeReplay ? replayTime : null}
              replayTimeline={activeReplay ? timeline : undefined}
              replayTeams={
                activeReplay
                  ? {
                      scoutedId: report.team.teamId,
                      scouted: shortTeam(report.team.name),
                      opponent: shortTeam(activeReplay.opponent),
                    }
                  : undefined
              }
              onJumpToEvent={jumpToEvent}
              executeMode={mode === 'execute'}
              waypoints={waypoints}
              hazards={stressResult?.hazards ?? []}
              onAddWaypoint={clickMap}
              onMoveWaypoint={(i, u, v) => setWaypoints((w) => w.map((p, j) => (j === i ? [u, v] : p)))}
              onDeleteWaypoint={(i) => editRoute(waypoints.filter((_, j) => j !== i))}
              sim={mapSim}
              ghostRoute={planA?.waypoints ?? null}
              counterTool={mode === 'execute' ? counterTool : null}
              counters={mode === 'execute' ? stressResult?.mitigation?.counters : undefined}
              onTogglePerchCounter={togglePerchCounter}
              onRemoveCounter={removeCounter}
            />
          ) : (
            <div className="map-empty">
              {reportStatus === 'loading' && <span>Loading map…</span>}
              {reportStatus === 'no-maps' && <span>No maps recorded for this team.</span>}
              {reportStatus === 'unavailable' && <span>No report for this map and side.</span>}
            </div>
          )}
        </section>

        <section className="stage-pane" ref={stagePane}>
          {report && op ? (
            <>
              <header className="pane-head">
                <div className="pane-top">
                  <div className="pane-id">
                    <h1 className="display-32">{shortTeam(report.team.name)}</h1>
                    <span className="pane-sub">
                      {report.map.name} · {side === 'defender' ? 'Defense' : 'Attack'}
                    </span>
                  </div>
                  <div className="pane-actions">
                    <button
                      type="button"
                      className={`btn btn-quiet copy-btn is-${copyState}`}
                      onClick={handleCopy}
                      disabled={!report || (!!ownMapKey && !ownReports)}
                      title="Copy a Discord-ready coach brief (markdown)"
                      aria-live="polite"
                    >
                      {copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />} {COPY_LABELS[copyState]}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-quiet copy-btn is-${linkState}`}
                      onClick={handleCopyLink}
                      title="Copy a link to this team, map, side and workbench view"
                      aria-live="polite"
                    >
                      {linkState === 'copied' ? <Check size={14} /> : <Link2 size={14} />} {LINK_LABELS[linkState]}
                    </button>
                  </div>
                </div>
                <dl className="pane-stats">
                  <div className="tele">
                    <dt>Sample</dt>
                    <dd>
                      <span className="tele-value num">n={report.sample.roundsCount}</span>
                      <small>
                        {report.sample.gamesCount} maps · {report.sample.seriesCount} series
                      </small>
                    </dd>
                  </div>
                  <div className="tele">
                    <dt>Op rate</dt>
                    <dd>
                      <TeleCI ci={op.opRateCI} tone="threat" label="Op buy rate" />
                    </dd>
                  </div>
                  <div className="tele">
                    <dt title="Op round win rate vs full-buy rifle rounds (dashed line)">Op round win vs rifle</dt>
                    <dd>
                      <TeleCI
                        ci={op.opRoundWinCI}
                        baseline={op.nonOpFullBuyWinCI.n ? op.nonOpFullBuyWinCI.rate : null}
                        label="Op round win rate"
                      />
                    </dd>
                  </div>
                  <div className="tele">
                    <dt>Op buy loadout</dt>
                    <dd>
                      <span className="tele-value num">
                        {op.operatorRounds > 0 ? `$${op.medianTeamLoadoutOnOp.toLocaleString()}` : '–'}
                      </span>
                      <small>median</small>
                    </dd>
                  </div>
                </dl>
              </header>

              {journey}

              {mode === 'scout' && (
                <ScoutPanel
                  report={report}
                  matchup={matchup}
                  matchupStatus={matchupStatus}
                  squadName={squadName}
                  focusCallout={focusCallout}
                  onFocus={setFocusCallout}
                  onCounterInExecute={counterInExecute}
                  benchmark={benchmark}
                  isDemo={isDemo}
                  onOpenMethodology={() => setMethodOpen(true)}
                />
              )}
              {mode === 'timeout' && cadence && (
                <TimeoutPanel
                  report={report}
                  situationKey={timeoutKey}
                  onSituation={setTimeoutKey}
                  focusCallout={focusCallout}
                  onFocus={setFocusCallout}
                  clock={timeoutClock.view}
                  cadence={cadence}
                  onToggleClock={timeoutClock.toggle}
                  onResetClock={timeoutClock.reset}
                  onBuildPack={buildPack}
                  hasComparison={!!pinnedComparison}
                  called={calledIn(calloutLog, currentKey)}
                  onToggleCalled={toggleCallout}
                  onClearCalled={() => setCalloutLog((log) => clearCalled(log, currentKey))}
                  packCalls={packCalls}
                  pinnedExecute={activeExecute}
                  hasPackExecute={!!matchingPinnedExecute(pinnedExecute, scoutId, selectedMap)}
                  onEditExecute={() => setMode('execute')}
                  onClearExecute={() => updatePinnedExecute(null)}
                />
              )}
              {mode === 'execute' && (
                <ExecutePanel
                  report={report}
                  presets={presets}
                  previews={previews}
                  onApplyPreset={applyPreset}
                  waypoints={waypoints}
                  onSetWaypoints={editRoute}
                  pace={pace}
                  onPace={setPace}
                  result={stressResult}
                  pending={false}
                  sim={sim}
                  contacts={contacts}
                  crossing={crossing}
                  focusCallout={focusCallout}
                  onFocus={setFocusCallout}
                  planA={planA}
                  comparison={comparison}
                  canAlternate={!!alternate}
                  pickNote={autoPickNote}
                  onPinPlanA={pinPlanA}
                  onCompareAlternate={compareAlternate}
                  onSwapPlans={swapPlans}
                  onClearPlanA={() => setPinnedPlan(null)}
                  whiteboard={{
                    tool: counterTool,
                    onTool: selectCounterTool,
                    suggestion,
                    onSuggest: () => { if (suggestion) putCounter(suggestion); },
                    optimalPlan,
                    budget: counterBudget,
                    onBudget: setCounterBudget,
                    onOptimize: applyOptimalCounter,
                    onRemove: removeCounter,
                    onTiming: (index, value) => setCounters((current) => current.map((c, i) =>
                      i === index ? { ...c, startSec: counterTime(Math.max(0, Math.min(95, value))) } : c)),
                    note: counterNote,
                    onSendToTimeout: executeBrief ? () => {
                      updatePinnedExecute({ ...executeBrief, scope: currentKey });
                      setMode('timeout');
                    } : undefined,
                    onCopyComms: executeBrief ? () => {
                      void writeClipboard(executeBrief.commsLine);
                      setCommsCopied(true);
                      window.setTimeout(() => setCommsCopied(false), 1800);
                    } : undefined,
                    commsCopied,
                  }}
                />
              )}
            </>
          ) : (
            <>
            {journey}
            <div className="pane-empty">
              {reportStatus === 'unavailable' && scoutTeam && (
                <>
                  <h2 className="display-18">Report unavailable</h2>
                  <p>
                    No {side === 'defender' ? 'defense' : 'attack'} report for {shortTeam(scoutTeam.name)} on {selectedMap}. Nothing has been
                    substituted.
                  </p>
                  <button type="button" className="btn" onClick={() => setSide(ourSide)}>
                    Try {side === 'defender' ? 'attack' : 'defense'}
                  </button>
                </>
              )}
              {reportStatus === 'loading' && <p className="muted">Loading report…</p>}
            </div>
            </>
          )}
          <footer className="pane-foot">
            CounterCall · Cloud9 × JetBrains Sky's The Limit 2026 · CounterCall isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and VALORANT are trademarks of Riot Games, Inc.
          </footer>
        </section>
      </main>
      )}

      {watchingEvidence && replayReport && activeReplay && evidenceReplay && (
        <main className="stage ss-replay-stage" aria-label="Self-Scout round replay">
          <section className="stage-map" aria-label="Tactical map">
            <TacticalMap
              mapKey={replayReport.map.key}
              mapName={replayReport.map.name}
              callouts={replayReport.map.callouts}
              operatorSpots={[]}
              pairedSyncs={[]}
              utilitySpots={[]}
              replayEvents={activeReplay.events}
              replayTime={replayTime}
              replayTimeline={timeline}
              replayTeams={{
                scoutedId: replayReport.team.teamId,
                scouted: shortTeam(replayReport.team.name),
                opponent: shortTeam(activeReplay.opponent),
              }}
              onJumpToEvent={jumpToEvent}
            />
          </section>
          <section className="stage-pane ss-replay-pane">
            <button ref={backToSelfScout} type="button" className="btn btn-quiet ss-back" onClick={() => selectReplay(null)}>
              <ArrowLeft size={14} aria-hidden="true" /> Back to Self-Scout
            </button>
            <div className="ss-label">Our squad · {activeReplay.side === 'defender' ? 'DEF' : 'ATK'}</div>
            <h1 className="display-32">2D Round Replay</h1>
            <p className="ss-replay-team">{shortTeam(replayReport.team.name)} · {replayReport.map.name}</p>
            <div className="ss-replay-evidence">
              <span className="ss-label num">{evidenceReplay.round.seriesTag} · R{activeReplay.roundNum} · vs {shortTeam(activeReplay.opponent)}</span>
              <h2>{evidenceReplay.habit.name}</h2>
              <p>{evidenceReplay.round.anchorKind === 'contact' ? 'Recorded Op contact' : 'Recorded cast'} · T+{Number(evidenceReplay.round.anchorSec.toFixed(2))}s</p>
              <p className="ss-evidence">{evidenceReplay.habit.evidence}</p>
            </div>
          </section>
        </main>
      )}

      {(mode !== 'self-scout' || watchingEvidence) && <RoundClock
        operatorSpots={report?.operatorSpots ?? []}
        pairedSyncs={report?.pairedUtilitySyncs ?? []}
        focusCallout={focusCallout}
        executeMode={mode === 'execute' && !!report}
        executePace={pace}
        onChangePace={setPace}
        replays={watchingEvidence && activeReplay ? [activeReplay] : replayReport?.replays ?? []}
        seriesTimeline={replayReport?.seriesTimeline ?? []}
        selectedReplayId={activeReplay ? selectedReplayId : null}
        onSelectReplay={selectReplay}
        replayTime={replayTime}
        onReplayTime={setReplayTime}
        replayMaxT={replayMaxT}
        playing={playing}
        onPlayingChange={setPlaying}
        timeline={timeline}
        onJumpToEvent={jumpToEvent}
        scoutedTeamId={replayReport?.team.teamId}
        speed={speed}
        onSpeed={setSpeed}
        simT={simActive ? sim.t : null}
        markers={
          mode === 'execute'
            ? contacts.map((c) => {
                const kind = stressResult?.hazards[c.index]?.kind;
                return {
                  t: c.t,
                  n: c.index + 1,
                  tone: kind && isOpHazard(kind) ? 'threat' : kind === 'OP_SYNC_UTILITY' ? 'tell' : 'ink',
                  met: crossing.crossed.has(c.index),
                  live: crossing.live.has(c.index),
                };
              })
            : []
        }
      />}

      <CommandPalette
        open={palette !== null}
        title={palette === 'squad' ? 'Set your squad' : 'Scout a team'}
        teams={teams}
        currentId={palette === 'squad' ? squadId ?? '' : scoutId}
        onClose={() => setPalette(null)}
        onSelect={(id) => {
          if (palette === 'squad') {
            setSquadId(id);
            setVsOn(true);
            try {
              window.localStorage.setItem(SQUAD_STORAGE_KEY, id);
            } catch {
              /* storage unavailable */
            }
          } else {
            setScoutId(id);
          }
          setPalette(null);
        }}
      />
      <MapPoolMatrix
        open={poolOpen}
        pool={pool}
        teamName={scoutTeam ? shortTeam(scoutTeam.name) : ''}
        vsName={vsId ? squadName : null}
        selectedMap={selectedMap}
        onSelect={setSelectedMap}
        onClose={() => setPoolOpen(false)}
      />
      <MethodologyDrawer
        open={methodOpen}
        onClose={() => setMethodOpen(false)}
        overview={overview}
        benchmark={benchmark}
        isDemo={isDemo}
        teamName={scoutTeam ? shortTeam(scoutTeam.name) : ''}
        teamMaps={teamMapsState?.teamId === scoutId ? teamMapsState.maps : []}
      />
    </div>
  );
}

export default App;
