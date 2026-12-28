import { Flame, Footprints, HeartPulse } from 'lucide-react';
import { copy, Lang } from '../lib/i18n';
import { CardioFitnessRating, TrainingLoadStatus, TrendsResponse } from '../lib/types';
import { CaloriesTrendChart } from './charts/CaloriesTrendChart';
import { DayRangeToggle } from './ui';
import { type ActivityLabelChoice, DetectedActivitiesCard } from './DetectedActivitiesCard';
import type { PulseApiClient } from '../lib/api';
import { BodyAgeCard } from './BodyAgeCard';
import { WorkoutsCard } from './WorkoutsCard';
import { BaselineLineChart } from './charts/BaselineLineChart';
import { FitnessTrendChart } from './charts/FitnessTrendChart';
import { LongRunWarning } from './LongRunWarning';
import { StrengthCard } from './strength/StrengthCard';
import { CardStack } from './ui/CardStack';
import { formatNumber } from '../lib/format';

interface ActivityViewProps {
  lang: Lang;
  trends: TrendsResponse | null;
  days: number;
  loading?: boolean;
  onChangeDays: (days: number) => void;
  onSaveActivityLabel?: (choice: ActivityLabelChoice) => Promise<void>;
  /** Enables the cards that load their own data (strength log, body age). */
  api?: PulseApiClient | null;
  /** Called after the strength log changed. */
  onStrengthChanged?: () => Promise<void>;
}

export function ActivityView({
  lang,
  trends,
  days,
  loading = false,
  onChangeDays,
  onSaveActivityLabel,
  api,
  onStrengthChanged,
}: ActivityViewProps) {
  const t = copy[lang];
  const load = trends?.trainingLoad;
  const fitness = trends?.cardioFitness;
  const walking = trends?.walkingHr;

  const ratingBadgeMap: Record<CardioFitnessRating, { label: string; cls: string }> = {
    superior: {
      label: t.ratingSuperior,
      cls: 'text-emerald-700 dark:text-emerald-300',
    },
    excellent: {
      label: t.ratingExcellent,
      cls: 'text-emerald-700 dark:text-emerald-400',
    },
    good: {
      label: t.ratingGood,
      cls: 'text-cyan-700 dark:text-cyan-300',
    },
    fair: {
      label: t.ratingFair,
      cls: 'text-amber-700 dark:text-amber-300',
    },
    poor: {
      label: t.ratingPoor,
      cls: 'text-rose-700 dark:text-rose-300',
    },
  };

  const wornDays = load?.wornDays ?? load?.activeSpanDays ?? 0;
  const hasFullBaseButLowWeek = wornDays >= 14 && load?.status === 'calibrating';

  const loadBadgeMap: Record<TrainingLoadStatus, { label: string; cls: string }> = {
    calibrating: {
      label: hasFullBaseButLowWeek
        ? t.loadStatusWeeklyNeeded
        : wornDays > 0
          ? `${t.loadStatusCalibrating} · ${Math.min(wornDays, 14)}/14${t.daysShortUnit}`
          : t.loadStatusCalibrating,
      cls: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    },
    undertraining: {
      label: t.loadStatusUndertraining,
      cls: 'text-cyan-700 dark:text-cyan-300',
    },
    maintaining: {
      label: t.loadStatusMaintaining,
      cls: 'text-emerald-700 dark:text-emerald-300',
    },
    productive: {
      label: t.loadStatusProductive,
      cls: 'text-emerald-700 dark:text-emerald-400',
    },
    overreaching: {
      label: t.loadStatusOverreaching,
      cls: 'text-amber-700 dark:text-amber-300',
    },
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-headline text-headline-md text-on-surface">{t.activityTitle}</h2>
        <DayRangeToggle days={days} onChangeDays={onChangeDays} />
      </div>

      <CardStack
        pageKey="activity"
        lang={lang}
        className={`grid grid-cols-1 gap-4 transition-opacity duration-200 lg:grid-cols-2 ${loading && trends ? 'opacity-65' : ''}`}
        items={[
          {
            id: 'load',
            label: t.trainingLoadTitle,
            node: load ? (
              <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="section-title flex items-center gap-1.5">
                    <Flame className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                    <span>{t.trainingLoadTitle}</span>
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${(loadBadgeMap[load.status] ?? loadBadgeMap.calibrating).cls}`}
                  >
                    {(loadBadgeMap[load.status] ?? loadBadgeMap.calibrating).label}
                  </span>
                </div>

                <div className="mt-3.5 grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="flex min-w-0 flex-col justify-between rounded-xl bg-zinc-100/90 p-2.5 dark:bg-zinc-950/75 sm:p-3.5">
                    <div className="flex items-center gap-1 text-[10px] font-medium leading-4 text-zinc-500 dark:text-zinc-400 sm:text-[11px]">
                      <span className="truncate">{t.acute7dLabel}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-baseline gap-1 tabular-nums">
                      <span className="text-base font-bold leading-none text-cyan-600 dark:text-cyan-400 sm:text-2xl">
                        {load.acuteTrimp7d}
                      </span>
                      <span className="whitespace-nowrap text-[10px] font-medium text-zinc-500">
                        {t.loadUnit}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[10px] leading-tight text-zinc-500">
                      {t.acute7dSub}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-col justify-between rounded-xl bg-zinc-100/90 p-2.5 dark:bg-zinc-950/75 sm:p-3.5">
                    <div className="flex items-center gap-1 text-[10px] font-medium leading-4 text-zinc-500 dark:text-zinc-400 sm:text-[11px]">
                      <span className="truncate">{t.chronic28dLabel}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-baseline gap-1 tabular-nums">
                      <span className="text-base font-bold leading-none text-zinc-900 dark:text-zinc-100 sm:text-2xl">
                        {load.chronicTrimp28d}
                      </span>
                      <span className="whitespace-nowrap text-[10px] font-medium text-zinc-500">
                        {t.loadUnit}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[10px] leading-tight text-zinc-500">
                      {t.chronic28dSub}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-col justify-between rounded-xl bg-zinc-100/90 p-2.5 dark:bg-zinc-950/75 sm:p-3.5">
                    <div className="flex items-center gap-1 text-[10px] font-medium leading-4 text-zinc-500 dark:text-zinc-400 sm:text-[11px]">
                      <span className="truncate">{t.acwrLabel}</span>
                    </div>
                    <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                      <span
                        className={`text-base font-bold leading-none sm:text-2xl ${
                          load.status === 'overreaching'
                            ? 'text-amber-600 dark:text-amber-400'
                            : load.status === 'undertraining'
                              ? 'text-sky-600 dark:text-sky-400'
                              : load.status === 'calibrating'
                                ? 'text-zinc-600 dark:text-zinc-300'
                                : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {load.acwr != null ? `${load.acwr.toFixed(2)}×` : '—'}
                      </span>
                    </div>
                    <div className="mt-1.5 text-[10px] leading-tight text-zinc-500">
                      {t.acwrSweetSpot}
                    </div>
                  </div>
                </div>

                <div className="mt-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1 text-zinc-600 dark:text-zinc-300">
                      <span>{t.weeklyAerobicLabel}</span>
                    </span>
                    <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {load.weeklyAerobicMin} / {load.weeklyAerobicGoalMin} {t.weeklyAerobicUnit}
                      <span className="ml-1.5 hidden text-[11px] font-normal text-zinc-500 sm:inline">
                        ({t.weeklyAerobicGoal})
                      </span>
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-500 transition-all duration-500 dark:from-cyan-400 dark:to-emerald-400"
                      style={{
                        width: `${
                          load.weeklyAerobicGoalMin > 0
                            ? Math.min(
                                100,
                                Math.max(
                                  0,
                                  Math.round(
                                    (load.weeklyAerobicMin / load.weeklyAerobicGoalMin) * 100,
                                  ),
                                ),
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
                {load.longRun && (
                  <div className="mt-3 flex items-baseline justify-between gap-2 text-xs">
                    <span className="text-zinc-600 dark:text-zinc-300">{t.longRunLimitLabel}</span>
                    <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {(load.longRun.limitM / 1000).toFixed(1)} km
                    </span>
                  </div>
                )}
                {load.longRun?.over && <LongRunWarning lang={lang} over={load.longRun.over} />}
              </div>
            ) : null,
          },
          {
            id: 'strength',
            label: t.strengthTitle,
            wide: true,
            node: api ? (
              <StrengthCard
                lang={lang}
                api={api}
                refreshKey={`${trends?.points.at(-1)?.date ?? ''}:${trends?.workouts[0]?.startTime ?? ''}`}
                onChanged={onStrengthChanged}
              />
            ) : null,
          },
          {
            id: 'fitness',
            label: t.cardioFitnessTitle,
            node: fitness ? (
              <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5 lg:col-span-2">
                <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
                  <h3 className="section-title flex items-center gap-1.5">
                    <HeartPulse className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{t.cardioFitnessTitle}</span>
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {(fitness.method === 'running_calibrated' ||
                      fitness.method === 'walking_calibrated') && (
                      <span className="rounded-full bg-surface-high px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                        {fitness.method === 'running_calibrated'
                          ? `${t.methodRunningCalibrated} · ${t.estimatedBadge}`
                          : `${t.methodWalkingCalibrated} · ${fitness.roughEstimate ? t.roughEstimate : t.estimatedBadge}`}
                      </span>
                    )}
                    {fitness.rating && ratingBadgeMap[fitness.rating] && (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${ratingBadgeMap[fitness.rating].cls}`}
                      >
                        {ratingBadgeMap[fitness.rating].label}
                      </span>
                    )}
                  </div>
                </div>

                {fitness.vo2Max == null || (fitness.fitnessAge == null && !fitness.roughEstimate) ? (
                  <div className="mt-3 flex items-start gap-2.5 rounded-xl bg-zinc-100/90 p-3.5 dark:bg-zinc-950/75">
                    <Footprints className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                        {t.cardioFitnessUncalibratedTitle}
                      </p>
                      <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                        {t.cardioFitnessCalibrating}
                      </p>
                      {fitness.normRange && (
                        <p className="pt-0.5 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          {t.vo2NormRangeLabel} ({fitness.actualAge} {t.yearsUnit}):{' '}
                          {fitness.normRange.goodMin.toFixed(1)}–
                          {fitness.normRange.excellentMin.toFixed(1)} mL/kg/min
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:gap-3">
                      <div className="flex flex-col rounded-xl bg-zinc-100/90 p-3 dark:bg-zinc-950/75 sm:p-3.5">
                        <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {t.vo2MaxLabel}
                        </div>
                        <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                          <span className="num text-[32px] font-semibold leading-none text-emerald-600 dark:text-emerald-400">
                            {fitness.vo2Max.toFixed(1)}
                          </span>
                          <span className="text-[11px] font-medium text-zinc-500">mL/kg/min</span>
                        </div>
                        {fitness.normRange && (
                          <div className="mt-1.5 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {t.vo2NormRangeLabel}:{' '}
                            <span className="whitespace-nowrap">
                              {fitness.normRange.goodMin.toFixed(1)}–
                              {fitness.normRange.excellentMin.toFixed(1)}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col rounded-xl bg-zinc-100/90 p-3 dark:bg-zinc-950/75 sm:p-3.5">
                        <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {t.fitnessAgeLabel}
                        </div>
                        <div className="mt-2 flex flex-wrap items-baseline gap-2 tabular-nums">
                          {fitness.fitnessAge != null ? (
                            <span className="num text-[32px] font-semibold leading-none text-zinc-900 dark:text-zinc-100">
                              {fitness.fitnessAge}
                              <span className="ml-1 text-xs font-medium text-zinc-500">
                                {t.yearsUnit}
                              </span>
                            </span>
                          ) : (
                            <span className="text-xs text-zinc-500 dark:text-zinc-400">
                              {t.fitnessAgeNeedsRun}
                            </span>
                          )}
                          {fitness.ageDelta != null && (
                            <span
                              className={`text-[11px] font-medium ${
                                fitness.ageDelta <= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {fitness.ageDelta < 0
                                ? t.youngerBy.replace('{n}', String(Math.abs(fitness.ageDelta)))
                                : fitness.ageDelta > 0
                                  ? t.olderBy.replace('{n}', String(fitness.ageDelta))
                                  : t.sameAsActualAge}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {fitness.normRange &&
                      !fitness.roughEstimate &&
                      (() => {
                        const nr = fitness.normRange;
                        const rawScaleMin =
                          Math.round((nr.fairMin - (nr.goodMin - nr.fairMin)) * 10) / 10;
                        const scaleMin = Math.max(
                          8,
                          Math.min(
                            rawScaleMin,
                            Math.max(8, Math.round((nr.fairMin - 2) * 10) / 10),
                          ),
                        );
                        const scaleMax =
                          Math.round((nr.superiorMin + (nr.superiorMin - nr.excellentMin)) * 10) /
                          10;
                        const span = Math.max(1, scaleMax - scaleMin);
                        const pct = (v: number) =>
                          Math.max(0, Math.min(100, ((v - scaleMin) / span) * 100));
                        const markerPct = Math.max(2, Math.min(98, pct(fitness.vo2Max!)));
                        const segs = [
                          { from: scaleMin, to: nr.fairMin, cls: 'bg-rose-500/75' },
                          { from: nr.fairMin, to: nr.goodMin, cls: 'bg-amber-400/80' },
                          { from: nr.goodMin, to: nr.excellentMin, cls: 'bg-cyan-500/80' },
                          { from: nr.excellentMin, to: nr.superiorMin, cls: 'bg-teal-500/85' },
                          { from: nr.superiorMin, to: scaleMax, cls: 'bg-emerald-400' },
                        ];
                        const ticks = [nr.fairMin, nr.goodMin, nr.excellentMin, nr.superiorMin];

                        return (
                          <div className="mt-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                              <span>
                                {t.vo2ScaleCaption.replace('{age}', String(fitness.actualAge))}
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="flex items-center gap-1">
                                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500/75" />
                                  {t.ratingPoor}
                                </span>
                                <span className="flex items-center gap-1">
                                  <span className="h-1.5 w-1.5 rounded-full bg-cyan-500/80" />
                                  {t.ratingGood}
                                </span>
                                <span className="flex items-center gap-1">
                                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                                  {t.ratingSuperior}
                                </span>
                              </div>
                            </div>

                            <div className="relative mt-2 h-2 w-full">
                              <div className="flex h-full w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                                {segs.map((s, idx) => (
                                  <div
                                    key={idx}
                                    className={s.cls}
                                    style={{ width: `${((s.to - s.from) / span) * 100}%` }}
                                  />
                                ))}
                              </div>
                              <div
                                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-zinc-900 shadow dark:border-zinc-950 dark:bg-white"
                                style={{ left: `${markerPct}%` }}
                              />
                            </div>

                            <div className="relative mt-1.5 h-3.5 text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
                              {ticks.map((v) => (
                                <span
                                  key={v}
                                  className="absolute -translate-x-1/2"
                                  style={{ left: `${pct(v)}%` }}
                                >
                                  {v.toFixed(1)}
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    {trends?.fitnessTrend && (
                      <FitnessTrendChart lang={lang} trend={trends.fitnessTrend} />
                    )}
                  </>
                )}
              </div>
            ) : null,
          },
          {
            id: 'walking',
            label: t.walkingHrTitle,
            node:
              walking && walking.weeks.length >= 2 ? (
                <div className="rounded-2xl bg-surface-low p-4 md:p-5 lg:col-span-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="section-title">{t.walkingHrTitle}</h3>
                    <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {t.walkingHrPace.replace('{n}', String(walking.cadence))}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">
                      {walking.weeks[walking.weeks.length - 1].bpm}
                      <span className="ml-1 text-xs font-medium text-zinc-500">bpm</span>
                    </span>
                    {walking.changeBpm != null && walking.changeBpm !== 0 && (
                      <span
                        className={`text-xs font-medium ${walking.changeBpm < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}
                      >
                        {walking.changeBpm > 0 ? '+' : '−'}
                        {Math.abs(walking.changeBpm)} bpm
                      </span>
                    )}
                  </div>
                  <div className="mt-2">
                    <BaselineLineChart
                      points={walking.weeks.map((w) => ({ date: w.weekEnd, value: w.bpm }))}
                      mean={null}
                      std={null}
                      color="#10b981"
                      unit="bpm"
                    />
                  </div>
                </div>
              ) : null,
          },
          {
            id: 'calories',
            label: t.caloriesTrendTitle,
            wide: true,
            node: (
              <>
                <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5 lg:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="section-title flex items-center gap-1.5">
                      <Flame className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                      <span>{t.caloriesTrendTitle}</span>
                    </h3>
                    {Number.isFinite(trends?.avgActiveCalories) && (
                      <span className="shrink-0 text-[11px] font-medium tabular-nums text-amber-600 dark:text-amber-400">
                        {t.avgDailyActiveLabel}{' '}
                        {formatNumber(trends!.avgActiveCalories as number)} kcal
                        {Number.isFinite(trends?.avgTotalCalories) && (
                          <span className="ml-1.5 text-zinc-500 dark:text-zinc-400">
                            · {t.estTotalShort} ≈{' '}
                            {formatNumber(trends!.avgTotalCalories as number)}{' '}
                            kcal
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <CaloriesTrendChart
                      points={trends?.points ?? []}
                      avgActiveCalories={trends?.avgActiveCalories ?? null}
                      activeLabel={t.activeCaloriesLabel}
                      totalLabel={t.estTotalShort}
                    />
                  </div>
                </div>
              </>
            ),
          },
          {
            id: 'workouts',
            label: t.workoutsTitle,
            wide: true,
            node: (
              <>
                <WorkoutsCard
                  lang={lang}
                  workouts={trends?.workouts ?? []}
                  days={days}
                  loading={loading || trends === null}
                />
              </>
            ),
          },
          {
            id: 'detected',
            label: t.detectedActivitiesTitle,
            wide: true,
            node: (
              <DetectedActivitiesCard
                lang={lang}
                activities={[...(trends?.detectedActivities ?? [])].reverse()}
                onSaveLabel={onSaveActivityLabel}
                showDate
              />
            ),
          },
          {
            id: 'bodyAge',
            label: t.bodyAgeTitle,
            node: api ? (
              <BodyAgeCard lang={lang} api={api} refreshKey={String(trends?.points.at(-1)?.date ?? '')} />
            ) : null,
          },
        ]}
      />
    </div>
  );
}
