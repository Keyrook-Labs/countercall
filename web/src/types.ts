export interface WilsonCI {
  k: number;
  n: number;
  rate: number;
  low: number;
  high: number;
}

export interface OverviewData {
  mode: string;
  builtAt: string | null;
  seriesProcessed: number;
  teamRounds: number;
  sniperRounds: number;
  abilityCasts: number;
  replaysStored: number;
  teamsIndexed: number;
  maps: { map: string; games: number }[];
}

export interface TeamItem {
  teamId: string;
  name: string;
  circuit: string;
  seriesCount: number;
  gamesPlayed: number;
  teamRounds: number;
  opRounds: number;
  outlawRounds: number;
  opRate: number;
  roundWinRate: number;
  isCloud9: boolean;
}

export interface TeamMapItem {
  map: string;
  games: number;
  seriesCount: number;
  rounds: number;
  roundWinRate: number;
  opRounds: number;
  defOpRounds: number;
  atkOpRounds: number;
}

/** Sniper rounds by how their anchor time was observed (engine/ingest.py:anchor_source). */
export interface AnchorMix {
  /** Recorded kill, damage or death. */
  contact: number;
  /** The sniper's own ability cast, with no recorded kill or damage. */
  cast: number;
  /** Nothing recorded. */
  fallback: number;
}

export interface CounterCard {
  priority: number;
  tag: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  headline: string;
  action: string;
  evidence: string;
  confidence: string;
  repeatability: string;
  focusCallout: string | null;
  focusUv: [number, number] | null;
  /** Timing source of the sniper rounds behind an Operator or Op-sync card. */
  anchorMix?: AnchorMix;
}

export interface SniperHolder {
  player: string;
  agent: string;
  weapon: string;
  rounds: number;
  roundWinCI: WilsonCI;
  killsPerRound: number;
  firstKillRate: number;
  firstDeathRate: number;
  survivalRate: number;
  medianFirstContactT: number | null;
  topCallouts: { callout: string; count: number }[];
}

/**
 * Recorded aim from an Operator perch (engine/analytics.py:dominant_sightline). `n` of `total`
 * recorded directions agree; `du`/`dv` is the centre direction, not a range.
 */
export interface OpSightline {
  du: number;
  dv: number;
  halfAngleDeg: number;
  n: number;
  total: number;
  kills: number;
  casts: number;
  seriesCount: number;
}

export interface OperatorSpot {
  callout: string;
  x: number;
  y: number;
  u: number;
  v: number;
  radiusCm: number;
  count: number;
  share: number;
  seriesCount: number;
  medianT: number;
  p25T: number;
  p75T: number;
  sightline?: OpSightline | null;
  anchors?: AnchorMix;
}

export interface PairedUtilitySync {
  agent: string;
  linkedOpCallout?: string | null;
  linkedOpUv?: [number, number] | null;
  ability: string;
  abilityLabel: string;
  category: string;
  callout: string;
  count: number;
  shareOfOpRounds: number;
  medianT: number;
  u: number;
  v: number;
  du: number;
  dv: number;
  anchors?: AnchorMix;
}

export interface UtilitySpot {
  agent: string;
  ability: string;
  abilityLabel: string;
  category: string;
  isPlaceable: boolean;
  callout: string;
  x: number;
  y: number;
  u: number;
  v: number;
  du: number;
  dv: number;
  radiusCm: number;
  aimCoherence: number;
  count: number;
  seriesCount: number;
  medianT: number;
  p25T: number;
  p75T: number;
  roundWinRate: number;
  /** Round win rate over the distinct rounds that had this cast; `n` is that round count. */
  roundWinCI?: WilsonCI;
  opPairedCount: number;
}

/** One predictor's picks over a walk-forward's held-out series. */
export interface PickScore {
  top1Hits: number;
  top2Hits: number;
  top2Rate: number;
  top2Wilson: WilsonCI;
}

/** Team history scored next series by next series, with map meta and the blend on the same series. */
export interface WalkForwardResult {
  evaluatedSeries: number;
  top1Hits: number;
  top2Hits: number;
  top1Rate: number;
  top2Rate: number;
  top2Wilson: WilsonCI;
  randomTop2Baseline?: number;
  liftVsRandom?: number;
  status: string;
  /** League map-side picks. Absent when nothing was held out. */
  mapMeta?: PickScore;
  /** Team history shrunk toward the league map-side; `teamWeight` is the median share given to the team. */
  blend?: PickScore & { teamWeight: number };
}

/** Held-out series where only one of two predictors hit. */
export interface PairedHits {
  blendOnly: number;
  otherOnly: number;
}

export interface Repeatability {
  teamMapCohorts: number;
  evaluatedNextSeries: number;
  top1Wilson: WilsonCI;
  top2Wilson: WilsonCI;
  avgRandomTop2Baseline: number;
  liftVsRandom: number;
  mapMetaTop2Baseline?: number;
  liftVsMapMeta?: number;
  mapMetaTop2Wilson?: WilsonCI;
  blend?: {
    top1Wilson: WilsonCI;
    top2Wilson: WilsonCI;
    liftVsRandom: number;
    liftVsTeam: number;
    liftVsMapMeta: number;
    medianTeamWeight: number;
    /** Median Bühlmann–Straub K in recorded picks; null when K was never finite. */
    medianPriorStrength: number | null;
    pairedVsTeam: PairedHits;
    pairedVsMapMeta: PairedHits;
  };
}

export interface ReplayEvent {
  t: number;
  kind: 'spawn' | 'ability' | 'kill' | 'plant';
  teamId?: string;
  side?: string;
  player?: string;
  agent?: string;
  ability?: string;
  category?: string;
  callout?: string;
  killer?: string;
  victim?: string;
  weapon?: string;
  firstKill?: boolean;
  site?: string;
  u?: number;
  v?: number;
  du?: number;
  dv?: number;
  ku?: number;
  kv?: number;
  vu?: number;
  vv?: number;
}

export interface RoundReplay {
  id: number;
  seriesId: string;
  roundNum: number;
  opponent: string;
  side: string;
  hasOperator: boolean;
  summary: string;
  events: ReplayEvent[];
}

/** One series of a map-side (engine/analytics.py:_series_timeline). */
export interface SeriesSample {
  seriesId: string;
  /** Scheduled date, YYYY-MM-DD. */
  date: string;
  rounds: number;
  opRounds: number;
  /** Rounds the perch counts are drawn from: Operator only once the map-side has 3+ Op rounds. */
  sniperRounds: number;
  /** Sniper rounds at each clustered perch, in `operatorSpots` order; zero counts are omitted. */
  perches: { callout: string; count: number }[];
}

export interface MapCallout {
  region: string;
  superRegion: string;
  label: string;
  x: number;
  y: number;
  u: number;
  v: number;
}

export interface TimeoutBucket {
  key: string;
  rounds: number;
  seriesCount: number;
  confidence: string;
  winCI: WilsonCI;
  opProbCI: WilsonCI;
  outlawProbCI: WilsonCI;
  firstKillCI: WilsonCI;
  medianFirstKillT: number | null;
  topOpCallouts: { callout: string; count: number }[];
  topOpeningTells: { tell: string; count: number }[];
  plantSites: Record<string, number>;
}

export interface ExecuteHazard {
  kind: 'OPERATOR_ZONE' | 'OP_SIGHTLINE' | 'OP_SYNC_UTILITY' | 'PLACEABLE_SETUP' | 'UTILITY_RAY';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  callout: string;
  title: string;
  detail: string;
  counterAction: string;
  u: number;
  v: number;
  distanceUv: number;
  penalty: number;
  segmentIndex: number;
}

export type StressVerdict = 'GREEN_LOW_EXPOSURE' | 'AMBER_CONTESTED' | 'RED_HIGH_EXPOSURE' | 'INSUFFICIENT_DATA';

export interface StressTestResult {
  safetyScore: number | null;
  exposureIndex: number | null;
  verdict: StressVerdict;
  verdictLabel: string;
  executePaceSec: number;
  waypointsCount: number;
  hazardsCount: number;
  totalHazardsFound: number;
  hazards: ExecuteHazard[];
  preClearChecklist: string[];
  penaltyFormula: string;
  honestyNote: string;
}

export interface TeamMapReport {
  team: {
    teamId: string;
    name: string;
    circuit: string;
    isCloud9: boolean;
  };
  map: {
    key: string;
    name: string;
    callouts: MapCallout[];
  };
  side: string;
  phaseMaxT: number;
  sample: {
    seriesCount: number;
    gamesCount: number;
    roundsCount: number;
    roundWinCI: WilsonCI;
    confidenceTier: string;
    abilityCastsAnalyzed: number;
  };
  counterCards: CounterCard[];
  operatorProfile: {
    totalRounds: number;
    operatorRounds: number;
    outlawRounds: number;
    marshalRounds: number;
    fullBuyRounds: number;
    opOnFullBuyRate: number;
    opRateCI: WilsonCI;
    opRoundWinCI: WilsonCI;
    nonOpFullBuyWinCI: WilsonCI;
    sniperFirstKillCI: WilsonCI;
    sniperFirstDeathCI: WilsonCI;
    sniperKillsPerOpRound: number;
    sniperSurvivalRate: number;
    medianTeamLoadoutOnOp: number;
    p25TeamLoadoutOnOp: number;
    medianMoneyLeftOnOp: number;
    holders: SniperHolder[];
  };
  operatorSpots: OperatorSpot[];
  /** Oldest first. */
  seriesTimeline: SeriesSample[];
  pairedUtilitySyncs: PairedUtilitySync[];
  utilitySpots: UtilitySpot[];
  utilityCategoryMix: Record<string, number>;
  plantProfile: {
    sites: Record<string, number>;
    medianPlantTime: number | null;
  };
  timeoutBuckets?: Record<string, TimeoutBucket>;
  validation: {
    operatorWalkForward: WalkForwardResult;
    utilityWalkForward: WalkForwardResult;
    spatialHonestyNote: string;
  };
  replays: RoundReplay[];
}

export interface MatchupReport {
  map: string;
  ourSide: string;
  opponentSide: string;
  ours: {
    team: { teamId: string; name: string; circuit: string };
    sample: { roundsCount: number; gamesCount: number; roundWinCI: WilsonCI };
    opRate: WilsonCI;
    topUtilitySpots: UtilitySpot[];
  };
  opponent: {
    team: { teamId: string; name: string; circuit: string };
    sample: { roundsCount: number; gamesCount: number; roundWinCI: WilsonCI };
    opRate: WilsonCI;
    topOperatorSpots: OperatorSpot[];
    pairedUtilitySyncs: PairedUtilitySync[];
  };
  counterCards: CounterCard[];
  calloutCollisions: {
    callout: string;
    opponentThreat: string;
    ourExistingTool: string;
    timingDeltaSec: number;
    verdict: string;
  }[];
}

export interface MapMetaRow {
  map: string;
  rounds: number;
  opRounds: number;
  opRateCI: WilsonCI;
}

export interface LeagueBenchmark {
  mapMeta?: MapMetaRow[];
  operatorSpotRepeatability: Repeatability;
  openingUtilityRepeatability: Repeatability;
}

export interface MapPoolSide {
  rounds: number;
  opRounds: number;
  opRateCI: WilsonCI | null;
  topOpCallout: string | null;
  reportAvailable: boolean;
}

export interface MapPoolVs {
  teamId: string;
  games: number;
  rounds: number;
  roundWinRate: number;
  signal?: 'FAVOURED' | 'UNFAVOURED' | 'NO_SIGNAL' | 'THIN_SAMPLE';
  roundWinDiffCI?: { diff: number; low: number; high: number };
}

export interface MapPoolEntry {
  map: string;
  games: number;
  seriesCount: number;
  rounds: number;
  roundWinRate: number;
  defense: MapPoolSide;
  attack: MapPoolSide;
  vs: MapPoolVs | null;
  stale?: boolean;
}

export interface MapPoolResponse {
  teamId: string;
  vsTeamId: string | null;
  source: 'live' | 'bundle' | 'derived';
  maps: MapPoolEntry[];
  honesty?: string;
}
