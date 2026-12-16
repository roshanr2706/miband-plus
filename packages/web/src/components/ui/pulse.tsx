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
  children,
}: {
  pct: number | null;
  color: string;
  stroke?: number;
  className?: string;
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
            style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children}
      </div>
    </div>
  );
}

/** Semicircle gauge with a green → amber → orange arc and a needle tick (stress monitor). */
export function SemiGauge({ pct, children }: { pct: number | null; children?: ReactNode }) {
  const p = pct == null || !Number.isFinite(pct) ? null : Math.max(0, Math.min(1, pct));
  const angle = p == null ? null : Math.PI * (1 - p);
  const cx = 60;
  const cy = 58;
  const r = 46;
  const tick =
    angle == null
      ? null
      : {
          x1: cx + Math.cos(angle) * (r - 9),
          y1: cy - Math.sin(angle) * (r - 9),
          x2: cx + Math.cos(angle) * (r + 7),
          y2: cy - Math.sin(angle) * (r + 7),
        };
  return (
    <div className="relative w-full max-w-[150px]">
      <svg viewBox="0 0 120 66" className="w-full" aria-hidden="true">
        <defs>
          <linearGradient id="pulse-stress-arc" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor={PULSE_HEX.recoveryGreen} />
            <stop offset="55%" stopColor={PULSE_HEX.stressAmber} />
            <stop offset="100%" stopColor={PULSE_HEX.stressHigh} />
          </linearGradient>
        </defs>
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="url(#pulse-stress-arc)"
          strokeWidth="7"
          strokeLinecap="round"
        />
        {tick && (
          <line
            {...tick}
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            className="text-on-surface"
          />
        )}
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center">{children}</div>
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
