import React, { useMemo, useState } from 'react';
import type { MapCallout, OperatorSpot, PairedUtilitySync, ReplayEvent, UtilitySpot } from '../types';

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
  categoryFilter: string;
  focusCallout: string | null;
  replayEvents?: ReplayEvent[];
  replayTime?: number | null;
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
  flash: '#facc15',
  recon: '#22c55e',
  trap: '#c084fc',
  molly: '#fb923c',
  stun: '#f472b6',
  mobility: '#2dd4bf',
  wall: '#94a3b8',
  ultimate: '#f43f5e',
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
  categoryFilter,
  focusCallout,
  replayEvents,
  replayTime,
  onSelectCallout,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);

  const mapImgUrl = useMemo(() => {
    const uuid = MAP_ICON_UUIDS[mapKey.toLowerCase()];
    return uuid ? `https://media.valorant-api.com/maps/${uuid}/displayicon.png` : null;
  }, [mapKey]);

  const filteredUtils = useMemo(
    () =>
      utilitySpots.filter(
        (u) => categoryFilter === 'all' || u.category === categoryFilter || (categoryFilter === 'placeable' && u.isPlaceable)
      ),
    [utilitySpots, categoryFilter]
  );

  // Active replay events up to replayTime
  const visibleReplay = useMemo(() => {
    if (!replayEvents || replayTime === null || replayTime === undefined) return [];
    return replayEvents.filter((e) => e.t <= replayTime && e.t >= replayTime - 9.0);
  }, [replayEvents, replayTime]);

  const clampPx = (v: number) => Math.max(22, Math.min(SIZE - 22, v * SIZE));

  return (
    <div className="map-shell">
      <div className="map-header">
        <div>
          <span className="map-title">{mapName.toUpperCase()}</span>
          <span className="map-sub">
            {replayTime !== null && replayTime !== undefined
              ? `2D Replay · T+${replayTime.toFixed(1)}s`
              : 'Cast Origin & Aim Ray (GRID Spatial Supplement)'}
          </span>
        </div>
        <div className="map-legend">
          <span><i className="dot op" /> Operator Spot</span>
          <span><i className="dot sync" /> Op-Synced Util</span>
          <span><i className="dot smoke" /> Smoke</span>
          <span><i className="dot recon" /> Recon</span>
          <span><i className="dot flash" /> Flash</span>
          <span><i className="dot trap" /> Trap/Setup</span>
        </div>
      </div>

      <div className="map-canvas-wrap">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="map-svg" role="img" aria-label={`${mapName} tactical map`}>
          <defs>
            <radialGradient id="bgGlow" cx="50%" cy="50%" r="60%">
              <stop offset="0%" stopColor="#132238" />
              <stop offset="100%" stopColor="#070d17" />
            </radialGradient>
            <marker id="arrowOp" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f97316" />
            </marker>
            <marker id="arrowUtil" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
          </defs>

          <rect x="0" y="0" width={SIZE} height={SIZE} fill="url(#bgGlow)" />

          {/* Subtle tactical grid */}
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <g key={i} opacity="0.09">
              <line x1={(SIZE / 8) * i} y1={0} x2={(SIZE / 8) * i} y2={SIZE} stroke="#7dd3fc" strokeWidth="1" />
              <line x1={0} y1={(SIZE / 8) * i} x2={SIZE} y2={(SIZE / 8) * i} stroke="#7dd3fc" strokeWidth="1" />
            </g>
          ))}

          {/* Official Valorant minimap image when online, clean callout wireframe fallback offline */}
          {mapImgUrl && !imgFailed && (
            <image
              href={mapImgUrl}
              x="0"
              y="0"
              width={SIZE}
              height={SIZE}
              opacity="0.46"
              preserveAspectRatio="xMidYMid meet"
              onError={() => setImgFailed(true)}
            />
          )}

          {/* Callout anchor labels */}
          {callouts.map((c, idx) => {
            const cx = clampPx(c.u);
            const cy = clampPx(c.v);
            const isSite = c.region.toLowerCase() === 'site';
            const isFocused = focusCallout && focusCallout === c.label;
            return (
              <g key={`${c.label}-${idx}`} opacity={isFocused ? 1 : isSite ? 0.9 : 0.42}>
                {isSite && (
                  <rect
                    x={cx - 18}
                    y={cy - 18}
                    width="36"
                    height="36"
                    rx="6"
                    fill="rgba(56, 189, 248, 0.08)"
                    stroke="#38bdf8"
                    strokeDasharray="3 3"
                    strokeWidth="1.2"
                  />
                )}
                <text
                  x={cx}
                  y={cy + (isSite ? 4 : -6)}
                  textAnchor="middle"
                  fontSize={isSite ? '12' : '9'}
                  fontWeight={isSite ? '800' : '500'}
                  fill={isFocused ? '#fde047' : isSite ? '#bae6fd' : '#94a3b8'}
                  style={{ pointerEvents: 'none', userSelect: 'none' }}
                >
                  {isSite ? `${c.superRegion} SITE` : c.region}
                </text>
              </g>
            );
          })}

          {/* Static Tactical Mode (when not scrubbing a replay) */}
          {(replayTime === null || replayTime === undefined) && (
            <>
              {/* Utility cast origins + aim direction rays */}
              {showUtilities &&
                filteredUtils.map((u, idx) => {
                  const cx = clampPx(u.u);
                  const cy = clampPx(u.v);
                  const tx = clampPx(u.u + u.du * 1.15);
                  const ty = clampPx(u.v + u.dv * 1.15);
                  const col = CAT_COLORS[u.category] || '#38bdf8';
                  const r = Math.min(20, Math.max(6, 5 + Math.sqrt(u.count) * 2.2));
                  const isFocus = focusCallout === u.callout;
                  return (
                    <g
                      key={`u-${idx}`}
                      className="map-node"
                      onMouseEnter={() =>
                        setHovered(
                          `${u.agent.toUpperCase()} · ${u.abilityLabel} from ${u.callout} (n=${u.count}, ${u.seriesCount} series, median ${u.medianT}s, aim coherence ${Math.round(u.aimCoherence * 100)}%)`
                        )
                      }
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => onSelectCallout?.(u.callout)}
                    >
                      <line
                        x1={cx}
                        y1={cy}
                        x2={tx}
                        y2={ty}
                        stroke={col}
                        strokeWidth={isFocus ? 2.6 : 1.8}
                        strokeOpacity={0.78}
                        markerEnd="url(#arrowUtil)"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill={col}
                        fillOpacity={isFocus ? 0.42 : 0.24}
                        stroke={col}
                        strokeWidth={isFocus ? 2.5 : 1.5}
                      />
                      <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="9" fontWeight="700" fill="#ffffff">
                        {u.count}
                      </text>
                    </g>
                  );
                })}

              {/* Op-Paired Utility Sync lines linking teammate utility -> primary Op spot */}
              {showPairedSync &&
                operatorSpots.length > 0 &&
                pairedSyncs.map((ps, idx) => {
                  const sx = clampPx(ps.u);
                  const sy = clampPx(ps.v);
                  const ox = clampPx(operatorSpots[0].u);
                  const oy = clampPx(operatorSpots[0].v);
                  const rx = clampPx(ps.u + ps.du);
                  const ry = clampPx(ps.v + ps.dv);
                  return (
                    <g
                      key={`ps-${idx}`}
                      className="map-node"
                      onMouseEnter={() =>
                        setHovered(
                          `OP-SYNC: ${ps.agent.toUpperCase()} ${ps.abilityLabel} from ${ps.callout} (~${ps.medianT}s) paired on ${ps.count} Op rounds (${Math.round(ps.shareOfOpRounds * 100)}%)`
                        )
                      }
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => onSelectCallout?.(ps.callout)}
                    >
                      <line
                        x1={sx}
                        y1={sy}
                        x2={ox}
                        y2={oy}
                        stroke="#f97316"
                        strokeWidth="1.8"
                        strokeDasharray="5 4"
                        opacity="0.75"
                      />
                      <line x1={sx} y1={sy} x2={rx} y2={ry} stroke="#fb923c" strokeWidth="2.2" markerEnd="url(#arrowOp)" />
                      <polygon
                        points={`${sx},${sy - 8} ${sx + 8},${sy} ${sx},${sy + 8} ${sx - 8},${sy}`}
                        fill="#f97316"
                        stroke="#fff7ed"
                        strokeWidth="1.5"
                      />
                    </g>
                  );
                })}

              {/* Operator engagement / holding spots with anti-overlap pill labels */}
              {showOperators && (() => {
                const placedLabels: { x: number; y: number }[] = [];
                return operatorSpots.map((op, idx) => {
                  const cx = clampPx(op.u);
                  const cy = clampPx(op.v);
                  const r = Math.min(32, Math.max(14, 11 + Math.sqrt(op.count) * 3.8));
                  const isFocus = focusCallout === op.callout;
                  let ly = cy - r - 10;
                  if (ly < 18) ly = cy + r + 16;
                  for (const pl of placedLabels) {
                    if (Math.abs(pl.x - cx) < 120 && Math.abs(pl.y - ly) < 20) {
                      ly = cy + r + 16;
                      if (Math.abs(pl.y - ly) < 20) ly += 18;
                    }
                  }
                  placedLabels.push({ x: cx, y: ly });
                  const lblText = `OP #${idx + 1} · ${op.callout} (n=${op.count})`;
                  const pillW = Math.max(92, lblText.length * 6.2 + 12);
                  const pillX = Math.max(4, Math.min(SIZE - pillW - 4, cx - pillW / 2));
                  return (
                    <g
                      key={`op-${idx}`}
                      className="map-node"
                      onMouseEnter={() =>
                        setHovered(
                          `OPERATOR #${idx + 1}: ${op.callout} · n=${op.count} rounds (${Math.round(op.share * 100)}%) across ${op.seriesCount} series · first contact ${op.medianT}s`
                        )
                      }
                      onMouseLeave={() => setHovered(null)}
                      onClick={() => onSelectCallout?.(op.callout)}
                    >
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r + 6}
                        fill="none"
                        stroke="#ef4444"
                        strokeOpacity={isFocus ? 0.95 : 0.42}
                        strokeWidth={isFocus ? 2.5 : 1.5}
                        strokeDasharray="4 3"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill="#ef4444"
                        fillOpacity="0.28"
                        stroke="#f87171"
                        strokeWidth="2.2"
                      />
                      <line x1={cx - 8} y1={cy} x2={cx + 8} y2={cy} stroke="#fecaca" strokeWidth="1.2" />
                      <line x1={cx} y1={cy - 8} x2={cx} y2={cy + 8} stroke="#fecaca" strokeWidth="1.2" />
                      <rect
                        x={pillX}
                        y={ly - 11}
                        width={pillW}
                        height={16}
                        rx="4"
                        fill="rgba(7, 12, 21, 0.88)"
                        stroke="rgba(248, 113, 113, 0.55)"
                        strokeWidth="1"
                      />
                      <text x={pillX + pillW / 2} y={ly} textAnchor="middle" fontSize="9.8" fontWeight="800" fill="#fca5a5">
                        {lblText}
                      </text>
                    </g>
                  );
                });
              })()}
            </>
          )}

          {/* Live 2D Round Replay Layer with vertical label de-collision */}
          {replayTime !== null &&
            replayTime !== undefined && (() => {
              const usedBoxes: { x: number; y: number }[] = [];
              const placeY = (x: number, baseY: number) => {
                let y = Math.max(18, Math.min(SIZE - 14, baseY));
                for (let tries = 0; tries < 5; tries++) {
                  const hit = usedBoxes.some((b) => Math.abs(b.x - x) < 130 && Math.abs(b.y - y) < 17);
                  if (!hit) break;
                  y = y + 18 <= SIZE - 14 ? y + 18 : y - 18;
                }
                usedBoxes.push({ x, y });
                return y;
              };
              return visibleReplay.map((ev, idx) => {
                if (ev.kind === 'ability' && ev.u !== undefined && ev.v !== undefined) {
                  const cx = clampPx(ev.u);
                  const cy = clampPx(ev.v);
                  const tx = clampPx(ev.u + (ev.du || 0));
                  const ty = clampPx(ev.v + (ev.dv || 0));
                  const col = CAT_COLORS[ev.category || 'other'] || '#38bdf8';
                  const ly = placeY(cx, cy - 13);
                  const txt = `${ev.player}: ${ev.ability} (${ev.t}s)`;
                  const pw = Math.max(76, txt.length * 5.6 + 10);
                  const px = Math.max(4, Math.min(SIZE - pw - 4, cx - pw / 2));
                  return (
                    <g key={`rep-a-${idx}`}>
                      <line x1={cx} y1={cy} x2={tx} y2={ty} stroke={col} strokeWidth="2.4" markerEnd="url(#arrowUtil)" />
                      <circle cx={cx} cy={cy} r="8" fill={col} fillOpacity="0.35" stroke={col} strokeWidth="2" />
                      <rect x={px} y={ly - 10} width={pw} height={15} rx="4" fill="rgba(7,12,21,0.88)" stroke={col} strokeOpacity="0.55" strokeWidth="0.9" />
                      <text x={px + pw / 2} y={ly} textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#e2e8f0">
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
                  const ly = placeY(kx, ky - 14);
                  const txt = `${ev.killer} [${ev.weapon?.toUpperCase()}] → ${ev.victim}`;
                  const pw = Math.max(100, txt.length * 5.9 + 12);
                  const px = Math.max(4, Math.min(SIZE - pw - 4, kx - pw / 2));
                  return (
                    <g key={`rep-k-${idx}`}>
                      <line x1={kx} y1={ky} x2={vx} y2={vy} stroke={isOp ? '#ef4444' : '#f59e0b'} strokeWidth={isOp ? 3 : 2} />
                      <circle cx={kx} cy={ky} r="7" fill={isOp ? '#ef4444' : '#22c55e'} stroke="#fff" strokeWidth="1.5" />
                      <text x={vx} y={vy + 4} textAnchor="middle" fontSize="13" fontWeight="900" fill="#ef4444">
                        ✕
                      </text>
                      <rect x={px} y={ly - 10} width={pw} height={15} rx="4" fill="rgba(24,10,12,0.92)" stroke={isOp ? '#ef4444' : '#f59e0b'} strokeWidth="1" />
                      <text x={px + pw / 2} y={ly} textAnchor="middle" fontSize="9.4" fontWeight="800" fill="#fef08a">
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
                      <circle cx={px} cy={py} r="14" fill="rgba(239,68,68,0.28)" stroke="#ef4444" strokeWidth="2.5" />
                      <text x={px} y={py + 4} textAnchor="middle" fontSize="10" fontWeight="900" fill="#fff">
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
            : 'Hover or click any spot to inspect sample size, cast timing & aim vector. Arrows show cast aim direction (never invented landing spots).'}
        </div>
      </div>
    </div>
  );
};
