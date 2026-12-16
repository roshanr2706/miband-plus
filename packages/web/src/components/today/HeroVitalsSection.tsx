import { ChevronRight } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { formatMinutes, type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import { recoveryZoneHex } from '../../lib/zones';
import { InfoTip } from '../InfoTip';

interface HeroVitalsSectionProps {
  lang: Lang;
  data: DailyOverview | null;
  loading: boolean;
}

const STRAIN_HEX = '#1096ed';
const SLEEP_HEX = '#8baac4';

function scrollToSection(id: string) {
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function RecoveryRing({ value, color }: { value: number | null; color: string }) {
  const size = 200;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const hasValue = value != null && Number.isFinite(value);
  const pct = hasValue ? Math.max(0, Math.min(1, value / 100)) : 0;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" aria-hidden="true">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--gauge-track)"
        strokeWidth={stroke}
      />
      {pct > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - pct)}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      )}
    </svg>
  );
}

/** One of the two secondary scores (strain, sleep) under the recovery ring. */
function ScoreLine({
  label,
  value,
  detail,
  pct,
  color,
  onClick,
}: {
  label: string;
  value: string;
  detail?: string;
  pct: number | null;
  color: string;
  onClick: () => void;
}) {
  const width = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full flex-col gap-2 py-3 text-left"
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="section-title">{label}</span>
        <span className="flex items-baseline gap-1.5">
          <span className="num text-[26px] font-semibold leading-none text-zinc-900 dark:text-zinc-50">
            {value}
          </span>
          <ChevronRight className="h-3.5 w-3.5 self-center text-zinc-400 transition-transform group-hover:translate-x-0.5 dark:text-zinc-600" />
        </span>
      </span>
      <span className="block h-1 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        <span
          className="block h-full rounded-full"
          style={{ width: `${width}%`, backgroundColor: color, transition: 'width 600ms ease-out' }}
        />
      </span>
      {detail && (
        <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">{detail}</span>
      )}
    </button>
  );
}

/** A cell of the 2×2 vitals grid. */
function VitalCell({
  label,
  tip,
  value,
  unit,
  children,
  className = '',
}: {
  label: string;
  tip?: ReactNode;
  value: string;
  unit?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col justify-between gap-2 p-4 ${className}`}>
      <div className="flex items-center gap-1">
        <span className="section-title">{label}</span>
        {tip}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span className="num text-[30px] font-semibold leading-none text-zinc-900 dark:text-zinc-50">
          {value}
        </span>
        {unit && <span className="text-xs text-zinc-500 dark:text-zinc-400">{unit}</span>}
      </div>
      <div className="min-h-[16px] text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
        {children}
      </div>
    </div>
  );
}

export const HeroVitalsSection = memo(function HeroVitalsSection({
  lang,
  data,
  loading,
}: HeroVitalsSectionProps) {
  const t = useCopy(lang);
  const stepGoal = data?.stepGoal && data.stepGoal > 0 ? data.stepGoal : 8000;

  const recoveryColor = data ? recoveryZoneHex(data.recovery.zone) : '#40464e';

  const zoneTextCls =
    data?.recovery.zone === 'green'
      ? 'text-emerald-600 dark:text-emerald-400'
      : data?.recovery.zone === 'yellow'
        ? 'text-amber-600 dark:text-amber-400'
        : data?.recovery.zone === 'red'
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-zinc-500 dark:text-zinc-400';

  const zoneText = !data
    ? '—'
    : data.recovery.zone === 'green'
      ? t.zoneGreen
      : data.recovery.zone === 'yellow'
        ? t.zoneYellow
        : data.recovery.zone === 'red'
          ? t.zoneRed
          : data.recovery.zone === 'pending'
            ? t.zonePending
            : t.zoneCalibrating;

  const recoveryScore = data?.recovery.score ?? null;
  const hasRecovery = recoveryScore != null && Number.isFinite(recoveryScore);

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      {/* Recovery leads; strain and sleep sit underneath as two smaller lines */}
      <section
        aria-label={t.recovery}
        className="rounded-2xl bg-white px-5 pb-2 pt-6 dark:bg-zinc-900 md:px-6 lg:col-span-7"
      >
        <button
          type="button"
          onClick={() => scrollToSection('today-recovery')}
          className="mx-auto flex w-full flex-col items-center"
        >
          <div className="relative aspect-square w-full max-w-[200px]">
            <RecoveryRing value={recoveryScore} color={recoveryColor} />
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="section-title">{t.recovery}</span>
              <span className="num mt-1 text-[64px] font-semibold leading-none text-zinc-900 dark:text-zinc-50">
                {hasRecovery ? Math.round(recoveryScore) : '—'}
                {hasRecovery && (
                  <span className="ml-0.5 align-top text-2xl text-zinc-500 dark:text-zinc-400">
                    %
                  </span>
                )}
              </span>
              {hasRecovery && data?.recovery.calibrating && (
                <span className="mt-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {t.calibratingShort}
                </span>
              )}
            </div>
          </div>
          <span className={`mt-4 text-center text-sm font-semibold ${zoneTextCls}`}>
            {loading && !data ? '...' : zoneText}
          </span>
        </button>

        <div className="mt-4 grid grid-cols-2 gap-5 border-t border-zinc-200 dark:border-zinc-800">
          <ScoreLine
            label={t.strain}
            value={data ? data.strain.strainIndex.toFixed(1) : '—'}
            detail={data ? `/ 21 · ${Math.round(data.strain.strainPct)}%` : undefined}
            pct={data ? data.strain.strainPct : null}
            color={STRAIN_HEX}
            onClick={() => scrollToSection('today-strain')}
          />
          <ScoreLine
            label={t.sleep}
            value={data?.sleep.score != null ? `${Math.round(data.sleep.score)}%` : '—'}
            detail={
              data && data.sleep.durationMin > 0 ? formatMinutes(data.sleep.durationMin) : undefined
            }
            pct={data?.sleep.score ?? null}
            color={SLEEP_HEX}
            onClick={() => scrollToSection('today-sleep')}
          />
        </div>
      </section>

      {/* Vitals: one surface, hairline dividers instead of four floating cards */}
      <div
        data-vitals-grid="true"
        className="grid grid-cols-2 overflow-hidden rounded-2xl bg-white dark:bg-zinc-900 md:grid-cols-4 lg:col-span-5 lg:grid-cols-2"
      >
        <VitalCell
          className="border-b border-r border-zinc-200 dark:border-zinc-800 md:border-b-0 lg:border-b"
          label={t.hrv}
          tip={<InfoTip text={t.tipHrv} align="left" />}
          value={data?.hrvMs != null ? String(data.hrvMs) : '—'}
          unit={data?.hrvMs != null ? 'ms' : undefined}
        >
          {data?.recovery.hrvDeltaPct != null ? (
            <span>
              <span
                className={
                  data.recovery.hrvDeltaPct >= 0
                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                    : 'font-medium text-rose-600 dark:text-rose-400'
                }
              >
                {data.recovery.hrvDeltaPct >= 0 ? '+' : ''}
                {data.recovery.hrvDeltaPct}%
              </span>{' '}
              · {t.baseline}{' '}
              <span className="whitespace-nowrap">{data.recovery.hrvBaseline?.mean} ms</span>
            </span>
          ) : (
            <span>—</span>
          )}
        </VitalCell>

        <VitalCell
          className="border-b border-zinc-200 dark:border-zinc-800 md:border-b-0 md:border-r lg:border-b lg:border-r-0"
          label={t.rhr}
          tip={<InfoTip text={t.tipRhr} align="right" />}
          value={data?.restingHrBpm != null ? String(data.restingHrBpm) : '—'}
          unit={data?.restingHrBpm != null ? 'bpm' : undefined}
        >
          {data?.recovery.rhrDeltaBpm != null ? (
            <span>
              <span
                className={
                  data.recovery.rhrDeltaBpm <= 0
                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                    : 'font-medium text-amber-600 dark:text-amber-400'
                }
              >
                {data.recovery.rhrDeltaBpm > 0 ? '+' : ''}
                {data.recovery.rhrDeltaBpm} bpm
              </span>{' '}
              · {t.baseline}{' '}
              <span className="whitespace-nowrap">{data.recovery.rhrBaseline?.mean} bpm</span>
            </span>
          ) : (
            <span>—</span>
          )}
        </VitalCell>

        <VitalCell
          className="border-r border-zinc-200 dark:border-zinc-800"
          label={t.spo2}
          value={data?.spo2Avg != null ? String(data.spo2Avg) : '—'}
          unit={data?.spo2Avg != null ? '%' : undefined}
        >
          {data?.spo2Avg == null ? (
            <span>—</span>
          ) : data.spo2Avg >= 95 ? (
            <span>{t.spo2NormalNote}</span>
          ) : (
            <span className="font-medium text-amber-600 dark:text-amber-400">
              {t.spo2LowNote}
            </span>
          )}
        </VitalCell>

        <VitalCell
          label={t.steps}
          value={data ? data.steps.toLocaleString() : '—'}
          unit={data ? `/ ${stepGoal.toLocaleString()}` : undefined}
        >
          {data ? (
            <>
              <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className={`h-full rounded-full ${
                    data.steps >= stepGoal ? 'bg-emerald-500' : 'bg-zinc-500 dark:bg-zinc-400'
                  }`}
                  style={{ width: `${Math.min(100, (data.steps / stepGoal) * 100)}%` }}
                />
              </div>
              <div className="mt-1.5">
                {data.steps >= stepGoal ? (
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {t.stepGoalReached} · {Math.round((data.steps / stepGoal) * 100)}%
                  </span>
                ) : (
                  <span>
                    {Math.round((data.steps / stepGoal) * 100)}% ·{' '}
                    {t.stepGoalRemaining.replace('{n}', (stepGoal - data.steps).toLocaleString())}
                  </span>
                )}
              </div>
            </>
          ) : (
            <span>—</span>
          )}
        </VitalCell>
      </div>
    </div>
  );
});
