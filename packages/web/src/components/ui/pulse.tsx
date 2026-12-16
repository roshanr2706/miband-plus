import type { ReactNode } from 'react';

/** Template colours as hex for SVG strokes. */
export const PULSE_HEX = {
  strain: '#1096ed',
  recoveryGreen: '#16e040',
  recoveryAmber: '#e5b800',
  recoveryRed: '#ff4d4d',
  sleepBlue: '#8baac4',
  sleepRem: '#9b6bff',
  stressAmber: '#e5b800',
  stressHigh: '#fb9129',
  neutral: '#7a828c',
} as const;

export function recoveryHex(zone: string | null | undefined): string {
  if (zone === 'green') return PULSE_HEX.recoveryGreen;
  if (zone === 'yellow') return PULSE_HEX.recoveryAmber;
  if (zone === 'red') return PULSE_HEX.recoveryRed;
  return PULSE_HEX.neutral;
}

export function recoveryTextCls(zone: string | null | undefined): string {
  if (zone === 'green') return 'text-recovery-green';
  if (zone === 'yellow') return 'text-recovery-amber';
  if (zone === 'red') return 'text-recovery-red';
  return 'text-on-variant';
}

/** Circular progress ring (template rings: track in surface-high, round cap). */
export function Ring({
  pct,
  color,
  stroke = 6.5,
  className = 'h-24 w-24',
  marker = false,
  children,
}: {
  pct: number | null;
  color: string;
  stroke?: number;
  className?: string;
  /** White end tick at the arc's tip (collage strain ring). */
  marker?: boolean;
  children?: ReactNode;
}) {
  const r = 50 - stroke / 2 - 1;
  const c = 2 * Math.PI * r;
  const p = pct == null || !Number.isFinite(pct) ? 0 : Math.max(0, Math.min(1, pct));
  return (
    <div className={`relative flex shrink-0 items-center justify-center ${className}`}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-surface-high"
        />
        {p > 0 && (
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - p)}
            className="pulse-sweep"
            style={{
              transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)',
              ['--sweep-from' as string]: c,
            }}
          />
        )}
        {marker && p > 0 && (
          <line
            x1={50 + Math.cos(2 * Math.PI * p) * (r - stroke / 2 + 1.2)}
            y1={50 + Math.sin(2 * Math.PI * p) * (r - stroke / 2 + 1.2)}
            x2={50 + Math.cos(2 * Math.PI * p) * (r + stroke / 2 - 1.2)}
            y2={50 + Math.sin(2 * Math.PI * p) * (r + stroke / 2 - 1.2)}
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children}
      </div>
    </div>
  );
}

/**
 * Stress gauge in the collage style: a 240° open arc with a glowing gradient (relaxed blue →
 * normal green → moderate amber → high orange), the filled part brighter than the dim rest,
 * a white marker that sweeps to the value on load, and scale labels at both ends.
 */
export function StressGauge({
  pct,
  min = '0',
  max = '100',
  children,
}: {
  pct: number | null;
  min?: string;
  max?: string;
  children?: ReactNode;
}) {
  const p = pct == null || !Number.isFinite(pct) ? null : Math.max(0, Math.min(1, pct));
  const cx = 60;
  const cy = 60;
  const r = 46;
  const sweep = 240;
  const startDeg = 150; // bottom-left, measured clockwise from +x in screen space
  const pt = (deg: number, rad = r) => {
    const a = (deg * Math.PI) / 180;
    return { x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad };
  };
  const start = pt(startDeg);
  const end = pt(startDeg + sweep);
  const arc = `M ${start.x} ${start.y} A ${r} ${r} 0 1 1 ${end.x} ${end.y}`;
  const len = (2 * Math.PI * r * sweep) / 360;
  const valueDeg = p == null ? null : startDeg + sweep * p;
  const inner = valueDeg == null ? null : pt(valueDeg, r - 8);
  const outer = valueDeg == null ? null : pt(valueDeg, r + 4);
  return (
    <div className="relative w-full max-w-[168px]">
      <svg viewBox="0 0 120 112" className="w-full overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id="pulse-stress-arc" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor={PULSE_HEX.sleepBlue} />
            <stop offset="38%" stopColor={PULSE_HEX.recoveryGreen} />
            <stop offset="72%" stopColor={PULSE_HEX.stressAmber} />
            <stop offset="100%" stopColor={PULSE_HEX.stressHigh} />
          </linearGradient>
          <filter id="pulse-stress-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.4" />
          </filter>
        </defs>
        <path
          d={arc}
          fill="none"
          stroke="url(#pulse-stress-arc)"
          strokeOpacity="0.38"
          strokeWidth="4"
          strokeLinecap="round"
        />
        {p != null && p > 0 && (
          <>
            <path
              d={arc}
              fill="none"
              stroke="url(#pulse-stress-arc)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={len}
              strokeDashoffset={len * (1 - p)}
              filter="url(#pulse-stress-glow)"
              opacity="0.7"
              className="pulse-sweep"
              style={{ ['--sweep-from' as string]: len }}
            />
            <path
              d={arc}
              fill="none"
              stroke="url(#pulse-stress-arc)"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={len}
              strokeDashoffset={len * (1 - p)}
              className="pulse-sweep"
              style={{ ['--sweep-from' as string]: len }}
            />
          </>
        )}
        {inner && outer && valueDeg != null && (
          <g
            className="pulse-needle"
            style={{ ['--needle-from' as string]: `${-sweep * (p ?? 0)}deg` }}
          >
            <line
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke="#ffffff"
              strokeWidth="5"
              strokeLinecap="round"
              opacity="0.35"
              filter="url(#pulse-stress-glow)"
            />
            <line
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </g>
        )}
        <text
          x={start.x}
          y={start.y + 14}
          textAnchor="middle"
          className="fill-on-variant font-mono"
          fontSize="8"
        >
          {min}
        </text>
        <text
          x={end.x}
          y={end.y + 14}
          textAnchor="middle"
          className="fill-on-variant font-mono"
          fontSize="8"
        >
          {max}
        </text>
      </svg>
      <div className="absolute inset-x-0 top-[30%] flex flex-col items-center">{children}</div>
    </div>
  );
}

/** Template card surface: surface-container-low, 16px radius, 16px padding, no border. */
export function Panel({
  children,
  className = '',
  as: Tag = 'article',
}: {
  children: ReactNode;
  className?: string;
  as?: 'article' | 'section' | 'div';
}) {
  return (
    <Tag className={`flex w-full flex-col gap-3 rounded-2xl bg-surface-low p-4 ${className}`}>
      {children}
    </Tag>
  );
}

export function PanelHeader({ title, right }: { title: ReactNode; right?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-2">
      <h2 className="font-label text-label-sm uppercase text-on-surface">{title}</h2>
      {right}
    </header>
  );
}

/** Labelled horizontal bar row (sleep stages, HR zones). */
export function StatBar({
  label,
  labelCls = 'text-on-variant',
  pct,
  value,
  color,
}: {
  label: ReactNode;
  labelCls?: string;
  pct: number;
  value: ReactNode;
  color: string;
}) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between font-mono text-mono-sm tabular-nums">
        <span className={`font-label text-label-sm uppercase ${labelCls}`}>
          {label} <strong className="text-on-surface">{Math.round(pct)}%</strong>
        </span>
        <span className="text-on-surface">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-high">
        <div className="h-full rounded-full" style={{ width: `${w}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

/** Minutes → template clock-style duration ("7:43"). */
export function formatHm(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return '—';
  const total = Math.max(0, Math.round(min));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
