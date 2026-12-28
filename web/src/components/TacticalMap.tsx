import React, { useMemo, useRef, useState } from 'react';
import type { ExecuteHazard, MapCallout, OperatorSpot, PairedUtilitySync, ReplayEvent, UtilitySpot } from '../types';

interface TacticalMapProps {
  mapKey: string;
  mapName: string;
  callouts: MapCallout[];
  operatorSpots: OperatorSpot[];
  pairedSyncs: PairedUtilitySync[];
  utilitySpots: UtilitySpot[];
  showOperators: boolean;
  showPairedSync: boolean;
  showUtilities: boolean;
  onToggleOperators: () => void;
  onTogglePairedSync: () => void;
  onToggleUtilities: () => void;
  categoryFilter: string;
  onChangeCategoryFilter: (val: string) => void;
  focusCallout: string | null;
  replayEvents?: ReplayEvent[];
  replayTime?: number | null;
  stressMode?: boolean;
  waypoints?: [number, number][];
  stressHazards?: ExecuteHazard[];
  stressVerdict?: string;
  onAddWaypoint?: (u: number, v: number) => void;
  onSelectCallout?: (callout: string) => void;
}

const MAP_ICON_UUIDS: Record<string, string> = {
  ascent: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319',
  split: 'd960549e-485c-e861-8d71-aa9d1aed12a2',
  fracture: 'b529448b-4d60-346e-89e-00a4c527a405',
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

const CAT_COLORS: Record<string, string> = {
  smoke: '#38bdf8',
  flash: '#e5a93c',
  recon: '#2dd4a8',
  trap: '#b794f4',
  molly: '#f08c4b',
  stun: '#ec7fa9',
  mobility: '#5eead4',
  wall: '#94a3b8',
  ultimate: '#ff4655',
  other: '#94a3b8',
};

const SIZE = 640;

export const TacticalMap: React.FC<TacticalMapProps> = ({
  mapKey,
  mapName,
  callouts,
  operatorSpots,
  pairedSyncs,
  utilitySpots,
  showOperators,
  showPairedSync,
  showUtilities,
  onToggleOperators,
  onTogglePairedSync,
  onToggleUtilities,
  categoryFilter,
  onChangeCategoryFilter,
  focusCallout,
  replayEvents,
  replayTime,
  stressMode = false,
  waypoints = [],
  stressHazards = [],
  stressVerdict,
  onAddWaypoint,
  onSelectCallout,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoveredSyncIdx, setHoveredSyncIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const mapImgUrl = useMemo(() => {
    const uuid = MAP_ICON_UUIDS[mapKey.toLowerCase()];
    return uuid ? `https://media.valorant-api.com/maps/${uuid}/displayicon.png` : null;
  }, [mapKey]);

  // Keep map uncluttered: show top 10 filtered utilities unless user filters to a specific category
  const filteredUtils = useMemo(() => {
    const base = utilitySpots.filter(
      (u) => categoryFilter === 'all' || u.category === categoryFilter || (categoryFilter === 'placeable' && u.isPlaceable)
    );
    return categoryFilter === 'all' ? base.slice(0, 10) : base;
  }, [utilitySpots, categoryFilter]);

  const visibleReplay = useMemo(() => {
    if (!replayEvents || replayTime === null || replayTime === undefined) return [];
    return replayEvents.filter((e) => e.t <= replayTime && e.t >= replayTime - 9.0);
  }, [replayEvents, replayTime]);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!stressMode || !onAddWaypoint || (replayTime !== null && replayTime !== undefined)) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
    onAddWaypoint(Number(u.toFixed(4)), Number(v.toFixed(4)));
  };

  const routeColor =
    stressVerdict === 'GREEN_LOW_EXPOSURE'
      ? '#2dd4a8'
      : stressVerdict === 'AMBER_CONTESTED'
      ? '#e5a93c'
      : stressVerdict === 'RED_HIGH_EXPOSURE'
      ? '#ff4655'
      : '#00aeef';

  const clampPx = (v: number) => Math.max(24, Math.min(SIZE - 24, v * SIZE));

  return (
    <div className="map-shell">
      {/* Integrated Tactical Map Header + Layer Controls */}
      <div className="map-bar">
        <div className="map-bar-left">
          <span className="map-title">{mapName}</span>
          <span className="map-mode-tag">
            {replayTime !== null && replayTime !== undefined
              ? `REPLAY · T+${replayTime.toFixed(1)}S`
              : stressMode
              ? 'ROUTE PLOTTER'
              : 'CAST ORIGIN + AIM RAY'}
          </span>
        </div>

        <div className="map-layer-chips">
          <button
            type="button"
            className={`layer-chip op ${showOperators ? 'on' : ''}`}
            aria-pressed={showOperators}
            onClick={onToggleOperators}
            title="Toggle Operator contact clusters"
          >
            <i className="sw op" /> OP <span>{operatorSpots.length}</span>
          </button>
          <button
            type="button"
            className={`layer-chip sync ${showPairedSync ? 'on' : ''}`}
            aria-pressed={showPairedSync}
            onClick={onTogglePairedSync}
            title="Toggle teammate utility synced within ±6.5s of Operator contact"
          >
            <i className="sw sync" /> SYNC <span>{pairedSyncs.length}</span>
          </button>
          <button
            type="button"
            className={`layer-chip util ${showUtilities ? 'on' : ''}`}
            aria-pressed={showUtilities}
            onClick={onToggleUtilities}
            title="Toggle opening ability cast origins & aim vectors"
          >
            <i className="sw util" /> UTILS <span>{utilitySpots.length}</span>
          </button>
          {showUtilities && (
            <select
              value={categoryFilter}
              onChange={(e) => onChangeCategoryFilter(e.target.value)}
              className="map-cat-select"
              aria-label="Filter utility category"
            >
              <option value="all">Top 10</option>
              <option value="placeable">Setups</option>
              <option value="smoke">Smokes</option>
              <option value="recon">Recon</option>
              <option value="flash">Flashes</option>
              <option value="stun">Stuns</option>
              <option value="mobility">Mobility</option>
            </select>
          )}
        </div>
      </div>

      <div className="map-canvas-wrap">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className={`map-svg ${stressMode && (replayTime === null || replayTime === undefined) ? 'stress-draw' : ''}`}
          role="img"
          aria-label={`${mapName} tactical minimap`}
          onClick={handleSvgClick}
        >
          <defs>
            <radialGradient id="opHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ff4655" stopOpacity="0.34" />
              <stop offset="65%" stopColor="#ff4655" stopOpacity="0.10" />
              <stop offset="100%" stopColor="#ff4655" stopOpacity="0" />
            </radialGradient>
            <marker id="arrowSync" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#e5a93c" />
            </marker>
            <marker id="arrowUtil" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#00aeef" />
            </marker>
            <marker id="arrowRoute" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill={routeColor} />
            </marker>
          </defs>

          {/* Flat matte carbon canvas */}
          <rect x="0" y="0" width={SIZE} height={SIZE} fill="#0c0e13" />

          {/* Architectural hairline coordinate grid */}
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <g key={i} opacity="0.055">
              <line x1={(SIZE / 8) * i} y1={0} x2={(SIZE / 8) * i} y2={SIZE} stroke="#ece8e1" strokeWidth="1" />
              <line x1={0} y1={(SIZE / 8) * i} x2={SIZE} y2={(SIZE / 8) * i} stroke="#ece8e1" strokeWidth="1" />
            </g>
          ))}

          {/* Official Valorant minimap architectural footprint */}
          {mapImgUrl && !imgFailed && (
            <image
              href={mapImgUrl}
              x="0"
              y="0"
              width={SIZE}
              height={SIZE}
              opacity="0.54"
              preserveAspectRatio="xMidYMid meet"
              style={{ filter: 'grayscale(30%) contrast(1.08)' }}
              onError={() => setImgFailed(true)}
            />
          )}

          {/* Clean architectural site markers & minimal callouts */}
          {callouts.map((c, idx) => {
            const cx = clampPx(c.u);
            const cy = clampPx(c.v);
            const isSite = c.region.toLowerCase() === 'site';
            const isFocused = focusCallout && focusCallout === c.label;
            return (
              <g key={`${c.label}-${idx}`} opacity={isFocused ? 1 : isSite ? 0.92 : 0.34}>
                {isSite && (
                  <g>
                    <rect
                      x={cx - 14}
                      y={cy - 14}
                      width="28"
                      height="28"
                      fill="rgba(12, 14, 19, 0.72)"
                      stroke={isFocused ? '#00aeef' : 'rgba(236, 232, 225, 0.42)'}
                      strokeWidth="1"
                    />
                    <text
                      x={cx}
                      y={cy + 4.5}
                      textAnchor="middle"
                      fontSize="13"
                      fontFamily="'Barlow Condensed', sans-serif"
                      fontWeight="700"
                      letterSpacing="0.06em"
                      fill={isFocused ? '#00aeef' : '#ece8e1'}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      {c.superRegion}
                    </text>
                  </g>
                )}
                {!isSite && (
                  <text
                    x={cx}
                    y={cy - 4}
                    textAnchor="middle"
                    fontSize="8.5"
                    fontFamily="'JetBrains Mono', monospace"
                    fontWeight={isFocused ? '700' : '500'}
                    fill={isFocused ? '#00aeef' : '#9ca3af'}
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                  >
                    {c.region.toUpperCase()}
                  </text>
                )}
              </g>
            );
          })}

          {/* Static Tactical Overlay */}
          {(replayTime === null || replayTime === undefined) && (
            <>
              {/* Utility cast origins + aim rays (clean, uncluttered) */}
              {showUtilities &&
                filteredUtils.map((u, idx) => {
                  const cx = clampPx(u.u);
                  const cy = clampPx(u.v);
                  const tx = clampPx(u.u + u.du * 0.95);
                  const ty = clampPx(u.v + u.dv * 0.95);
                  const col = CAT_COLORS[u.category] || '#00aeef';
                  const r = Math.min(14, Math.max(6, 5 + Math.sqrt(u.count) * 1.5));
                  const isFocus = focusCallout === u.callout;
                  return (
                    <g
                      key={`u-${idx}`}
                      className="map-node"
                      opacity={focusCallout && !isFocus ? 0.35 : 0.9}
                      onMouseEnter={() =>
                        setHovered(
                          `${u.agent.toUpperCase()} · ${u.abilityLabel} from ${u.callout} — n=${u.count} (${u.seriesCount} series, ${u.medianT}s, ${Math.round(u.aimCoherence * 100)}% aim coherence)`
                        )
                      }
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => {
                        if (!stressMode) onSelectCallout?.(u.callout);
                      }}
                    >
                      <line
                        x1={cx}
                        y1={cy}
                        x2={tx}
                        y2={ty}
                        stroke={col}
                        strokeWidth={isFocus ? 2 : 1.3}
                        strokeOpacity={0.75}
                        markerEnd="url(#arrowUtil)"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill="#0c0e13"
                        fillOpacity={0.85}
                        stroke={col}
                        strokeWidth={isFocus ? 2.2 : 1.4}
                      />
                      <text
                        x={cx}
                        y={cy + 3}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontFamily="'JetBrains Mono', monospace"
                        fontWeight="700"
                        fill={col}
                      >
                        {u.count}
                      </text>
                    </g>
                  );
                })}

              {/* Op-Synced Teammate Utility — clean diamonds + subtle sync links (brightens on hover/focus) */}
              {showPairedSync &&
                operatorSpots.length > 0 &&
                pairedSyncs.slice(0, 5).map((ps, idx) => {
                  const sx = clampPx(ps.u);
                  const sy = clampPx(ps.v);
                  const ox = clampPx(operatorSpots[0].u);
                  const oy = clampPx(operatorSpots[0].v);
                  const rx = clampPx(ps.u + ps.du * 0.85);
                  const ry = clampPx(ps.v + ps.dv * 0.85);
                  const active = hoveredSyncIdx === idx || focusCallout === ps.callout;
                  return (
                    <g
                      key={`ps-${idx}`}
                      className="map-node"
                      onMouseEnter={() => {
                        setHoveredSyncIdx(idx);
                        setHovered(
                          `OP-SYNC · ${ps.agent.toUpperCase()} ${ps.abilityLabel} from ${ps.callout} (~${ps.medianT}s) paired on ${ps.count} Op rounds (${Math.round(ps.shareOfOpRounds * 100)}%)`
                        );
                      }}
                      onMouseLeave={() => {
                        setHoveredSyncIdx(null);
                        setHovered(null);
                      }}
                      onClick={() => {
                        if (!stressMode) onSelectCallout?.(ps.callout);
                      }}
                    >
                      {/* Link to primary Op spot stays whisper-subtle until hovered or focused */}
                      <line
                        x1={sx}
                        y1={sy}
                        x2={ox}
                        y2={oy}
                        stroke="#e5a93c"
                        strokeWidth={active ? 1.6 : 0.9}
                        strokeDasharray="3 4"
                        opacity={active ? 0.85 : 0.28}
                      />
                      <line
                        x1={sx}
                        y1={sy}
                        x2={rx}
                        y2={ry}
                        stroke="#e5a93c"
                        strokeWidth={active ? 2 : 1.4}
                        opacity={active ? 1 : 0.72}
                        markerEnd="url(#arrowSync)"
                      />
                      <polygon
                        points={`${sx},${sy - 6.5} ${sx + 6.5},${sy} ${sx},${sy + 6.5} ${sx - 6.5},${sy}`}
                        fill="#0c0e13"
                        stroke="#e5a93c"
                        strokeWidth={active ? 2.2 : 1.5}
                      />
                      <circle cx={sx} cy={sy} r="2" fill="#e5a93c" />
                    </g>
                  );
                })}

              {/* Operator Anchors with precision crosshairs & collision-free architectural tags */}
              {showOperators && (() => {
                const placedTags: { x: number; y: number; w: number }[] = [];
                return operatorSpots.map((op, idx) => {
                  const cx = clampPx(op.u);
                  const cy = clampPx(op.v);
                  const r = Math.min(26, Math.max(13, 10 + Math.sqrt(op.count) * 3.1));
                  const isFocus = focusCallout === op.callout;
                  const lblText = `#${idx + 1} ${op.callout.toUpperCase()} · ${op.count}`;
                  const tagW = Math.max(76, lblText.length * 5.6 + 12);

                  // Candidate positions around circle (top, bottom, right, left, offset-top, offset-bottom)
                  const candidates: [number, number][] = [
                    [cx, cy - r - 12],
                    [cx, cy + r + 17],
                    [cx + r + tagW / 2 + 6, cy + 4],
                    [cx - r - tagW / 2 - 6, cy + 4],
                    [cx, cy - r - 30],
                    [cx, cy + r + 35],
                  ];
                  let tagX = Math.max(4, Math.min(SIZE - tagW - 4, cx - tagW / 2));
                  let tagY = Math.max(18, Math.min(SIZE - 8, cy - r - 12));
                  for (const [candCx, candY] of candidates) {
                    const bx = Math.max(4, Math.min(SIZE - tagW - 4, candCx - tagW / 2));
                    const by = Math.max(18, Math.min(SIZE - 8, candY));
                    const midX = bx + tagW / 2;
                    const overlaps = placedTags.some(
                      (p) => Math.abs(p.x - midX) < (p.w + tagW) / 2 + 5 && Math.abs(p.y - by) < 19
                    );
                    if (!overlaps) {
                      tagX = bx;
                      tagY = by;
                      break;
                    }
                  }
                  placedTags.push({ x: tagX + tagW / 2, y: tagY, w: tagW });

                  return (
                    <g
                      key={`op-${idx}`}
                      className="map-node"
                      onMouseEnter={() =>
                        setHovered(
                          `OP #${idx + 1} · ${op.callout} — n=${op.count} rounds (${Math.round(op.share * 100)}%) across ${op.seriesCount} series · first contact ${op.medianT}s`
                        )
                      }
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => {
                        if (!stressMode) onSelectCallout?.(op.callout);
                      }}
                    >
                      {/* Soft heat halo */}
                      <circle cx={cx} cy={cy} r={r * 1.65} fill="url(#opHalo)" />
                      {/* Precision ring */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill="rgba(255, 70, 85, 0.14)"
                        stroke={isFocus ? '#ece8e1' : '#ff4655'}
                        strokeWidth={isFocus ? 2 : 1.4}
                      />
                      {/* Crosshair ticks */}
                      <line x1={cx - 7} y1={cy} x2={cx - 2.5} y2={cy} stroke="#ece8e1" strokeWidth="1.2" />
                      <line x1={cx + 2.5} y1={cy} x2={cx + 7} y2={cy} stroke="#ece8e1" strokeWidth="1.2" />
                      <line x1={cx} y1={cy - 7} x2={cx} y2={cy - 2.5} stroke="#ece8e1" strokeWidth="1.2" />
                      <line x1={cx} y1={cy + 2.5} x2={cx} y2={cy + 7} stroke="#ece8e1" strokeWidth="1.2" />
                      <circle cx={cx} cy={cy} r="1.4" fill="#ff4655" />

                      {/* Crisp leader hairline if label moved */}
                      {Math.hypot(tagX + tagW / 2 - cx, tagY - 4 - cy) > r + 16 && (
                        <line
                          x1={cx}
                          y1={cy}
                          x2={tagX + tagW / 2}
                          y2={tagY - 4}
                          stroke="rgba(255, 70, 85, 0.45)"
                          strokeWidth="0.9"
                        />
                      )}

                      {/* Sharp chamfered architectural tag */}
                      <rect
                        x={tagX}
                        y={tagY - 12}
                        width={tagW}
                        height={15}
                        fill="rgba(10, 11, 14, 0.92)"
                        stroke={isFocus ? '#00aeef' : 'rgba(255, 70, 85, 0.65)'}
                        strokeWidth="1"
                      />
                      <rect x={tagX} y={tagY - 12} width={2.5} height={15} fill={isFocus ? '#00aeef' : '#ff4655'} />
                      <text
                        x={tagX + tagW / 2 + 1}
                        y={tagY - 1.5}
                        textAnchor="middle"
                        fontSize="8.8"
                        fontFamily="'JetBrains Mono', monospace"
                        fontWeight="700"
                        fill="#ece8e1"
                      >
                        {lblText}
                      </text>
                    </g>
                  );
                });
              })()}

              {/* Interactive Execute Stress-Test Route Overlay */}
              {stressMode && waypoints.length > 0 && (
                <g className="stress-overlay" style={{ pointerEvents: 'none' }}>
                  {stressHazards.map((h, idx) => {
                    const hx = clampPx(h.u);
                    const hy = clampPx(h.v);
                    const ringCol = h.severity === 'CRITICAL' ? '#ff4655' : h.severity === 'HIGH' ? '#e5a93c' : '#00aeef';
                    return (
                      <g key={`sh-${idx}`}>
                        <circle
                          cx={hx}
                          cy={hy}
                          r={h.kind === 'OPERATOR_ZONE' ? 28 : 19}
                          fill={ringCol}
                          fillOpacity="0.12"
                          stroke={ringCol}
                          strokeWidth="1.8"
                          strokeDasharray="4 3"
                        />
                      </g>
                    );
                  })}

                  {waypoints.length >= 2 &&
                    waypoints.slice(0, -1).map((pt, i) => {
                      const nx = waypoints[i + 1];
                      const x1 = clampPx(pt[0]);
                      const y1 = clampPx(pt[1]);
                      const x2 = clampPx(nx[0]);
                      const y2 = clampPx(nx[1]);
                      return (
                        <g key={`seg-${i}`}>
                          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#0a0b0e" strokeWidth="6" opacity="0.75" />
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke={routeColor}
                            strokeWidth="2.8"
                            strokeDasharray="7 4"
                            markerEnd="url(#arrowRoute)"
                          />
                        </g>
                      );
                    })}

                  {waypoints.map((pt, idx) => {
                    const wx = clampPx(pt[0]);
                    const wy = clampPx(pt[1]);
                    return (
                      <g key={`wp-${idx}`}>
                        <rect
                          x={wx - 9}
                          y={wy - 9}
                          width={18}
                          height={18}
                          fill="#0a0b0e"
                          stroke={routeColor}
                          strokeWidth="2"
                        />
                        <text
                          x={wx}
                          y={wy + 3.5}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontFamily="'JetBrains Mono', monospace"
                          fontWeight="700"
                          fill="#ece8e1"
                        >
                          {idx + 1}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}
            </>
          )}

          {/* 2D Round Replay Layer with exact-width de-collision */}
          {replayTime !== null &&
            replayTime !== undefined && (() => {
              const usedBoxes: { x: number; y: number; w: number }[] = [];
              const placePill = (centerX: number, baseY: number, pw: number) => {
                const px = Math.max(4, Math.min(SIZE - pw - 4, centerX - pw / 2));
                const midX = px + pw / 2;
                const clampedBase = Math.max(16, Math.min(SIZE - 12, baseY));
                let chosenY = clampedBase;
                const offsets = [0];
                for (let k = 1; k <= 14; k++) {
                  offsets.push(k * 18, -k * 18);
                }
                for (const off of offsets) {
                  const cand = clampedBase + off;
                  if (cand < 16 || cand > SIZE - 12) continue;
                  const hit = usedBoxes.some(
                    (b) => Math.abs(b.x - midX) < (b.w + pw) / 2 + 8 && Math.abs(b.y - cand) < 17
                  );
                  if (!hit) {
                    chosenY = cand;
                    break;
                  }
                }
                usedBoxes.push({ x: midX, y: chosenY, w: pw });
                return { px, ly: chosenY };
              };
              return visibleReplay.map((ev, idx) => {
                if (ev.kind === 'ability' && ev.u !== undefined && ev.v !== undefined) {
                  const cx = clampPx(ev.u);
                  const cy = clampPx(ev.v);
                  const tx = clampPx(ev.u + (ev.du || 0));
                  const ty = clampPx(ev.v + (ev.dv || 0));
                  const col = CAT_COLORS[ev.category || 'other'] || '#00aeef';
                  const txt = `${ev.player} · ${ev.ability} (${ev.t}s)`;
                  const pw = Math.max(76, txt.length * 5.4 + 12);
                  const { px, ly } = placePill(cx, cy - 13, pw);
                  return (
                    <g key={`rep-a-${idx}`}>
                      <line x1={cx} y1={cy} x2={tx} y2={ty} stroke={col} strokeWidth="2" markerEnd="url(#arrowUtil)" />
                      <circle cx={cx} cy={cy} r="6.5" fill="#0c0e13" stroke={col} strokeWidth="1.8" />
                      <rect x={px} y={ly - 10} width={pw} height={15} fill="rgba(10,11,14,0.92)" stroke={col} strokeOpacity="0.65" strokeWidth="1" />
                      <text x={px + pw / 2} y={ly} textAnchor="middle" fontSize="8.8" fontFamily="'JetBrains Mono', monospace" fontWeight="600" fill="#ece8e1">
                        {txt}
                      </text>
                    </g>
                  );
                }
                if (ev.kind === 'kill' && ev.ku !== undefined && ev.kv !== undefined && ev.vu !== undefined && ev.vv !== undefined) {
                  const kx = clampPx(ev.ku);
                  const ky = clampPx(ev.kv);
                  const vx = clampPx(ev.vu);
                  const vy = clampPx(ev.vv);
                  const isOp = ev.weapon === 'operator' || ev.weapon === 'outlaw';
                  const txt = `${ev.killer} [${ev.weapon?.toUpperCase()}] → ${ev.victim}`;
                  const pw = Math.max(100, txt.length * 5.6 + 14);
                  const { px, ly } = placePill(kx, ky - 14, pw);
                  return (
                    <g key={`rep-k-${idx}`}>
                      <line x1={kx} y1={ky} x2={vx} y2={vy} stroke={isOp ? '#ff4655' : '#e5a93c'} strokeWidth={isOp ? 2.5 : 1.6} />
                      <circle cx={kx} cy={ky} r="6" fill={isOp ? '#ff4655' : '#2dd4a8'} stroke="#0a0b0e" strokeWidth="1.5" />
                      <text x={vx} y={vy + 4} textAnchor="middle" fontSize="12" fontWeight="900" fill="#ff4655">
                        ✕
                      </text>
                      <rect x={px} y={ly - 10} width={pw} height={15} fill="rgba(22,10,12,0.94)" stroke={isOp ? '#ff4655' : '#e5a93c'} strokeWidth="1" />
                      <text x={px + pw / 2} y={ly} textAnchor="middle" fontSize="8.8" fontFamily="'JetBrains Mono', monospace" fontWeight="700" fill="#ece8e1">
                        {txt}
                      </text>
                    </g>
                  );
                }
                if (ev.kind === 'plant' && ev.u !== undefined && ev.v !== undefined) {
                  const px = clampPx(ev.u);
                  const py = clampPx(ev.v);
                  return (
                    <g key={`rep-p-${idx}`}>
                      <rect x={px - 18} y={py - 9} width="36" height="18" fill="#ff4655" />
                      <text x={px} y={py + 3.5} textAnchor="middle" fontSize="9" fontFamily="'JetBrains Mono', monospace" fontWeight="700" fill="#0a0b0e">
                        SPIKE
                      </text>
                    </g>
                  );
                }
                return null;
              });
            })()}
        </svg>

        <div className="map-status-bar">
          {hovered
            ? hovered
            : stressMode && (replayTime === null || replayTime === undefined)
            ? `ROUTE PLOTTER ACTIVE (${waypoints.length}/8 pts) — Click minimap to plot waypoints or pick a preset route.`
            : 'Hover any anchor for sample size & timing. Arrows plot verified cast origin + aim direction (never fabricated landing spots).'}
        </div>
      </div>
    </div>
  );
};
