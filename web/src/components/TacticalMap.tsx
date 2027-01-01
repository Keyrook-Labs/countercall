import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  CounterKind,
  CounterRead,
  ExecuteHazard,
  MapCallout,
  OperatorSpot,
  PairedUtilitySync,
  ReplayEvent,
  SelfScoutHabit,
  SniperHolder,
  UtilitySpot,
  WalkForwardResult,
} from '../types';
import { wilson } from '../format';
import { wfChip } from '../brief';
import { CiWhisker } from './CiWhisker';
import { travelledPath, type RoutePoint } from '../lib/executePlayback';
import { GRID_COLUMNS, GRID_ROWS, gridRef, siteZones } from '../lib/mapTable';
import { COUNTER_LABEL, SMOKE_RADIUS_UV, counterActive, counterTime, pointInWedge, sightlineWedge, smokeBlocksLine, wedgePoint, type Pt, type Wedge } from '../lib/sightline';
import { isOpHazard } from '../api';
import { activeCallouts, type ReplayCallout } from '../lib/replayEvents';
import { anchorText, PAIR_RULE } from '../lib/anchors';
import { sameRoute, tagAnchor, type Route } from '../lib/routeCompare';
import { ReplayStrip, type ReplayTeams } from './ReplayStrip';

export type MapLayer = 'operators' | 'sync' | 'utilities';

export interface SelfScoutMarker {
  id: string;
  group: 'ours' | 'theirs';
  habit: SelfScoutHabit;
}

/** What the map draws during execute playback: the squad and the scored hazards it has met. */
export interface MapSim {
  t: number;
  progress: number;
  point: RoutePoint;
  crossed: Set<number>;
  live: Set<number>;
  playing: boolean;
}

export interface TacticalMapProps {
  mapKey: string;
  mapName: string;
  callouts: MapCallout[];
  operatorSpots: OperatorSpot[];
  pairedSyncs: PairedUtilitySync[];
  utilitySpots: UtilitySpot[];
  opRounds?: number;
  holders?: SniperHolder[];
  operatorWF?: WalkForwardResult | null;
  utilityWF?: WalkForwardResult | null;
  variant?: 'screen' | 'print';
  title?: string;
  layers?: Record<MapLayer, boolean>;
  onToggleLayer?: (layer: MapLayer) => void;
  categoryFilter?: string;
  onChangeCategoryFilter?: (val: string) => void;
  focusCallout?: string | null;
  emphasisCallouts?: string[];
  onSelectCallout?: (callout: string) => void;
  replayEvents?: ReplayEvent[];
  replayTime?: number | null;
  replayTimeline?: ReplayCallout[];
  replayTeams?: ReplayTeams;
  onJumpToEvent?: (eventT: number) => void;
  /** How many paired Op-sync setups to draw. */
  maxSyncs?: number;
  /** Letter the drawn setups A, B, C so a printed list can point at them. */
  letterSyncs?: boolean;
  executeMode?: boolean;
  waypoints?: [number, number][];
  hazards?: ExecuteHazard[];
  counterTool?: CounterKind | null;
  counters?: CounterRead[];
  onTogglePerchCounter?: (index: number) => void;
  onRemoveCounter?: (index: number) => void;
  onAddWaypoint?: (u: number, v: number) => void;
  onMoveWaypoint?: (idx: number, u: number, v: number) => void;
  onDeleteWaypoint?: (idx: number) => void;
  sim?: MapSim | null;
  /** Pinned Plan A, drawn dashed under the live route (Plan B). */
  ghostRoute?: Route | null;
  selfScout?: {
    markers: SelfScoutMarker[];
    activeId: string | null;
    selectedId: string | null;
    onPreview: (id: string | null) => void;
    onSelect: (id: string) => void;
  };
}

const MAP_ICON_UUIDS: Record<string, string> = {
  ascent: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319',
  split: 'd960549e-485c-e861-8d71-aa9d1aed12a2',
  fracture: 'b529448b-4d60-346e-e89e-00a4c527a405',
  bind: '2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba',
  breeze: '2fb9a4fd-47b8-4e7d-a969-74b4046ebd53',
  abyss: '224b0a95-48b9-f703-1bd8-67aca101a61f',
  lotus: '2fe4ed3a-450a-948b-6d6b-e89a78e680a9',
  sunset: '92584fbe-486a-b1b2-9faa-39b0f486b498',
  pearl: 'fd267378-4d1d-484f-ff52-77821ed10dc2',
  icebox: 'e2ad5c54-4114-a870-9641-8ea21279579a',
  corrode: '1c18ab1f-420d-0d8b-71d0-77ad3c439115',
  haven: '2bee0dc9-4ffe-519b-1cbd-7fbe763a6047',
};

const SIZE = 640;
/** Rays are drawn to 1.25× the recorded aim delta, the same extent the route evaluator samples. */
const RAY_SCALE = 1.25;
const REPLAY_WINDOW_S = 9;
/** The dossier prints the 640-unit map about 330px wide, so nodes and labels are drawn larger. */
const PRINT_SCALE = 1.5;
const ALL_LAYERS: Record<MapLayer, boolean> = { operators: true, sync: true, utilities: false };

type HudNode =
  | { kind: 'op'; idx: number; spot: OperatorSpot }
  | { kind: 'sync'; idx: number; sync: PairedUtilitySync }
  | { kind: 'util'; idx: number; util: UtilitySpot }
  | { kind: 'hazard'; idx: number; hazard: ExecuteHazard };

function px(n: number): number {
  return n * SIZE;
}

function clampBox(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export const UTILITY_TIERS = [
  { id: 'all', label: 'Top' },
  { id: 'placeable', label: 'Setups' },
  { id: 'smoke', label: 'Smokes' },
  { id: 'flash', label: 'Flashes' },
  { id: 'recon', label: 'Recon' },
  { id: 'molly', label: 'Stall' },
] as const;

export function countUtilityTier(spots: readonly UtilitySpot[], tier: string): number {
  if (tier === 'all') return Math.min(10, spots.length);
  if (tier === 'placeable') return spots.filter((u) => u.isPlaceable).length;
  return spots.filter((u) => u.category === tier).length;
}

function glyphShape(category: string, isPlaceable: boolean): 'square' | 'circle' | 'star' | 'ring2' | 'triangle' | 'diamond' {
  if (isPlaceable || category === 'trap') return 'square';
  if (category === 'smoke') return 'circle';
  if (category === 'flash') return 'star';
  if (category === 'recon') return 'ring2';
  if (category === 'molly') return 'triangle';
  return 'diamond';
}

const Glyph: React.FC<{ shape: ReturnType<typeof glyphShape>; cx: number; cy: number; r: number; className: string }> = ({
  shape,
  cx,
  cy,
  r,
  className,
}) => {
  switch (shape) {
    case 'square':
      return <rect className={className} x={cx - r * 0.85} y={cy - r * 0.85} width={r * 1.7} height={r * 1.7} />;
    case 'circle':
      return <circle className={className} cx={cx} cy={cy} r={r} />;
    case 'ring2':
      return (
        <g className={className}>
          <circle cx={cx} cy={cy} r={r} />
          <circle cx={cx} cy={cy} r={r * 0.5} />
        </g>
      );
    case 'triangle':
      return (
        <polygon
          className={className}
          points={`${cx},${cy - r} ${cx + r * 0.95},${cy + r * 0.7} ${cx - r * 0.95},${cy + r * 0.7}`}
        />
      );
    case 'star': {
      const i = r * 0.32;
      return (
        <polygon
          className={className}
          points={`${cx},${cy - r} ${cx + i},${cy - i} ${cx + r},${cy} ${cx + i},${cy + i} ${cx},${cy + r} ${cx - i},${cy + i} ${cx - r},${cy} ${cx - i},${cy - i}`}
        />
      );
    }
    default:
      return <polygon className={className} points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`} />;
  }
};

const AimRay: React.FC<{ id: string; u: number; v: number; du: number; dv: number; tone: 'tell' | 'util' | 'self'; width?: number }> = ({
  id,
  u,
  v,
  du,
  dv,
  tone,
  width = 1.6,
}) => {
  if (Math.abs(du) + Math.abs(dv) < 1e-5) return null;
  const x1 = px(u);
  const y1 = px(v);
  const x2 = px(u + du * RAY_SCALE);
  const y2 = px(v + dv * RAY_SCALE);
  const color = { tell: 'var(--tell)', util: 'var(--m-util)', self: 'var(--ss-marker)' }[tone];
  return (
    <>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
          <stop offset="0" style={{ stopColor: color, stopOpacity: 0.95 }} />
          <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
        <linearGradient id={`${id}-c`} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
          <stop offset="0" style={{ stopColor: 'var(--m-casing)', stopOpacity: 0.7 }} />
          <stop offset="1" style={{ stopColor: 'var(--m-casing)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <line className="ray-casing" x1={x1} y1={y1} x2={x2} y2={y2} stroke={`url(#${id}-c)`} strokeWidth={width + 2} strokeLinecap="round" />
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={`url(#${id})`} strokeWidth={width} strokeLinecap="round" />
    </>
  );
};

function holdersAt(holders: SniperHolder[] | undefined, callout: string): SniperHolder[] {
  if (!holders) return [];
  return holders
    .filter((h) => h.topCallouts.some((c) => c.callout === callout))
    .sort(
      (a, b) =>
        (b.topCallouts.find((c) => c.callout === callout)?.count ?? 0) -
        (a.topCallouts.find((c) => c.callout === callout)?.count ?? 0)
    );
}

function linkedOpPoint(ps: PairedUtilitySync, ops: OperatorSpot[]): [number, number] | null {
  if (ps.linkedOpUv && ps.linkedOpUv.length === 2) return ps.linkedOpUv;
  if (ps.linkedOpCallout) {
    const m = ops.find((o) => o.callout === ps.linkedOpCallout);
    if (m) return [m.u, m.v];
  }
  return null;
}

function hazardTone(kind: ExecuteHazard['kind']): 'threat' | 'tell' | 'ink' {
  if (isOpHazard(kind)) return 'threat';
  if (kind === 'OP_SYNC_UTILITY') return 'tell';
  return 'ink';
}

const SPATIAL_NOTE = 'Cast origin & aim ray at cast time. Landing point is not recorded.';

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const boxAt = (cx: number, cy: number, half: number): Box => ({ x0: cx - half, y0: cy - half, x1: cx + half, y1: cy + half });
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const opRadius = (count: number) => Math.min(30, 5 + Math.sqrt(count) * 3.2);
const hazardRadius = (kind: ExecuteHazard['kind']) => (isOpHazard(kind) ? 22 : 15);
const BEACON = 24;
/** Beacons stand above their site callout like pins, so route ends and Op nodes stay readable. */
const BEACON_OFFSETS: Pt[] = [[0, -32], [0, -46], [34, -24], [-34, -24], [40, 8], [-40, 8], [0, 36], [0, 50]];

const linePath = (route: Route) => route.map(([u, v], i) => `${i ? 'L' : 'M'}${px(u)} ${px(v)}`).join('');

function hullPath(hull: Pt[]): string {
  const pts = hull.length === 1 ? [hull[0], hull[0]] : hull;
  return `${pts.map(([u, v], i) => `${i ? 'L' : 'M'}${px(u)} ${px(v)}`).join('')}Z`;
}

/** Tangent edges cast the smoke's shadow from the perch across the SVG wedge. */
const SmokeShadow: React.FC<{ id: string; origin: Pt; smoke: CounterRead }> = ({ id, origin, smoke }) => {
  const x = px(smoke.u - origin[0]);
  const y = px(smoke.v - origin[1]);
  const distance = Math.hypot(x, y);
  const r = px(SMOKE_RADIUS_UV);
  if (distance <= r) return <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={SIZE} height={SIZE} />;
  const tangentX = (distance * distance - r * r) / distance;
  const tangentY = r * Math.sqrt(distance * distance - r * r) / distance;
  const far = SIZE * 3 / tangentX;
  const rotation = Math.atan2(y, x) * 180 / Math.PI;
  return (
    <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={SIZE} height={SIZE}>
      <rect width={SIZE} height={SIZE} fill="white" />
      <g transform={`translate(${px(origin[0])} ${px(origin[1])}) rotate(${rotation})`} fill="black">
        <circle cx={distance} r={r} />
        <path d={`M${tangentX} ${-tangentY}L${far * tangentX} ${-far * tangentY}V${far * tangentY}L${tangentX} ${tangentY}Z`} />
      </g>
    </mask>
  );
};

/** Recorded Operator aim as a tapered wedge. It fades out because only the direction is recorded. */
const SightWedge: React.FC<{ id: string; w: Wedge; className: string; ink?: boolean; color?: string; smoke?: CounterRead }> = ({
  id, w, className, ink = false, color = 'var(--threat)', smoke,
}) => {
  const ox = px(w.origin[0]);
  const oy = px(w.origin[1]);
  const len = px(w.length);
  const [ax, ay] = wedgePoint(w, -w.half, w.length).map(px);
  const [bx, by] = wedgePoint(w, w.half, w.length).map(px);
  const [tx, ty] = wedgePoint(w, 0, w.length).map(px);
  return (
    <g className={`sight ${className}${smoke ? ' is-smoke-clipped' : ''}`}>
      <defs>
        <radialGradient id={`${id}-f`} gradientUnits="userSpaceOnUse" cx={ox} cy={oy} r={len}>
          <stop offset="0" style={{ stopColor: color, stopOpacity: ink ? 0.9 : 0.75 }} />
          <stop offset="0.65" style={{ stopColor: color, stopOpacity: ink ? 0.62 : 0.42 }} />
          <stop offset="1" style={{ stopColor: color, stopOpacity: ink ? 0.18 : 0.04 }} />
        </radialGradient>
        <linearGradient id={`${id}-e`} gradientUnits="userSpaceOnUse" x1={ox} y1={oy} x2={tx} y2={ty}>
          <stop offset="0" style={{ stopColor: color, stopOpacity: 1 }} />
          <stop offset="1" style={{ stopColor: color, stopOpacity: 0.05 }} />
        </linearGradient>
        {smoke && <SmokeShadow id={`${id}-smoke`} origin={w.origin} smoke={smoke} />}
      </defs>
      <g mask={smoke ? `url(#${id}-smoke)` : undefined}>
        <path className="sight-fill" d={`M${ox} ${oy}L${ax} ${ay}A${len} ${len} 0 0 1 ${bx} ${by}Z`} fill={`url(#${id}-f)`} />
        <path className="sight-edge" d={`M${ax} ${ay}L${ox} ${oy}L${bx} ${by}`} stroke={`url(#${id}-e)`} />
        <line className="sight-axis" x1={ox} y1={oy} x2={tx} y2={ty} stroke={`url(#${id}-e)`} />
      </g>
    </g>
  );
};

const MapHud: React.FC<{
  node: HudNode;
  opRounds: number;
  holders?: SniperHolder[];
  operatorWF?: WalkForwardResult | null;
  utilityWF?: WalkForwardResult | null;
}> = ({ node, opRounds, holders, operatorWF, utilityWF }) => {
  const anchor =
    node.kind === 'op'
      ? node.spot
      : node.kind === 'sync'
      ? node.sync
      : node.kind === 'util'
      ? node.util
      : node.hazard;
  const flip = anchor.u > 0.6;
  const ref = useRef<HTMLDivElement | null>(null);
  // Place the card beside its node, then keep all of it inside the map well.
  useLayoutEffect(() => {
    const el = ref.current;
    const well = el?.offsetParent as HTMLElement | null;
    if (!el || !well) return;
    const x = anchor.u * well.clientWidth;
    const left = flip ? x - el.offsetWidth - 18 : x + 18;
    el.style.left = `${clampBox(left, 6, well.clientWidth - el.offsetWidth - 6)}px`;
    el.style.top = `${clampBox(anchor.v * well.clientHeight - 18, 6, well.clientHeight - el.offsetHeight - 6)}px`;
  });

  let body: React.ReactNode = null;
  if (node.kind === 'op') {
    const s = node.spot;
    const at = holdersAt(holders, s.callout).slice(0, 3);
    const wf = wfChip(operatorWF);
    body = (
      <>
        <div className="hud-kicker">Operator anchor #{node.idx + 1}</div>
        <div className="hud-title">{s.callout}</div>
        <div className="hud-row">
          <span>Share of Op rounds</span>
          <CiWhisker ci={wilson(s.count, Math.max(opRounds, s.count))} tone="threat" width={28} label="Share of Op rounds" />
        </div>
        <div className="hud-row">
          <span>Timing window</span>
          <span className="num">
            {Math.round(s.p25T)}–{Math.round(s.p75T)}s <small>med {s.medianT}s</small>
          </span>
        </div>
        {s.anchors && (
          <div className="hud-row">
            <span>Timed on</span>
            <span className="num">{anchorText(s.anchors)}</span>
          </div>
        )}
        <div className="hud-row">
          <span>Sample</span>
          <span className="num">
            n={s.count} · {s.seriesCount} series
          </span>
        </div>
        {at.length > 0 && (
          <div className="hud-holders">
            {at.map((h) => (
              <span key={`${h.player}-${h.weapon}`}>
                <b>{h.player}</b> {h.agent} · {h.weapon}{' '}
                <span className="num">{h.topCallouts.find((c) => c.callout === s.callout)?.count ?? 0}</span>
              </span>
            ))}
          </div>
        )}
        {s.sightline ? (
          <>
            <div className="hud-row">
              <span>Aims in wedge</span>
              <CiWhisker
                ci={wilson(s.sightline.n, s.sightline.total)}
                tone="threat"
                width={28}
                label="Recorded holder aims inside the wedge"
              />
            </div>
            <p className="hud-note">
              {s.sightline.n} of {s.sightline.total} recorded holder aims ({s.sightline.kills} Op kill lines, {s.sightline.casts} cast
              views, {s.sightline.seriesCount} series). Direction only, not range.
            </p>
          </>
        ) : (
          <p className="hud-note">No two recorded holder aims agree here, so no sightline is drawn.</p>
        )}
        <span className={`chip ${wf.validated ? 'chip-valid' : ''}`}>{wf.label}</span>
      </>
    );
  } else if (node.kind === 'sync') {
    const p = node.sync;
    const wf = wfChip(utilityWF);
    body = (
      <>
        <div className="hud-kicker">Op-sync utility</div>
        <div className="hud-title">
          {p.agent} {p.abilityLabel}
        </div>
        <div className="hud-row">
          <span>From</span>
          <span>{p.callout}</span>
        </div>
        <div className="hud-row">
          <span>Paired Op rounds</span>
          <CiWhisker ci={wilson(p.count, Math.max(opRounds, p.count))} tone="tell" width={28} label="Paired with Op" />
        </div>
        <div className="hud-row">
          <span>Median cast</span>
          <span className="num">{p.medianT}s</span>
        </div>
        {p.anchors && (
          <>
            <div className="hud-row">
              <span>Timed on</span>
              <span className="num">{anchorText(p.anchors)}</span>
            </div>
            <p className="hud-note">{PAIR_RULE}</p>
          </>
        )}
        {p.linkedOpCallout && (
          <div className="hud-row">
            <span>Linked anchor</span>
            <span>{p.linkedOpCallout}</span>
          </div>
        )}
        <span className={`chip ${wf.validated ? 'chip-valid' : ''}`}>{wf.label}</span>
        <p className="hud-note">{SPATIAL_NOTE}</p>
      </>
    );
  } else if (node.kind === 'util') {
    const u = node.util;
    const wf = wfChip(utilityWF);
    body = (
      <>
        <div className="hud-kicker">{u.isPlaceable ? 'Placeable setup' : `Opening ${u.category}`}</div>
        <div className="hud-title">
          {u.agent} {u.abilityLabel}
        </div>
        <div className="hud-row">
          <span>From</span>
          <span>{u.callout}</span>
        </div>
        <div className="hud-row">
          <span>Casts</span>
          <span className="num">
            n={u.count} · {u.seriesCount} series
          </span>
        </div>
        <div className="hud-row">
          <span>Timing</span>
          <span className="num">
            {Math.round(u.p25T)}–{Math.round(u.p75T)}s <small>med {u.medianT}s</small>
          </span>
        </div>
        <div className="hud-row">
          <span>Aim coherence</span>
          <span className="num">{Math.round(u.aimCoherence * 100)}%</span>
        </div>
        <span className={`chip ${wf.validated ? 'chip-valid' : ''}`}>{wf.label}</span>
        <p className="hud-note">{SPATIAL_NOTE}</p>
      </>
    );
  } else {
    const h = node.hazard;
    body = (
      <>
        <div className="hud-kicker">
          Hazard {node.idx + 1} · segment {h.segmentIndex + 1}
        </div>
        <div className="hud-title">{h.callout}</div>
        <p className="hud-text">{h.title}</p>
        <div className="hud-row">
          <span>Penalty</span>
          <span className="num">−{h.penalty}</span>
        </div>
        <p className="hud-text">{h.counterAction}</p>
      </>
    );
  }

  return (
    <div ref={ref} className="map-hud clip-corner" role="tooltip">
      {body}
    </div>
  );
};

export const TacticalMap: React.FC<TacticalMapProps> = ({
  mapKey,
  mapName,
  callouts,
  operatorSpots,
  pairedSyncs,
  utilitySpots,
  opRounds = 0,
  holders,
  operatorWF,
  utilityWF,
  variant = 'screen',
  title,
  layers = ALL_LAYERS,
  onToggleLayer,
  categoryFilter = 'all',
  onChangeCategoryFilter,
  focusCallout = null,
  emphasisCallouts = [],
  onSelectCallout,
  replayEvents,
  replayTime = null,
  replayTimeline,
  replayTeams,
  onJumpToEvent,
  maxSyncs = 6,
  letterSyncs = false,
  executeMode = false,
  waypoints = [],
  hazards = [],
  counterTool = null,
  counters = [],
  onTogglePerchCounter,
  onRemoveCounter,
  onAddWaypoint,
  onMoveWaypoint,
  onDeleteWaypoint,
  sim = null,
  ghostRoute = null,
  selfScout,
}) => {
  const isPrint = variant === 'print';
  const k = isPrint ? PRINT_SCALE : 1;
  const nodeRadius = (count: number) => (isPrint ? Math.max(15, opRadius(count) * 1.35) : opRadius(count));
  const shownSyncs = pairedSyncs.slice(0, maxSyncs);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  // Screen-only elevation for pins and badges; the print dossier stays flat ink on paper.
  const lift = isPrint ? undefined : `url(#${uid}-lift)`;
  const [imgFailed, setImgFailed] = useState(false);
  const [hud, setHud] = useState<HudNode | null>(null);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const dragMovedRef = useRef(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const inReplay = replayTime !== null && replayTime !== undefined && !!replayEvents;
  const plotting = executeMode && !inReplay && !isPrint;
  const activeCounters = plotting ? counters : [];
  const counterClock = sim ? counterTime(sim.t) : null;

  const mapImgUrl = useMemo(() => {
    const id = MAP_ICON_UUIDS[mapKey.toLowerCase()];
    return id ? `https://media.valorant-api.com/maps/${id}/displayicon.png` : null;
  }, [mapKey]);
  useEffect(() => setImgFailed(false), [mapImgUrl]);

  const filteredUtils = useMemo(() => {
    const base = utilitySpots.filter(
      (u) => categoryFilter === 'all' || u.category === categoryFilter || (categoryFilter === 'placeable' && u.isPlaceable)
    );
    return categoryFilter === 'all' ? base.slice(0, isPrint ? 6 : 10) : base;
  }, [utilitySpots, categoryFilter, isPrint]);

  const visibleReplay = useMemo(() => {
    if (!inReplay || !replayEvents) return [];
    return replayEvents
      .map((ev, id) => ({ ev, id }))
      .filter(({ ev }) => ev.t <= (replayTime ?? 0) && ev.t >= (replayTime ?? 0) - REPLAY_WINDOW_S);
  }, [inReplay, replayEvents, replayTime]);
  const replayTones = useMemo(() => new Map((replayTimeline ?? []).map((c) => [c.id, c.tone])), [replayTimeline]);
  const headEvent = inReplay && replayTimeline ? activeCallouts(replayTimeline, replayTime ?? 0)[0] : undefined;

  const killfeed = useMemo(() => {
    if (!inReplay || !replayEvents) return [];
    return replayEvents
      .filter((e) => (e.kind === 'kill' || e.kind === 'plant') && e.t <= (replayTime ?? 0))
      .slice(-6)
      .reverse();
  }, [inReplay, replayEvents, replayTime]);

  const segmentExposure = useMemo(() => {
    const out: { tone: 'threat' | 'tell' | 'ink' | 'c9'; penalty: number }[] = [];
    for (let i = 0; i < Math.max(0, waypoints.length - 1); i++) {
      const hs = hazards.filter((h) => h.segmentIndex === i && h.penalty > 0);
      const pen = hs.reduce((s, h) => s + h.penalty, 0);
      const worst = [...hs].sort((a, b) => b.penalty - a.penalty)[0];
      out.push({ tone: worst ? hazardTone(worst.kind) : 'c9', penalty: pen });
    }
    return out;
  }, [waypoints, hazards]);

  const nearestCallout = useMemo(() => {
    if (!cursor || callouts.length === 0) return null;
    let best = callouts[0];
    let bd = Infinity;
    for (const c of callouts) {
      const d = Math.hypot(c.u - cursor[0], c.v - cursor[1]);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best.label;
  }, [cursor, callouts]);

  const zones = useMemo(() => siteZones(callouts), [callouts]);
  const floorMask = !isPrint && mapImgUrl && !imgFailed ? `url(#${uid}-floor)` : undefined;
  const route = sim && executeMode && waypoints.length > 1 ? travelledPath(waypoints, sim.progress) : null;
  const planA = executeMode && !inReplay && !isPrint && ghostRoute && ghostRoute.length > 1 ? ghostRoute : null;
  const metHazards = (idx: number) => (sim ? (sim.live.has(idx) ? 'is-live' : sim.crossed.has(idx) ? 'is-crossed' : 'is-pending') : '');
  const liveHazards = sim ? hazards.filter((h, i) => h.penalty > 0 && sim.live.has(i)) : [];
  const isLiveSync = (u: number, v: number) => liveHazards.some((h) => h.kind === 'OP_SYNC_UTILITY' && h.u === u && h.v === v);
  /** A perch lights up when the squad meets either of its hazards: passing close, or crossing its aim. */
  const isLivePerch = (u: number, v: number) => liveHazards.some((h) => isOpHazard(h.kind) && h.u === u && h.v === v);
  const hasSightline = operatorSpots.some((o) => o.sightline);

  const toUv = (clientX: number, clientY: number): [number, number] | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM?.();
    let x: number;
    let y: number;
    if (ctm) {
      const inv = ctm.inverse();
      x = inv.a * clientX + inv.c * clientY + inv.e;
      y = inv.b * clientX + inv.d * clientY + inv.f;
    } else {
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      x = ((clientX - rect.left) / rect.width) * SIZE;
      y = ((clientY - rect.top) / rect.height) * SIZE;
    }
    const u = clampBox(x / SIZE, 0, 1);
    const v = clampBox(y / SIZE, 0, 1);
    return [Number(u.toFixed(4)), Number(v.toFixed(4))];
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPrint) return;
    const uv = toUv(e.clientX, e.clientY);
    setCursor(uv);
    if (dragIdx !== null && uv && onMoveWaypoint) {
      dragMovedRef.current = true;
      onMoveWaypoint(dragIdx, uv[0], uv[1]);
    }
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    svgRef.current?.releasePointerCapture?.(e.pointerId);
    setDragIdx(null);
  };

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!plotting || !onAddWaypoint) return;
    if (dragMovedRef.current) {
      dragMovedRef.current = false;
      return;
    }
    if (e.altKey) return;
    const uv = toUv(e.clientX, e.clientY);
    if (uv) onAddWaypoint(uv[0], uv[1]);
  };

  const nodeProps = (node: HudNode, callout: string, label: string) =>
    isPrint
      ? {}
      : {
          tabIndex: 0,
          role: 'button' as const,
          'aria-label': label,
          onMouseEnter: () => setHud(node),
          onMouseLeave: () => setHud(null),
          onFocus: () => setHud(node),
          onBlur: () => setHud(null),
          onClick: (e: React.MouseEvent) => {
            const target = counterPerch(node);
            if (target >= 0) {
              e.stopPropagation();
              onTogglePerchCounter?.(target);
            } else if (!plotting) onSelectCallout?.(callout);
          },
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              const target = counterPerch(node);
              if (target >= 0) {
                e.stopPropagation();
                onTogglePerchCounter?.(target);
              } else onSelectCallout?.(callout);
            }
          },
        };

  function counterPerch(node: HudNode): number {
    if (!plotting || !counterTool) return -1;
    if (node.kind === 'op') return node.idx;
    if (node.kind !== 'hazard' || !isOpHazard(node.hazard.kind)) return -1;
    const h = node.hazard;
    return operatorSpots.findIndex((op) => op.u === h.u && op.v === h.v && op.callout === h.callout);
  }

  const taken: Box[] = [];
  const scoutMarkers = (selfScout?.markers ?? []).flatMap((marker, index) => {
    const { habit } = marker;
    if (habit.u === null || habit.v === null) return [];
    const u = habit.u, v = habit.v;
    const x = px(u), y = px(v);
    const op = habit.kind === 'OP_PERCH';
    const candidates = [0, 26, 48, 70].flatMap((r) => (r ? BEACON_OFFSETS : [[0, 0]]).map(([dx, dy]) => ({
      x: clampBox(x + dx / 46 * r, 14, SIZE - 14),
      y: clampBox(y + dy / 46 * r, 14, SIZE - 14),
    })));
    const badge = candidates.find((at) => !taken.some((b) => overlaps(b, boxAt(at.x, at.y, 14)))) ?? candidates[0];
    taken.push(boxAt(badge.x, badge.y, 14));
    const wedge = op ? sightlineWedge({ u, v, sightline: habit.sightline }) : null;
    return [{ ...marker, index, u, v, x, y, op, wedge, badge }];
  });
  if (!inReplay) {
    if (layers.operators) operatorSpots.forEach((o) => taken.push(boxAt(px(o.u), px(o.v), nodeRadius(o.count))));
    if (layers.sync) shownSyncs.forEach((p) => taken.push(boxAt(px(p.u), px(p.v), 8 * k)));
    if (executeMode) hazards.forEach((h) => taken.push(boxAt(px(h.u), px(h.v), hazardRadius(h.kind))));
  }
  const beacons = zones.map((z) => {
    const sx = px(z.beacon[0]);
    const sy = px(z.beacon[1]);
    const half = (BEACON * k) / 2;
    const spots = BEACON_OFFSETS.map(([dx, dy]) => ({
      x: clampBox(sx + dx * k, BEACON * k, SIZE - BEACON * k),
      y: clampBox(sy + dy * k, BEACON * k, SIZE - BEACON * k),
    }));
    const at = spots.find((c) => !taken.some((b) => overlaps(b, boxAt(c.x, c.y, half + 1)))) ?? spots[0];
    taken.push(boxAt(at.x, at.y, half + 1));
    return { site: z.site, sx, sy, ...at };
  });

  /** Lettered setups: casts from the same spot share one row of letters, placed clear of nodes. */
  const syncLetterRows: { x: number; y: number; letters: string[] }[] = [];
  if (letterSyncs && layers.sync) {
    const groups: number[][] = [];
    shownSyncs.forEach((p, i) => {
      const group = groups.find((g) => Math.hypot(shownSyncs[g[0]].u - p.u, shownSyncs[g[0]].v - p.v) < 0.035);
      if (group) group.push(i);
      else groups.push([i]);
    });
    const tile = 13 * k;
    for (const group of groups) {
      const sx = px(shownSyncs[group[0]].u);
      const sy = px(shownSyncs[group[0]].v);
      const w = group.length * (tile + 1) - 1;
      const gap = 8 * k;
      const spots = [
        [sx + gap, sy - gap - tile],
        [sx + gap, sy + gap],
        [sx - gap - w, sy - gap - tile],
        [sx - gap - w, sy + gap],
        [sx - w / 2, sy - gap - tile - 6],
        [sx - w / 2, sy + gap + 6],
      ].map(([x, y]) => ({ x: clampBox(x, 1, SIZE - w - 1), y: clampBox(y, 1, SIZE - tile - 1) }));
      const box = (p: { x: number; y: number }): Box => ({ x0: p.x, y0: p.y, x1: p.x + w, y1: p.y + tile });
      const at = spots.find((p) => !taken.some((b) => overlaps(b, box(p)))) ?? spots[0];
      taken.push(box(at));
      syncLetterRows.push({ ...at, letters: group.map((i) => String.fromCharCode(65 + i)) });
    }
  }

  // Crowded executes can block every preferred slot. Nudge only the label, never its marker.
  type LabelPoint = { x: number; y: number };
  const reserveLabel = (spots: LabelPoint[], bounds: (p: LabelPoint) => Box) => {
    const clear = (p: LabelPoint) => {
      const b = bounds(p);
      return b.x0 >= 0 && b.x1 <= SIZE && b.y0 >= 0 && b.y1 <= SIZE && !taken.some((other) => overlaps(other, b));
    };
    let at = spots.find(clear);
    if (!at && !isPrint && !selfScout) {
      for (const d of [4, 12, 24, 36]) {
        at = spots.flatMap(({ x, y }) => [
          { x, y: y - d }, { x, y: y + d }, { x: x - d, y }, { x: x + d, y },
        ]).find(clear);
        if (at) break;
      }
    }
    at ??= spots[0];
    taken.push(bounds(at));
    return at;
  };

  const placeLabel = (cx: number, cy: number, r: number, w: number, preferLeft: boolean) => {
    const right: Pt = [cx + r + 6, cy + 4 * k];
    const left: Pt = [cx - r - 6 - w, cy + 4 * k];
    const candidates: Pt[] = [
      ...(preferLeft ? [left, right] : [right, left]),
      [cx - w / 2, cy - r - 8],
      [cx - w / 2, cy + r + 16 * k],
      // Diagonals, for nodes hemmed in by beacons, setup letters or aim counts.
      [cx - r - w, cy - r - 2],
      [cx - r - w, cy + r + 12 * k],
      [cx + r, cy - r - 2],
      [cx + r, cy + r + 12 * k],
    ];
    const spots = candidates.map(([x0, y0]) => ({ x: clampBox(x0, 4, SIZE - w - 4), y: clampBox(y0, 14 * k, SIZE - 6) }));
    const pad = isPrint || selfScout ? 0 : 2;
    return reserveLabel(spots, ({ x, y }) => ({
      x0: x - pad, y0: y - 12 * k - pad, x1: x + w + pad, y1: y + 4 * k + pad,
    }));
  };
  const scoutTags = new Map(scoutMarkers.map(({ id, habit, badge, wedge, op }) => {
    const aims = wedge && habit.sightline ? ` · ${habit.sightline.n}/${habit.sightline.total} aims` : '';
    const title = op ? `${habit.callout} Op` : habit.abilityLabel;
    const text = `${title} · n=${habit.rounds}${aims}`;
    return [id, { text, ...placeLabel(badge.x, badge.y, 12, text.length * 7, badge.x > SIZE * .62) }];
  }));

  /** Labels placed after this keep off the route, `half` map units either side. */
  const keepOff = (path: Route, half: number) =>
    path.slice(1).forEach(([u, v], i) => {
      const [au, av] = path[i];
      const steps = Math.max(1, Math.ceil(px(Math.hypot(u - au, v - av)) / 12));
      for (let s = 0; s <= steps; s++) taken.push(boxAt(px(au + ((u - au) * s) / steps), px(av + ((v - av) * s) / steps), half));
    });

  /** Hazard number badges: one row per spot, placed clear of beacons and nodes. */
  const badges = new Map<number, { x: number; y: number }>();
  if (executeMode && !isPrint && !inReplay) {
    const groups: number[][] = [];
    hazards.forEach((h, i) => {
      const group = groups.find((g) => Math.hypot(hazards[g[0]].u - h.u, hazards[g[0]].v - h.v) < 0.035);
      if (group) group.push(i);
      else groups.push([i]);
    });
    for (const group of groups) {
      const hx = px(hazards[group[0]].u);
      const hy = px(hazards[group[0]].v);
      const w = group.length * 15 - 1;
      const rows: Pt[] = [[hx + 9, hy - 28], [hx + 9, hy + 14], [hx - 9 - w, hy - 28], [hx - 9 - w, hy + 14], [hx + 24, hy - 7], [hx - 24 - w, hy - 7]];
      const spots = rows.map(([x, y]) => ({ x: clampBox(x, 1, SIZE - w - 1), y: clampBox(y, 1, SIZE - 15) }));
      const box = (p: { x: number; y: number }): Box => ({ x0: p.x, y0: p.y, x1: p.x + w, y1: p.y + 14 });
      const at = spots.find((p) => !taken.some((b) => overlaps(b, box(p)))) ?? spots[0];
      taken.push(box(at));
      group.forEach((i, slot) => badges.set(i, { x: at.x + slot * 15, y: at.y }));
    }
    // Room for the squad marker to pass.
    keepOff(waypoints, 13);
  }

  /** Route tags, each beside the point where its plan is farthest from the other. */
  const planTags: { tone: 'a' | 'b'; text: string; x: number; y: number; w: number }[] = [];
  if (planA) {
    const live = waypoints.length > 1 ? waypoints : null;
    const identical = !!live && sameRoute(planA, live);
    keepOff(planA, 7);
    const place = (of: Route, other: Route, tone: 'a' | 'b', text: string) => {
      const [u, v] = tagAnchor(of, other);
      const w = text.length * 6.4 + 12;
      const cx = px(u);
      const cy = px(v);
      const spots = [
        [cx + 16, cy - 8],
        [cx - 16 - w, cy - 8],
        [cx - w / 2, cy - 32],
        [cx - w / 2, cy + 16],
        [cx + 14, cy - 30],
        [cx - 14 - w, cy + 14],
      ].map(([x, y]) => ({ x: clampBox(x, 2, SIZE - w - 2), y: clampBox(y, 2, SIZE - 18) }));
      const box = (at: { x: number; y: number }): Box => ({ x0: at.x, y0: at.y, x1: at.x + w, y1: at.y + 16 });
      const at = spots.find((c) => !taken.some((b) => overlaps(b, box(c)))) ?? spots[0];
      taken.push(box(at));
      planTags.push({ tone, text, w, ...at });
    };
    place(planA, live ?? [], 'a', identical ? 'PLAN A = B' : 'PLAN A');
    if (live && !identical) place(live, planA, 'b', 'PLAN B');
  }

  /** Sample-size label beside each wedge, at the first spot clear of nodes, beacons and other labels. */
  const sightlines =
    inReplay || !layers.operators
      ? []
      : operatorSpots.flatMap((op, idx) => {
          const w = sightlineWedge(op);
          if (!w || !op.sightline) return [];
          const label = `${op.sightline.n}/${op.sightline.total} aims`;
          // JetBrains Mono advances 0.6em. Reserve the backing and a small clear margin.
          const half = isPrint ? label.length * 2.9 * k + 2 : label.length * 3 + 7;
          const halfHeight = isPrint ? 7 * k : 10;
          const spots = [0.72, 0.95, 0.5, 1.2].flatMap((along) =>
            [0, 1, -1].map((side) => {
              const [u, v] = wedgePoint(w, 0, w.length * along);
              const off = side * (half * Math.abs(Math.sin(w.heading)) + 14 * k * Math.abs(Math.cos(w.heading)) + 4);
              return {
                x: clampBox(px(u) - off * Math.sign(Math.sin(w.heading) || 1), half, SIZE - half),
                y: clampBox(px(v) + off * Math.sign(Math.cos(w.heading) || 1), 10 * k, SIZE - 10 * k),
              };
            })
          );
          const at = reserveLabel(spots, ({ x, y }) => ({
            x0: x - half, y0: y - halfHeight, x1: x + half, y1: y + halfHeight,
          }));
          return [{ op, idx, w, label, at, half }];
        });

  return (
    <div className={`tmap ${isPrint ? 'tmap--print' : ''} ${selfScout ? 'tmap--self-scout' : ''}`}>
      {!isPrint && (
        <div className="tmap-bar">
          <div className="tmap-bar-left">
            <span className="tmap-title">{mapName}</span>
            <span className="tmap-mode">
              {inReplay
                ? 'Round replay'
                : sim
                ? `Execute playback · T+${sim.t.toFixed(1)}s`
                : plotting
                ? 'Click to add · drag to move · Alt-click to delete'
                : 'Cast origin & aim ray'}
            </span>
          </div>
          {onToggleLayer && !inReplay && (
            <div className="tmap-layers" role="group" aria-label="Map layers">
              <button type="button" className="layer" aria-pressed={layers.operators} onClick={() => onToggleLayer('operators')}>
                <i className="sw sw-threat" /> Op <span className="num">{operatorSpots.length}</span>
              </button>
              <button type="button" className="layer" aria-pressed={layers.sync} onClick={() => onToggleLayer('sync')}>
                <i className="sw sw-tell" /> Op-sync <span className="num">{pairedSyncs.length}</span>
              </button>
              <button type="button" className="layer" aria-pressed={layers.utilities} onClick={() => onToggleLayer('utilities')}>
                <i className="sw sw-util" /> Utility <span className="num">{utilitySpots.length}</span>
              </button>
            </div>
          )}
        </div>
      )}
      {!isPrint && !inReplay && layers.utilities && onChangeCategoryFilter && (
        <div className="tmap-tierbar" role="group" aria-label="Utility category">
          {UTILITY_TIERS.map((t) => {
            const n = countUtilityTier(utilitySpots, t.id);
            const active = categoryFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`tier-pill ${active ? 'is-active' : ''}`}
                aria-pressed={active}
                disabled={t.id !== 'all' && n === 0}
                onClick={() => onChangeCategoryFilter(t.id)}
              >
                {t.label} <span className="num">{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {isPrint && title && <div className="tmap-print-title">{title}</div>}

      <div className="tmap-stage">
      <div className="tmap-canvas">
        {!isPrint && (
          <div className="tframe" aria-hidden="true">
            {(['top', 'bottom'] as const).map((edge) => (
              <div key={edge} className={`tframe-cols tframe-${edge}`}>
                {[...GRID_COLUMNS].map((c) => (
                  <span key={c}>{c}</span>
                ))}
              </div>
            ))}
            {(['left', 'right'] as const).map((edge) => (
              <div key={edge} className={`tframe-rows tframe-${edge}`}>
                {[...GRID_ROWS].map((r) => (
                  <span key={r}>{r}</span>
                ))}
              </div>
            ))}
            <i />
            <i />
            <i />
            <i />
          </div>
        )}
        <div className="tmap-well">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className={`tmap-svg ${plotting ? 'is-plotting' : ''} ${dragIdx !== null ? 'is-dragging' : ''} ${counterTool ? 'is-counter-placing' : ''}`}
          role={selfScout || plotting ? 'group' : 'img'}
          aria-label={`${mapName} minimap`}
          onClick={isPrint ? undefined : handleClick}
          onPointerMove={isPrint ? undefined : handlePointerMove}
          onPointerUp={isPrint ? undefined : endDrag}
          onPointerCancel={isPrint ? undefined : endDrag}
          onPointerLeave={isPrint ? undefined : () => setCursor(null)}
        >
          {!isPrint && (
            <defs>
              <filter id={`${uid}-lift`} x="-60%" y="-60%" width="220%" height="220%" colorInterpolationFilters="sRGB">
                <feDropShadow dx="0" dy="1.5" stdDeviation="1.8" floodColor="#000" floodOpacity="0.8" />
              </filter>
              <radialGradient id={`${uid}-spot`} cx="0.5" cy="0.46" r="0.62">
                <stop offset="0" stopColor="#b9c9e6" stopOpacity="0.16" />
                <stop offset="0.55" stopColor="#b9c9e6" stopOpacity="0.06" />
                <stop offset="1" stopColor="#b9c9e6" stopOpacity="0" />
              </radialGradient>
              <radialGradient id={`${uid}-vignette`} cx="0.5" cy="0.48" r="0.72">
                <stop offset="0.6" stopColor="#000" stopOpacity="0" />
                <stop offset="1" stopColor="#000" stopOpacity="0.45" />
              </radialGradient>
              {mapImgUrl && !imgFailed && (
                <mask id={`${uid}-floor`} maskUnits="userSpaceOnUse" x="0" y="0" width={SIZE} height={SIZE} style={{ maskType: 'alpha' }}>
                  <image href={mapImgUrl} x="0" y="0" width={SIZE} height={SIZE} preserveAspectRatio="xMidYMid meet" />
                </mask>
              )}
            </defs>
          )}
          <rect className="tmap-bg" x="0" y="0" width={SIZE} height={SIZE} />
          {!isPrint && <rect x="0" y="0" width={SIZE} height={SIZE} fill={`url(#${uid}-spot)`} />}
          {mapImgUrl && !imgFailed && (
            <image
              className="tmap-img"
              href={mapImgUrl}
              x="0"
              y="0"
              width={SIZE}
              height={SIZE}
              preserveAspectRatio="xMidYMid meet"
              onError={() => setImgFailed(true)}
            />
          )}

          {!isPrint && (
            <g className="ttable" aria-hidden="true">
              <g mask={floorMask}>
                {zones.map((z) => (
                  <path key={z.site} className={`zone zone-${z.site.toLowerCase()}`} d={hullPath(z.hull)} />
                ))}
              </g>
              <rect x="0" y="0" width={SIZE} height={SIZE} fill={`url(#${uid}-vignette)`} />
              <path className="tgrid" d={[1, 2, 3, 4, 5, 6, 7].map((i) => `M${i * 80} 0V${SIZE}M0 ${i * 80}H${SIZE}`).join('')} />
              <path
                className="tgrid-cross"
                d={[1, 2, 3, 4, 5, 6, 7]
                  .flatMap((i) => [1, 2, 3, 4, 5, 6, 7].map((j) => `M${i * 80 - 3} ${j * 80}h6M${i * 80} ${j * 80 - 3}v6`))
                  .join('')}
              />
            </g>
          )}

          {callouts.map((c, idx) => {
            const isSite = c.region.toLowerCase() === 'site';
            const focused = focusCallout === c.label;
            // Site beacons stand in for the site callouts, and the printed map stays free of area names.
            if (isSite || isPrint || inReplay) return null;
            const lx = clampBox(px(c.u), 12, SIZE - 12);
            const ly = clampBox(px(c.v), 12, SIZE - 8);
            return (
              <text key={`c-${idx}`} className={`tmap-callout ${focused ? 'is-focus' : ''}`} x={lx} y={ly} textAnchor="middle">
                {c.region}
              </text>
            );
          })}

          {sightlines.map(({ op, idx, w }) => {
            const smoke = activeCounters.find((c) => c.kind === 'smoke' && c.perchIndex === idx && c.blocksLine &&
              (counterClock !== null ? counterActive(counterClock, c) : c.crossingSec !== null && counterActive(c.crossingSec, c)));
            const position: Pt | null = sim ? [sim.point.u, sim.point.v] : null;
            const hot = !!position && pointInWedge(position, w) && (!smoke || !smokeBlocksLine(w.origin, position, [smoke.u, smoke.v]));
            const live = isLivePerch(op.u, op.v);
            return (
              <SightWedge
                key={`sl-${idx}`}
                id={`${uid}-sl-${idx}`}
                w={w}
                smoke={smoke}
                ink={isPrint}
                className={`${hot ? 'is-hot' : ''} ${live ? 'is-live' : ''} ${focusCallout && focusCallout !== op.callout ? 'is-dim' : ''}`}
              />
            );
          })}

          {beacons.map((b) => (
            <g key={b.site} className={`beacon ${focusCallout === `${b.site} Site` ? 'is-focus' : ''}`} aria-hidden="true">
              {(b.x !== b.sx || b.y !== b.sy) && (
                <>
                  <line className="beacon-leader" x1={b.sx} y1={b.sy} x2={b.x} y2={b.y} />
                  <circle className="beacon-foot" cx={b.sx} cy={b.sy} r="2.5" />
                </>
              )}
              <g transform={isPrint ? `translate(${b.x} ${b.y}) scale(${k}) translate(${-b.x} ${-b.y})` : undefined}>
                <path className="beacon-plate" filter={lift} d={`M${b.x - 12} ${b.y - 12}h17l7 7v17h-24Z`} />
                <text className="beacon-letter" x={b.x} y={b.y + 6.5} textAnchor="middle">
                  {b.site}
                </text>
              </g>
            </g>
          ))}

          {selfScout && (
            <g className="ss-map-overlays">
              {scoutMarkers.map(({ id, index, group, habit, wedge, u, v, op }) => (
                <g key={id} aria-hidden="true" data-habit-vector={id} className={`ss-map-mark ss-map-${group} ${op ? 'ss-map-op' : 'ss-map-cast'} ${selfScout.activeId && selfScout.activeId !== id ? 'is-dim' : ''}`}>
                  {wedge && <SightWedge id={`${uid}-ss-wedge-${index}`} w={wedge} className="" color="var(--ss-marker)" />}
                  {!op && <AimRay id={`${uid}-ss-ray-${index}`} u={u} v={v} du={habit.du ?? 0} dv={habit.dv ?? 0} tone="self" width={2.5} />}
                </g>
              ))}
              {scoutMarkers.map(({ id, group, habit, op, x, y, badge }) => {
                const active = selfScout.activeId === id;
                const tag = scoutTags.get(id)!;
                return (
                  <g
                    key={id}
                    className={`ss-map-mark ss-map-${group} ${op ? 'ss-map-op' : 'ss-map-cast'} ${active ? 'is-focus' : ''} ${selfScout.activeId && !active ? 'is-dim' : ''}`}
                    data-habit-id={id}
                    tabIndex={0}
                    role="button"
                    aria-label={`${group === 'ours' ? 'Our squad' : 'Opponent'} · ${habit.name}`}
                    aria-pressed={selfScout.selectedId === id}
                    onMouseEnter={() => selfScout.onPreview(id)}
                    onMouseLeave={() => selfScout.onPreview(null)}
                    onFocus={() => selfScout.onPreview(id)}
                    onBlur={() => selfScout.onPreview(null)}
                    onClick={() => selfScout.onSelect(id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        selfScout.onSelect(id);
                      }
                    }}
                  >
                    {(badge.x !== x || badge.y !== y) && (
                      <><line className="ss-map-leader" x1={x} y1={y} x2={badge.x} y2={badge.y} /><circle className="ss-map-origin" cx={x} cy={y} r={3} /></>
                    )}
                    {active && <circle className="ss-map-focus-ring" cx={x} cy={y} r={19} />}
                    <Glyph shape={op ? 'circle' : glyphShape(habit.category ?? 'other', habit.kind === 'SETUP')}
                      cx={badge.x} cy={badge.y} r={op ? 8 : 7} className="ss-map-glyph" />
                    <circle className="ss-map-hit" cx={badge.x} cy={badge.y} r={13} />
                    {tag && <text className="ss-map-tag" x={tag.x} y={tag.y}>{tag.text}</text>}
                  </g>
                );
              })}
            </g>
          )}

          {!inReplay && (
            <>
              {layers.utilities &&
                filteredUtils.map((u, idx) => {
                  const r = Math.min(11, 4 + Math.sqrt(u.count) * 1.3);
                  const dim = focusCallout && focusCallout !== u.callout;
                  const node: HudNode = { kind: 'util', idx, util: u };
                  return (
                    <g
                      key={`u-${idx}`}
                      className={`tnode tnode-util ${dim ? 'is-dim' : ''} ${focusCallout === u.callout ? 'is-focus' : ''}`}
                      {...nodeProps(node, u.callout, `${u.agent} ${u.abilityLabel} from ${u.callout}, ${u.count} casts`)}
                    >
                      <AimRay id={`${uid}-ru-${idx}`} u={u.u} v={u.v} du={u.du} dv={u.dv} tone="util" />
                      <Glyph shape={glyphShape(u.category, u.isPlaceable)} cx={px(u.u)} cy={px(u.v)} r={r} className="g-util" />
                      <circle className="hit" cx={px(u.u)} cy={px(u.v)} r={Math.max(12, r + 4)} />
                    </g>
                  );
                })}

              {layers.sync &&
                shownSyncs.map((ps, idx) => {
                  const link = linkedOpPoint(ps, operatorSpots);
                  const active =
                    (hud?.kind === 'sync' && hud.idx === idx) || focusCallout === ps.callout || isLiveSync(ps.u, ps.v);
                  const node: HudNode = { kind: 'sync', idx, sync: ps };
                  return (
                    <g
                      key={`s-${idx}`}
                      className={`tnode tnode-sync ${active ? 'is-active' : ''}`}
                      {...nodeProps(node, ps.callout, `Op-sync ${ps.agent} ${ps.abilityLabel} from ${ps.callout}, ${ps.count} Op rounds`)}
                    >
                      {link && layers.operators && (
                        <line className="sync-link" x1={px(ps.u)} y1={px(ps.v)} x2={px(link[0])} y2={px(link[1])} />
                      )}
                      <AimRay id={`${uid}-rs-${idx}`} u={ps.u} v={ps.v} du={ps.du} dv={ps.dv} tone="tell" width={(active ? 2.4 : 1.8) * k} />
                      <Glyph shape={glyphShape(ps.category, false)} cx={px(ps.u)} cy={px(ps.v)} r={6.5 * k} className="g-tell" />
                      <circle className="hit" cx={px(ps.u)} cy={px(ps.v)} r={13} />
                    </g>
                  );
                })}

              {layers.operators &&
                operatorSpots.map((op, idx) => {
                  const cx = px(op.u);
                  const cy = px(op.v);
                  const r = nodeRadius(op.count);
                  const live = isLivePerch(op.u, op.v);
                  const focused = focusCallout === op.callout;
                  const emph = emphasisCallouts.includes(op.callout);
                  const hovered = hud?.kind === 'op' && hud.idx === idx;
                  const showTag = idx < (isPrint ? 3 : 2) && !hovered;
                  const tagText = op.callout;
                  // Screen tags use 12px mono, a 5px count gap and 5px padding per side.
                  const tagW = isPrint ? (tagText.length * 6.4 + 28) * k : (tagText.length + String(op.count).length) * 7.2 + 15;
                  // In Execute mode a hazard ring can surround the node, so the tag starts outside it.
                  const ringed = executeMode && hazards.some((h) => h.u === op.u && h.v === op.v);
                  const outer = ringed ? Math.max(r, hazardRadius('OPERATOR_ZONE')) : r;
                  const tag = showTag ? placeLabel(cx, cy, outer + (isPrint ? 0 : 3), tagW, op.u > 0.6) : null;
                  const node: HudNode = { kind: 'op', idx, spot: op };
                  return (
                    <g
                      key={`o-${idx}`}
                      className={`tnode tnode-op ${focused ? 'is-focus' : ''} ${emph || live ? 'is-emph' : ''} ${
                        focusCallout && !focused ? 'is-dim' : ''
                      }`}
                      {...nodeProps(node, op.callout, counterTool ?
                        `Toggle ${COUNTER_LABEL[counterTool]} at ${op.callout}, Operator anchor ${idx + 1}` :
                        `Operator anchor ${idx + 1} at ${op.callout}, ${op.count} rounds`)}
                      aria-pressed={counterTool ? activeCounters.some((c) => c.perchIndex === idx && c.kind === counterTool) : undefined}
                    >
                      {focused && <circle className="focus-ring" cx={cx} cy={cy} r={r + 5} />}
                      <circle className="op-casing" cx={cx} cy={cy} r={r} />
                      <circle className="op-ring" cx={cx} cy={cy} r={r} />
                      <circle className="op-badge" cx={cx} cy={cy} r={7.5 * k} filter={lift} />
                      <text className="op-rank num" x={cx} y={cy + 3.8 * k} textAnchor="middle">
                        {idx + 1}
                      </text>
                      {tag && (
                        <>
                          {!isPrint && <rect className="map-label-bg" x={tag.x} y={tag.y - 13} width={tagW} height={18} rx={4} />}
                          <text className="op-tag" x={tag.x + (isPrint ? 0 : 5)} y={tag.y}>
                            {tagText}
                            <tspan className="op-tag-count num" dx="5">
                              {op.count}
                            </tspan>
                          </text>
                        </>
                      )}
                      <circle className="hit" cx={cx} cy={cy} r={Math.max(14, r)} />
                    </g>
                  );
                })}

              {planA && (
                <g className="plan-a" aria-hidden="true">
                  <path className="plan-a-casing" d={linePath(planA)} />
                  <path className="plan-a-line" d={linePath(planA)} />
                  {planA.map((pt, i) => (
                    <circle key={i} className="plan-a-node" cx={px(pt[0])} cy={px(pt[1])} r={5} />
                  ))}
                </g>
              )}

              {executeMode && waypoints.length > 0 && (
                <g className="route">
                  {hazards.map((h, idx) => {
                    const hx = px(h.u);
                    const hy = px(h.v);
                    const r = hazardRadius(h.kind);
                    const node: HudNode = { kind: 'hazard', idx, hazard: h };
                    const badge = badges.get(idx) ?? { x: hx + 9, y: hy - 28 };
                    return (
                      <g
                        key={`h-${idx}`}
                        className={`hz hz-${hazardTone(h.kind)} ${metHazards(idx)} ${h.penalty === 0 ? 'is-denied' : ''}`}
                        {...nodeProps(node, h.callout, `Hazard ${idx + 1}: ${h.title}, penalty ${h.penalty}`)}
                      >
                        {h.penalty > 0 && sim?.playing && sim.live.has(idx) && <circle className="hz-pulse" cx={hx} cy={hy} r={r} />}
                        <circle className="hz-ring" cx={hx} cy={hy} r={r} />
                        <rect className="hz-badge" x={badge.x} y={badge.y} width={14} height={14} rx={2} filter={lift} />
                        <text className="hz-num num" x={badge.x + 7} y={badge.y + 10.5} textAnchor="middle">
                          {idx + 1}
                        </text>
                      </g>
                    );
                  })}

                  {waypoints.slice(0, -1).map((pt, i) => {
                    const nx = waypoints[i + 1];
                    const seg = segmentExposure[i] ?? { tone: 'c9', penalty: 0 };
                    return (
                      <line
                        key={`seg-${i}`}
                        className={`rseg rseg-${seg.tone} ${route ? 'is-ahead' : ''}`}
                        x1={px(pt[0])}
                        y1={px(pt[1])}
                        x2={px(nx[0])}
                        y2={px(nx[1])}
                        strokeWidth={2.5 + Math.min(4, seg.penalty / 8)}
                      />
                    );
                  })}

                  {route &&
                    route.slice(0, -1).map((pt, i) => (
                      <line
                        key={`run-${i}`}
                        className={`rseg rseg-${segmentExposure[i]?.tone ?? 'c9'}`}
                        x1={px(pt[0])}
                        y1={px(pt[1])}
                        x2={px(route[i + 1][0])}
                        y2={px(route[i + 1][1])}
                        strokeWidth={2.5 + Math.min(4, (segmentExposure[i]?.penalty ?? 0) / 8)}
                      />
                    ))}

                  {plotting && !counterTool && cursor && dragIdx === null && waypoints.length < 8 && (
                    <line
                      className="ghost"
                      x1={px(waypoints[waypoints.length - 1][0])}
                      y1={px(waypoints[waypoints.length - 1][1])}
                      x2={px(cursor[0])}
                      y2={px(cursor[1])}
                    />
                  )}

                  {waypoints.map((pt, idx) => (
                    <g
                      key={`wp-${idx}`}
                      className={`wp ${dragIdx === idx ? 'is-drag' : ''}`}
                      tabIndex={isPrint ? undefined : 0}
                      role={isPrint ? undefined : 'button'}
                      aria-label={`Waypoint ${idx + 1}. Arrow keys move, Delete removes.`}
                      onPointerDown={
                        plotting && !counterTool
                          ? (e) => {
                              if (e.altKey) return;
                              e.stopPropagation();
                              dragMovedRef.current = false;
                              svgRef.current?.setPointerCapture?.(e.pointerId);
                              setDragIdx(idx);
                            }
                          : undefined
                      }
                      onClick={
                        plotting && !counterTool
                          ? (e) => {
                              e.stopPropagation();
                              if (e.altKey) onDeleteWaypoint?.(idx);
                              dragMovedRef.current = false;
                            }
                          : undefined
                      }
                      onKeyDown={
                        plotting
                          ? (e) => {
                              const step = e.shiftKey ? 0.03 : 0.01;
                              const moves: Record<string, [number, number]> = {
                                ArrowLeft: [-step, 0],
                                ArrowRight: [step, 0],
                                ArrowUp: [0, -step],
                                ArrowDown: [0, step],
                              };
                              if (moves[e.key]) {
                                e.preventDefault();
                                const [du, dv] = moves[e.key];
                                onMoveWaypoint?.(
                                  idx,
                                  Number(clampBox(pt[0] + du, 0, 1).toFixed(4)),
                                  Number(clampBox(pt[1] + dv, 0, 1).toFixed(4))
                                );
                              } else if (e.key === 'Delete' || e.key === 'Backspace') {
                                e.preventDefault();
                                onDeleteWaypoint?.(idx);
                              }
                            }
                          : undefined
                      }
                    >
                      <circle className="wp-dot" cx={px(pt[0])} cy={px(pt[1])} r={9} filter={lift} />
                      <text className="wp-num num" x={px(pt[0])} y={px(pt[1]) + 3.5} textAnchor="middle">
                        {idx + 1}
                      </text>
                    </g>
                  ))}

                  {activeCounters.map((c, index) => {
                    const name = `${COUNTER_LABEL[c.kind]} at ${operatorSpots[c.perchIndex].callout}`;
                    const active = counterClock !== null ? counterActive(counterClock, c) : c.wedgeCredit + c.zoneCredit > 0;
                    return (
                      <g key={`${c.kind}-${c.perchIndex}`} className={`map-counter is-${c.kind} ${active ? 'is-active' : ''}`}
                        transform={`translate(${px(c.u)} ${px(c.v)})`} role="button" tabIndex={0}
                        aria-label={`Remove planned ${name}`}
                        onClick={(e) => { e.stopPropagation(); onRemoveCounter?.(index); }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            onRemoveCounter?.(index);
                          }
                        }}>
                        <title>{name} · T+{c.startSec}–{c.endSec}s</title>
                        {c.kind === 'smoke' && <circle className="map-smoke" r={px(SMOKE_RADIUS_UV)} />}
                        <circle className="map-counter-badge" r={c.kind === 'flash' ? 12 : 8} />
                        {c.kind === 'flash'
                          ? <path className="map-flash-burst" d="M0 -9 2 -3 7 -5 5 0 9 2 4 4 4 8 0 5 -4 8 -4 4 -9 2 -5 0 -7 -5 -2 -3Z" />
                          : <path className="map-smoke-mark" d="M-4 -2H4M-3 2H3" />}
                      </g>
                    );
                  })}

                  {sim && (
                    <g
                      className="squad"
                      transform={`translate(${px(sim.point.u)} ${px(sim.point.v)}) rotate(${(sim.point.heading * 180) / Math.PI})`}
                      aria-hidden="true"
                    >
                      {[[-18, -7], [-18, 7], [-26, -13], [-26, 13]].map(([x, y]) => (
                        <circle key={`${x}-${y}`} className="squad-mate" cx={x} cy={y} r={3.8} />
                      ))}
                      {sim.playing && <circle className="squad-ping" r={13} />}
                      <circle className="squad-lead" r={12} filter={lift} />
                      <path className="squad-arrow" d="M-5 -4.5L8 0L-5 4.5L-2 0Z" />
                    </g>
                  )}
                </g>
              )}

              {planTags.map((t) => (
                <g key={t.tone} className={`plan-tag is-${t.tone}`} aria-hidden="true">
                  <rect x={t.x} y={t.y} width={t.w} height={16} rx={3} />
                  <text x={t.x + t.w / 2} y={t.y + 11.5} textAnchor="middle">
                    {t.text}
                  </text>
                </g>
              ))}
            </>
          )}

          {syncLetterRows.map((row) =>
            row.letters.map((letter, slot) => (
              <g key={letter} className="sync-letter" aria-hidden="true">
                <rect x={row.x + slot * (13 * k + 1)} y={row.y} width={13 * k} height={13 * k} rx={3} />
                <text x={row.x + slot * (13 * k + 1) + 6.5 * k} y={row.y + 10 * k} textAnchor="middle">
                  {letter}
                </text>
              </g>
            ))
          )}

          {sightlines.map(({ op, idx, label, at, half }) => (
            <g
              key={`sn-${idx}`}
              className={`sight-label ${focusCallout && focusCallout !== op.callout ? 'is-dim' : ''}`}
              aria-hidden="true"
            >
              {!isPrint && <rect className="map-label-bg" x={at.x - half + 2} y={at.y - 8} width={2 * half - 4} height={16} rx={4} />}
              <text className="sight-n num" x={at.x} y={at.y + 3} textAnchor="middle">
                {label}
              </text>
            </g>
          ))}

          {inReplay &&
            visibleReplay.map(({ ev, id }, idx) => {
              const age = (replayTime ?? 0) - ev.t;
              const fade = clampBox(1 - age / REPLAY_WINDOW_S, 0.25, 1);
              if (ev.kind === 'ability' && ev.u !== undefined && ev.v !== undefined) {
                const tell = replayTones.get(id) === 'tell';
                return (
                  <g key={`ra-${idx}`} opacity={fade}>
                    <AimRay id={`${uid}-rr-${idx}`} u={ev.u} v={ev.v} du={ev.du ?? 0} dv={ev.dv ?? 0} tone={tell ? 'tell' : 'util'} />
                    <Glyph
                      shape={glyphShape(ev.category ?? 'other', ev.category === 'trap')}
                      cx={px(ev.u)}
                      cy={px(ev.v)}
                      r={6}
                      className={tell ? 'g-tell' : 'g-util'}
                    />
                  </g>
                );
              }
              if (ev.kind === 'kill' && ev.ku !== undefined && ev.kv !== undefined && ev.vu !== undefined && ev.vv !== undefined) {
                const isSniper = ev.weapon === 'operator' || ev.weapon === 'outlaw' || ev.weapon === 'marshal';
                const vx = px(ev.vu);
                const vy = px(ev.vv);
                return (
                  <g key={`rk-${idx}`} opacity={fade} className={`rk ${isSniper ? 'rk-op' : ''}`}>
                    <line className="rk-line" x1={px(ev.ku)} y1={px(ev.kv)} x2={vx} y2={vy} />
                    <circle className="rk-killer" cx={px(ev.ku)} cy={px(ev.kv)} r={4.5} />
                    <path className="rk-victim" d={`M${vx - 5},${vy - 5}L${vx + 5},${vy + 5}M${vx + 5},${vy - 5}L${vx - 5},${vy + 5}`} />
                  </g>
                );
              }
              if (ev.kind === 'plant' && ev.u !== undefined && ev.v !== undefined) {
                return <rect key={`rp-${idx}`} className="rk-plant" x={px(ev.u) - 6} y={px(ev.v) - 6} width={12} height={12} />;
              }
              return null;
            })}

          {headEvent?.uv && (
            <g key={`focus-${headEvent.id}`} className={`rk-focus tone-${headEvent.tone}`} aria-hidden="true">
              <circle className="rk-focus-pulse" cx={px(headEvent.uv[0])} cy={px(headEvent.uv[1])} r={13} />
              <circle cx={px(headEvent.uv[0])} cy={px(headEvent.uv[1])} r={13} />
            </g>
          )}
        </svg>

        {!isPrint && hud && !inReplay && (
          <MapHud node={hud} opRounds={opRounds} holders={holders} operatorWF={operatorWF} utilityWF={utilityWF} />
        )}

        {!isPrint && inReplay && (
          <ol className="killfeed" aria-label="Killfeed">
            {killfeed.length === 0 && <li className="kf-empty">No kills yet</li>}
            {killfeed.map((ev, i) =>
              ev.kind === 'plant' ? (
                <li key={`kf-${i}`} className="kf-plant">
                  <span>Spike planted {ev.site ?? ''}</span>
                  <span className="num">{ev.t.toFixed(1)}s</span>
                </li>
              ) : (
                <li
                  key={`kf-${i}`}
                  className={ev.weapon === 'operator' || ev.weapon === 'outlaw' || ev.weapon === 'marshal' ? 'kf-op' : ''}
                >
                  <b>{ev.killer}</b>
                  <span className="kf-wpn">{ev.weapon}</span>
                  <span>{ev.victim}</span>
                  {ev.firstKill && <span className="kf-fk">FK</span>}
                  <span className="num">{ev.t.toFixed(1)}s</span>
                </li>
              )
            )}
          </ol>
        )}

        {!isPrint && inReplay && replayTimeline && (
          <ReplayStrip timeline={replayTimeline} t={replayTime ?? 0} teams={replayTeams} onJump={onJumpToEvent} />
        )}

        {!isPrint && !inReplay && cursor && (
          <div className="tmap-readout num" aria-live="off">
            {gridRef(cursor[0], cursor[1])}
            {nearestCallout && <span>{nearestCallout}</span>}
          </div>
        )}
        {!isPrint && !inReplay && layers.operators && operatorSpots.length > 0 && (
          <div className="tmap-legend">
            {hasSightline ? (
              <>
                <i className="sw-wedge" /> Op wedge: recorded aim, {executeMode ? 'crossing it is scored' : 'not range'}
              </>
            ) : (
              'No Op wedge: too few matching aims'
            )}
            {planA && (
              <>
                <i className="sw-plan-a" /> Plan A, pinned
              </>
            )}
          </div>
        )}
        </div>
      </div>
      </div>
    </div>
  );
};
