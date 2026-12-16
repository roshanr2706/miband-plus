import { Check, ChevronDown, ChevronRight, Moon, Sunrise, TriangleAlert } from 'lucide-react';
import { memo, type ReactNode, useState } from 'react';
import { formatClockHmWithOffset } from '../../lib/format';
import { type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import {
  formatHm,
  Panel,
  PanelHeader,
  PULSE_HEX,
  recoveryHex,
  Ring,
} from '../ui/pulse';
import { localizeSportName, sportVisual, formatWorkoutTime } from '../workouts/workoutMeta';
import { TargetStrainCard } from './TargetStrainCard';
import type { TodaySubTab } from './TodaySubNav';

interface OverviewPanelProps {
  lang: Lang;
  data: DailyOverview | null;
  banners: ReactNode;
  onOpen: (sub: TodaySubTab) => void;
}

export function stressLevelCls(level: string | null | undefined): string {
  if (level === 'relaxed') return 'text-recovery-green';
  if (level === 'moderate') return 'text-stress-amber';
  if (level === 'high') return 'text-stress-high';
  return 'text-sleep-blue';
}

function RingLink({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} className="group flex flex-col items-center gap-2">
      {children}
      <span className="inline-flex items-center gap-1 font-label text-label-sm uppercase text-on-surface">
        {label}
        <ChevronRight className="h-3.5 w-3.5 text-on-variant" aria-hidden="true" />
      </span>
    </button>
  );
}

/** Today's activity row: coloured value chip, uppercase label, start/end times in mono. */
function ActivityRow({
  chipColor,
  icon,
  value,
  label,
  start,
  end,
}: {
  chipColor: string;
  icon: ReactNode;
  value: string;
  label: string;
  start: string;
  end: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-mid p-2">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="inline-flex min-w-[84px] items-center gap-2 rounded-md px-3 py-2 font-title text-title-md tabular-nums text-[#08090b]"
          style={{ backgroundColor: chipColor }}
        >
          {icon}
          <span>{value}</span>
        </span>
        <span className="truncate font-label text-label-lg uppercase text-on-surface">{label}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex flex-col items-end font-mono text-mono-sm tabular-nums text-on-variant">
          <span>{start}</span>
          <span>{end}</span>
        </div>
        <span
          className="h-7 w-1 rounded-full"
          style={{ backgroundColor: chipColor }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

export const OverviewPanel = memo(function OverviewPanel({
  lang,
  data,
  banners,
  onOpen,
}: OverviewPanelProps) {
  const t = useCopy(lang);
  const [outlookOpen, setOutlookOpen] = useState(false);

  const sleepScore = data?.sleep.score ?? null;
  const recScore = data?.recovery.score ?? null;
  const strainIdx = data ? data.strain.strainIndex : null;

  // Health monitor summary
  const hm = data?.healthMonitor;
  const evaluated = hm ? hm.signals.filter((s) => s.severity !== 'no_data') : [];
  const inRange = evaluated.filter((s) => s.severity === 'normal').length;
  const hmStatus = hm?.status ?? 'calibrating';
  const hmCls =
    hmStatus === 'alert'
      ? 'text-recovery-red'
      : hmStatus === 'watch'
        ? 'text-stress-amber'
        : hmStatus === 'normal'
          ? 'text-recovery-green'
          : 'text-on-variant';
  const hmText =
    hmStatus === 'alert'
      ? t.healthStatusAlert
      : hmStatus === 'watch'
        ? t.healthStatusWatch
        : hmStatus === 'normal'
          ? t.healthWithinRange
          : t.healthCalibratingShort;

  // Stress monitor summary
  const st = data?.stress && data.stress.sampleCount > 0 ? data.stress : null;
  const stressValue = st ? (st.latest ?? st.avg) : null;
  const stressLevelText =
    st?.level === 'relaxed'
      ? t.stressRelaxed
      : st?.level === 'moderate'
        ? t.stressModerate
        : st?.level === 'high'
          ? t.stressHigh
          : st?.level === 'normal'
            ? t.stressNormal
            : '—';

  // Today's activities: overnight sleep, naps, workouts
  const sleep = data?.sleep;
  const workouts = data?.workouts ?? [];

  return (
    <div className="flex flex-col gap-4">
      <section aria-label={t.subOverview} className="grid grid-cols-3 items-start gap-3">
        <RingLink label={t.sleep} onClick={() => onOpen('recovery')}>
          <Ring pct={sleepScore != null ? sleepScore / 100 : null} color={PULSE_HEX.sleepBlue}>
            <span className="font-headline text-headline-md tabular-nums text-on-surface">
              {sleepScore != null ? `${Math.round(sleepScore)}%` : '—'}
            </span>
          </Ring>
        </RingLink>
        <RingLink label={t.recovery} onClick={() => onOpen('recovery')}>
          <Ring
            pct={recScore != null ? recScore / 100 : null}
            color={recoveryHex(data?.recovery.zone)}
          >
            <span className="font-headline text-headline-md tabular-nums text-on-surface">
              {recScore != null ? `${Math.round(recScore)}%` : '—'}
            </span>
          </Ring>
        </RingLink>
        <RingLink label={t.strain} onClick={() => onOpen('strain')}>
          <Ring pct={strainIdx != null ? strainIdx / 21 : null} color={PULSE_HEX.strain}>
            <span className="font-headline text-headline-md tabular-nums text-on-surface">
              {strainIdx != null ? strainIdx.toFixed(1) : '—'}
            </span>
          </Ring>
        </RingLink>
      </section>

      <section className="grid grid-cols-2 items-stretch gap-3">
        <button
          type="button"
          onClick={() => onOpen('health')}
          className="flex h-full flex-col justify-between gap-3 rounded-2xl bg-surface-low p-4 text-left transition-colors hover:bg-surface-mid"
        >
          <span className="flex w-full items-start justify-between gap-1">
            <span className="font-label text-label-sm uppercase text-on-surface">
              {t.healthMonitorTitle}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-on-variant" aria-hidden="true" />
          </span>
          <span className="flex items-center gap-2">
            <span
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-surface-high ${hmCls}`}
            >
              {hmStatus === 'alert' || hmStatus === 'watch' ? (
                <TriangleAlert className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
              )}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className={`font-label text-label-sm uppercase ${hmCls}`}>{hmText}</span>
              <span className="font-body text-body-sm tabular-nums text-on-variant">
                {evaluated.length > 0
                  ? t.metricsInRange
                      .replace('{n}', String(inRange))
                      .replace('{total}', String(evaluated.length))
                  : '—'}
              </span>
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpen('strain')}
          className="flex h-full flex-col justify-between gap-3 rounded-2xl bg-surface-low p-4 text-left transition-colors hover:bg-surface-mid"
        >
          <span className="flex w-full items-start justify-between gap-1">
            <span className="font-label text-label-sm uppercase text-on-surface">
              {t.stressMonitor}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-on-variant" aria-hidden="true" />
          </span>
          <span className="flex items-center gap-2">
            <span
              className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md bg-surface-high px-1 font-mono text-mono-sm tabular-nums ${stressLevelCls(st?.level)}`}
            >
              {stressValue != null ? Math.round(stressValue) : '—'}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className={`font-label text-label-sm uppercase ${stressLevelCls(st?.level)}`}>
                {stressLevelText}
              </span>
              <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                {st ? `${t.stressHighTimeLabel} ${formatHm(st.highStressMin)}` : '—'}
              </span>
            </span>
          </span>
        </button>
      </section>

      {banners}

      <section aria-label={t.myDay} className="flex flex-col gap-3">
        <h2 className="font-headline text-headline-md text-on-surface">{t.myDay}</h2>
        {data?.targetStrain && (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              aria-expanded={outlookOpen}
              onClick={() => setOutlookOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-3 rounded-2xl bg-surface-low px-4 py-3 text-left transition-colors hover:bg-surface-mid"
            >
              <span className="flex items-center gap-3">
                <Sunrise className="h-5 w-5 text-on-variant" aria-hidden="true" />
                <span className="font-title text-title-md text-on-surface">{t.dailyOutlook}</span>
              </span>
              {outlookOpen ? (
                <ChevronDown className="h-5 w-5 text-on-variant" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-5 w-5 text-on-variant" aria-hidden="true" />
              )}
            </button>
            {outlookOpen && <TargetStrainCard lang={lang} target={data.targetStrain} />}
          </div>
        )}

        <Panel>
          <PanelHeader title={t.todaysActivities} />
          <div className="flex flex-col gap-2">
            {sleep && sleep.hasOvernight && sleep.bedtimeTs != null && sleep.wakeTimeTs != null && (
              <ActivityRow
                chipColor={PULSE_HEX.sleepBlue}
                icon={<Moon className="h-4 w-4" fill="currentColor" aria-hidden="true" />}
                value={formatHm(sleep.primaryDurationMin ?? sleep.durationMin)}
                label={t.sleep}
                start={formatClockHmWithOffset(sleep.bedtimeTs, sleep.tzOffsetMin)}
                end={formatClockHmWithOffset(sleep.wakeTimeTs, sleep.tzOffsetMin)}
              />
            )}
            {(sleep?.naps ?? []).map((nap) => (
              <ActivityRow
                key={`nap-${nap.startTime}`}
                chipColor={PULSE_HEX.sleepBlue}
                icon={<Moon className="h-4 w-4" aria-hidden="true" />}
                value={formatHm(nap.durationMin)}
                label={t.sleepNapLabel}
                start={formatClockHmWithOffset(nap.startTime, nap.tzOffsetMin)}
                end={formatClockHmWithOffset(nap.endTime, nap.tzOffsetMin)}
              />
            ))}
            {workouts.map((w) => {
              const { Icon } = sportVisual(w.sportKey, w.category);
              return (
                <ActivityRow
                  key={`w-${w.startTime}`}
                  chipColor={PULSE_HEX.strain}
                  icon={<Icon className="h-4 w-4" aria-hidden="true" />}
                  value={formatHm(w.durationSec / 60)}
                  label={localizeSportName(w.sportKey, w.category, lang)}
                  start={formatWorkoutTime(w.startTime, true, w.tzOffsetMin).timeText}
                  end={formatWorkoutTime(w.endTime, true, w.tzOffsetMin).timeText}
                />
              );
            })}
            {!(sleep?.hasOvernight && sleep.bedtimeTs != null) &&
              (sleep?.naps?.length ?? 0) === 0 &&
              workouts.length === 0 && (
                <p className="font-body text-body-sm text-on-variant">—</p>
              )}
          </div>
        </Panel>
      </section>
    </div>
  );
});
