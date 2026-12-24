import {
  memo,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { TrendPoint } from '../../lib/types';
import { recoveryZoneHex, recoveryZoneTextCls } from '../../lib/zones';
import {
  findNearestIndex,
  pointerToSvgX,
  TOOLTIP_PILL_CLS,
  tooltipStyleForRatio,
  useChartWidth,
  useDismissOutside,
} from './chartUtils';

interface RecoveryStrainChartProps {
  points: TrendPoint[];
  recoveryLabel?: string;
  strainLabel?: string;
}

export const RecoveryStrainChart = memo(function RecoveryStrainChart({
  points: rawPoints,
  recoveryLabel = 'Recovery',
  strainLabel = 'Strain',
}: RecoveryStrainChartProps) {
  // A day without heart rate has no strain to plot, so the line breaks instead of dropping to 0.
  const points = useMemo(
    () =>
      rawPoints.map((p) =>
        p.hasHrData === false
          ? { ...p, runningStrainPct: Number.NaN, runningStrainIndex: Number.NaN }
          : p,
      ),
    [rawPoints],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const suppressedTouchRef = useRef<{ x: number; y: number } | null>(null);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  useEffect(() => {
    setActiveIdx(null);
  }, [points]);
  useDismissOutside(containerRef, activeIdx !== null, () => setActiveIdx(null));

  const W = useChartWidth(containerRef, points.length > 0, 460);
  const H = 148;
  const padX = 36;
  const padR = 12;
  const padY = 14;

  const geometry = useMemo(() => {
    if (points.length === 0) return null;
    const barW = Math.max(3, Math.min(16, (W - padX - padR) / points.length - 2));
    const plotLeft = padX + barW / 2;
    const plotRight = W - padR - barW / 2;
    const toX = (idx: number) =>
      points.length <= 1 ? W / 2 : plotLeft + (idx / (points.length - 1)) * (plotRight - plotLeft);
    const toY = (pct: number) => {
      const safe = Number.isFinite(pct) ? pct : 0;
      return H - padY - (Math.max(0, Math.min(100, safe)) / 100) * (H - padY * 2);
    };

    let strainPath = '';
    points.forEach((p, idx) => {
      if (!Number.isFinite(p.runningStrainPct)) return;
      const prev = points[idx - 1];
      const at = `${toX(idx).toFixed(1)} ${toY(p.runningStrainPct).toFixed(1)}`;
      // Each stretch also draws to its own first point, so a lone day shows as a dot.
      strainPath +=
        strainPath === '' || !prev || !Number.isFinite(prev.runningStrainPct) ? `M ${at} L ${at} ` : `L ${at} `;
    });
    const allIndices = points.map((_, i) => i);

    return { barW, toX, toY, strainPath, allIndices };
  }, [points, W]);

  if (!geometry) {
    return (
      <div className="flex h-36 items-center justify-center text-xs text-zinc-500">—</div>
    );
  }

  const { barW, toX, toY, strainPath, allIndices } = geometry;
  const activePoint = activeIdx != null ? points[activeIdx] : null;
  const ax = activeIdx != null ? toX(activeIdx) : 0;
  const ay = activePoint ? toY(activePoint.runningStrainPct) : 0;

  function handlePointer(e: ReactPointerEvent<SVGSVGElement>, isTap = false) {
    if (!isTap && suppressedTouchRef.current) {
      const dx = Math.abs(e.clientX - suppressedTouchRef.current.x);
      const dy = Math.abs(e.clientY - suppressedTouchRef.current.y);
      if (dx < 6 && dy < 6) return;
      suppressedTouchRef.current = null;
    }
    const x = pointerToSvgX(e, W);
    const nextIdx = findNearestIndex(x, allIndices, toX);
    if (isTap && e.pointerType !== 'mouse' && activeIdx === nextIdx) {
      suppressedTouchRef.current = { x: e.clientX, y: e.clientY };
      setActiveIdx(null);
      return;
    }
    suppressedTouchRef.current = null;
    setActiveIdx(nextIdx);
  }

  return (
    <div ref={containerRef} data-no-swipe="true" data-no-ptr="true" className="relative pt-1">
      {activePoint && (
        <div className={TOOLTIP_PILL_CLS} style={tooltipStyleForRatio(ax / W)}>
          <span className="text-zinc-500 dark:text-zinc-400">{activePoint.date.slice(5)}</span>
          <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
          <span className={recoveryZoneTextCls(activePoint.recoveryZone)}>
            {recoveryLabel}{' '}
            {activePoint.recoveryScore != null && Number.isFinite(activePoint.recoveryScore)
              ? `${activePoint.recoveryScore}%`
              : '—'}
          </span>
          <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
          <span className="text-cyan-600 dark:text-cyan-400">
            {strainLabel} {Number.isFinite(activePoint.runningStrainPct) ? `${activePoint.runningStrainPct}%` : '—'}
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${W} ${H + 18}`}
        onPointerMove={(e) => handlePointer(e, false)}
        onPointerDown={(e) => handlePointer(e, true)}
        onPointerUp={() => {
          suppressedTouchRef.current = null;
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setActiveIdx(null);
        }}
        onPointerCancel={() => {
          suppressedTouchRef.current = null;
          setActiveIdx(null);
        }}
        className="block w-full cursor-crosshair touch-pan-y overflow-visible select-none"
      >
        {[0, 50, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={padX}
              y1={toY(tick)}
              x2={W - padR}
              y2={toY(tick)}
              stroke="var(--chart-grid)"
              strokeDasharray="3 4"
            />
            <text x={2} y={toY(tick) + 4} fill="var(--chart-axis)" fontSize="11">
              {tick}
            </text>
          </g>
        ))}
        {points.map((p, idx) => {
          if (p.recoveryScore == null || !Number.isFinite(p.recoveryScore)) return null;
          const y = toY(p.recoveryScore);
          const isActive = idx === activeIdx;
          return (
            <rect
              key={p.date}
              x={toX(idx) - barW / 2}
              y={y}
              width={barW}
              height={Math.max(2, H - padY - y)}
              rx="2.5"
              fill={recoveryZoneHex(p.recoveryZone)}
              opacity={isActive ? 0.9 : 0.6}
            />
          );
        })}
        {strainPath && (
          <path d={strainPath} fill="none" stroke="#1096ed" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {/* Short ranges (collage): node on every strain point, values above nodes and bars. */}
        {points.length > 1 &&
          points.length <= 10 &&
          points.map((p, idx) => (
            <g key={`n-${p.date}`} className="pointer-events-none">
              {Number.isFinite(p.runningStrainPct) && (
                <>
                  <circle
                    cx={toX(idx)}
                    cy={toY(p.runningStrainPct)}
                    r="3.4"
                    fill="var(--s-low)"
                    stroke="#1096ed"
                    strokeWidth="2"
                  />
                  <text
                    x={toX(idx)}
                    y={toY(p.runningStrainPct) - 7}
                    textAnchor="middle"
                    fill="#1096ed"
                    fontSize="10"
                    className="font-mono"
                  >
                    {p.runningStrainIndex != null && Number.isFinite(p.runningStrainIndex)
                      ? p.runningStrainIndex.toFixed(1)
                      : ''}
                  </text>
                </>
              )}
              {p.recoveryScore != null && Number.isFinite(p.recoveryScore) && (
                <text
                  x={toX(idx)}
                  y={H - padY - 4}
                  textAnchor="middle"
                  fill="var(--s-on)"
                  fontSize="9"
                  className="font-mono"
                >
                  {Math.round(p.recoveryScore)}
                </text>
              )}
            </g>
          ))}
        {points.length === 1 && Number.isFinite(points[0].runningStrainPct) && (
          <circle cx={toX(0)} cy={toY(points[0].runningStrainPct)} r="3.5" fill="#1096ed" />
        )}
        {activePoint && (
          <g className="pointer-events-none">
            <line
              x1={ax}
              y1={padY}
              x2={ax}
              y2={H - padY}
              stroke="#1096ed"
              strokeOpacity="0.45"
              strokeDasharray="3 3"
            />
            {Number.isFinite(activePoint.runningStrainPct) && (
              <>
                <circle cx={ax} cy={ay} r="8" fill="#1096ed" fillOpacity="0.22" />
                <circle cx={ax} cy={ay} r="4" fill="#1096ed" stroke="var(--app-bar-bg)" strokeWidth="2" />
              </>
            )}
          </g>
        )}
        <text x={padX} y={H + 14} fill="var(--chart-axis)" fontSize="11">
          {points[0]?.date.slice(5)}
        </text>
        {points.length >= 2 && (
          <text x={W - padR} y={H + 14} fill="var(--chart-axis)" fontSize="11" textAnchor="end">
            {points[points.length - 1]?.date.slice(5)}
          </text>
        )}
      </svg>
    </div>
  );
});
