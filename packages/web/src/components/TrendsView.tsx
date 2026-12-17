import { useMemo } from 'react';
import { Brain } from 'lucide-react';
import { copy, Lang } from '../lib/i18n';
import { TrendsResponse } from '../lib/types';
import { BaselineLineChart } from './charts/BaselineLineChart';
import { RecoveryStrainChart } from './charts/RecoveryStrainChart';
import { StressTrendChart } from './charts/StressTrendChart';
import { MetricComparisonCard } from './MetricComparisonCard';
import { DayRangeToggle } from './ui';
import { TrendsHighlights } from './trends/TrendsHighlights';
import { CardStack } from './ui/CardStack';

interface TrendsViewProps {
  lang: Lang;
  trends: TrendsResponse | null;
  days: number;
  loading?: boolean;
  onChangeDays: (days: number) => void;
  deviceName?: string | null;
}

export function TrendsView({
  lang,
  trends,
  days,
  loading = false,
  onChangeDays,
  deviceName = null,
}: TrendsViewProps) {
  const t = copy[lang];

  const hrvPoints = useMemo(
    () => (trends?.points ?? []).map((p) => ({ date: p.date, value: p.hrvMs })),
    [trends?.points],
  );
  const rhrPoints = useMemo(
    () =>
      (trends?.points ?? []).map((p) => ({
        date: p.date,
        value: p.restingHrBpm,
      })),
    [trends?.points],
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-headline text-headline-lg text-on-surface">{t.tabTrends}</h2>
        <DayRangeToggle days={days} onChangeDays={onChangeDays} />
      </div>

      <CardStack
        pageKey="trends"
        lang={lang}
        className={`grid grid-cols-1 gap-4 transition-opacity duration-200 lg:grid-cols-2 ${loading && trends ? 'opacity-65' : ''}`}
        items={[
          {
            id: 'insight',
            label: t.weeklyProgress,
            node: (
              <>
                <TrendsHighlights
                  section="insight"
                  lang={lang}
                  points={trends?.points ?? []}
                  deviceName={deviceName}
                  hasHrv={trends?.hasHrv !== false}
                />
              </>
            ),
          },
          {
            id: 'vitals',
            label: `${t.healthSignalRhr} / ${t.healthSignalHrv}`,
            node: (
              <>
                <TrendsHighlights
                  section="vitals"
                  lang={lang}
                  points={trends?.points ?? []}
                  deviceName={deviceName}
                  hasHrv={trends?.hasHrv !== false}
                />
              </>
            ),
          },
          {
            id: 'sleep',
            label: t.sleepConsistencyTitle,
            node: (
              <>
                <TrendsHighlights
                  section="sleep"
                  lang={lang}
                  points={trends?.points ?? []}
                  deviceName={deviceName}
                  hasHrv={trends?.hasHrv !== false}
                />
              </>
            ),
          },
          {
            id: 'streak',
            label: t.dayStreakTitle,
            node: (
              <>
                <TrendsHighlights
                  section="streak"
                  lang={lang}
                  points={trends?.points ?? []}
                  deviceName={deviceName}
                  hasHrv={trends?.hasHrv !== false}
                />
              </>
            ),
          },
          {
            id: 'comparison',
            label: t.comparisonTitle,
            wide: true,
            node: (
              <>
                <MetricComparisonCard
                  lang={lang}
                  comparison={trends?.periodComparison ?? null}
                  loading={loading && trends === null}
                  hasHrv={trends?.hasHrv !== false}
                />
              </>
            ),
          },
          {
            id: 'recoveryStrain',
            label: t.recoveryStrainTitle,
            wide: true,
            node: (
              <>
                <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5 lg:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="section-title flex items-center gap-1.5">
                      <span>{t.recoveryStrainTitle}</span>
                    </h3>
                    <div className="flex items-center gap-3 text-[10px] text-zinc-500 dark:text-zinc-400">
                      <span className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                          <span className="h-2 w-2 rounded-full bg-emerald-500/85 dark:bg-emerald-400/80" />
                          <span className="h-2 w-2 rounded-full bg-amber-500/85 dark:bg-amber-400/80" />
                          <span className="h-2 w-2 rounded-full bg-rose-500/85 dark:bg-rose-400/80" />
                        </span>
                        {t.recovery}
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-0.5 w-3 bg-cyan-500 dark:bg-cyan-400" />
                        {t.strain}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3">
                    <RecoveryStrainChart
                      points={trends?.points ?? []}
                      recoveryLabel={t.recovery}
                      strainLabel={t.strain}
                    />
                  </div>
                </div>
              </>
            ),
          },
          {
            id: 'hrv',
            label: t.hrvTrendTitle,
            node:
              trends?.hasHrv !== false ? (
                <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="section-title flex items-center gap-1.5">
                      <span>{t.hrvTrendTitle}</span>
                    </h3>
                    {Number.isFinite(trends?.hrvBaselineMean) && (
                      <span className="shrink-0 whitespace-nowrap text-[11px] font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
                        {t.baseline} {trends!.hrvBaselineMean} ms
                        {Number.isFinite(trends?.hrvBaselineStd)
                          ? ` ± ${trends!.hrvBaselineStd}`
                          : ''}
                      </span>
                    )}
                  </div>
                  {trends?.hrvStatus &&
                    (() => {
                      const hs = trends.hrvStatus;
                      const statusLabel =
                        hs.status === 'balanced'
                          ? t.hrvStatusBalanced
                          : hs.status === 'unbalanced_low'
                            ? t.hrvStatusUnbalancedLow
                            : hs.status === 'low'
                              ? t.hrvStatusLow
                              : hs.status === 'unbalanced_high'
                                ? t.hrvStatusUnbalancedHigh
                                : t.hrvStatusCalibrating;
                      const statusCls =
                        hs.status === 'balanced'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : hs.status === 'low'
                            ? 'text-rose-700 dark:text-rose-300'
                            : hs.status === 'unbalanced_low' || hs.status === 'unbalanced_high'
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
                      return (
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                          <span
                            className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium ${statusCls}`}
                          >
                            {t.hrvStatus7dPrefix} · {statusLabel}
                          </span>
                          {hs.rolling7dGeoMean != null && (
                            <span className="shrink-0 whitespace-nowrap tabular-nums text-zinc-500 dark:text-zinc-400">
                              {t.hrv7dAvgLabel} {hs.rolling7dGeoMean} ms
                              {hs.deltaPct != null
                                ? ` (${hs.deltaPct > 0 ? '+' : ''}${hs.deltaPct}%)`
                                : ''}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  <div className="mt-3">
                    <BaselineLineChart
                      points={hrvPoints}
                      mean={trends?.hrvBaselineMean ?? null}
                      std={trends?.hrvBaselineStd ?? null}
                      color="#16e040"
                      tooltipValueClassName="text-emerald-700 dark:text-emerald-400"
                      unit="ms"
                    />
                  </div>
                </div>
              ) : null,
          },
          {
            id: 'rhr',
            label: t.rhrTrendTitle,
            node: (
              <>
                <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="section-title flex items-center gap-1.5">
                      <span>{t.rhrTrendTitle}</span>
                    </h3>
                    {Number.isFinite(trends?.rhrBaselineMean) && (
                      <span className="shrink-0 whitespace-nowrap text-[11px] font-medium tabular-nums text-rose-600 dark:text-rose-400">
                        {t.baseline} {trends!.rhrBaselineMean} bpm
                        {Number.isFinite(trends?.rhrBaselineStd)
                          ? ` ± ${trends!.rhrBaselineStd}`
                          : ''}
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <BaselineLineChart
                      points={rhrPoints}
                      mean={trends?.rhrBaselineMean ?? null}
                      std={trends?.rhrBaselineStd ?? null}
                      color="#f43f5e"
                      tooltipValueClassName="text-rose-700 dark:text-rose-400"
                      unit="bpm"
                    />
                  </div>
                </div>
              </>
            ),
          },
          {
            id: 'stress',
            label: t.stressTrendTitle,
            node: trends
              ? trends.points.some((p) => p.stressAvg != null && p.stressAvg > 0) && (
                  <div className="rounded-2xl border border-transparent bg-surface-low p-4 dark:border-transparent dark:shadow-none md:p-5 lg:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="section-title flex items-center gap-1.5">
                          <Brain className="h-3.5 w-3.5 shrink-0 text-sky-500 dark:text-sky-400" />
                          <span>{t.stressTrendTitle}</span>
                        </h3>
                        {(trends.stressSource === 'autonomic' ||
                          trends.stressSource === 'device') && (
                          <span className="shrink-0 whitespace-nowrap rounded-full bg-surface-high px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                            {trends.stressSource === 'autonomic'
                              ? t.stressSourceBadgeAutonomic
                              : t.stressSourceBadgeDevice}
                          </span>
                        )}
                      </div>
                      {Number.isFinite(trends.avgStress) && (
                        <span className="shrink-0 whitespace-nowrap text-[11px] font-medium tabular-nums text-sky-600 dark:text-sky-400">
                          {t.avgStressLabel} {trends.avgStress}
                        </span>
                      )}
                    </div>
                    <div className="mt-3">
                      <StressTrendChart
                        points={trends.points}
                        avgStress={trends.avgStress ?? null}
                        avgLabel={t.stressAvgLabel}
                        highTimeLabel={t.stressHighTimeLabel}
                      />
                    </div>
                    {trends.stressHrvCorrelation &&
                      (() => {
                        const corr = trends.stressHrvCorrelation;
                        const diffAbs = Math.abs(corr.hrvDiffPct);
                        const text =
                          corr.hrvDiffPct < 0
                            ? t.stressHrvInsightLower
                                .replace('{th}', String(corr.thresholdStress))
                                .replace('{high}', String(corr.highStressNextHrvAvg))
                                .replace('{calm}', String(corr.calmNextHrvAvg))
                                .replace('{diff}', String(diffAbs))
                            : corr.hrvDiffPct > 0
                              ? t.stressHrvInsightHigher
                                  .replace('{th}', String(corr.thresholdStress))
                                  .replace('{high}', String(corr.highStressNextHrvAvg))
                                  .replace('{calm}', String(corr.calmNextHrvAvg))
                                  .replace('{diff}', String(diffAbs))
                              : t.stressHrvInsightFlat
                                  .replace('{th}', String(corr.thresholdStress))
                                  .replace('{calm}', String(corr.calmNextHrvAvg))
                                  .replace('{days}', String(corr.pairedDays));
                        return (
                          <div className="mt-3 rounded-xl bg-zinc-100/90 px-3 py-2.5 dark:bg-zinc-950/75">
                            <div className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
                              {t.stressHrvCalloutTitle}
                            </div>
                            <p className="mt-0.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                              {text}
                            </p>
                          </div>
                        );
                      })()}
                  </div>
                )
              : null,
          },
        ]}
      />
    </div>
  );
}
