import { memo } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import { formatHm, Panel, PanelHeader, PULSE_HEX, Ring, StressGauge } from '../ui/pulse';
import { WorkoutsCard } from '../WorkoutsCard';
import { DaytimeStressCard } from './DaytimeStressCard';
import { stressLevelCls } from './OverviewPanel';
import type { PulseApiClient } from '../../lib/api';
import { LongRunWarning } from '../LongRunWarning';
import { TargetStrainCard } from './TargetStrainCard';
import { WeeklyPlanCard } from './WeeklyPlanCard';
import { CardStack } from '../ui/CardStack';

interface StrainPanelProps {
  lang: Lang;
  data: DailyOverview;
  /** Enables the weekly plan (today only). */
  api?: PulseApiClient | null;
  isToday?: boolean;
}

export const StrainPanel = memo(function StrainPanel({
  lang,
  data,
  api,
  isToday,
}: StrainPanelProps) {
  const t = useCopy(lang);
  const st = data.stress && data.stress.sampleCount > 0 ? data.stress : null;
  const stressValue = st ? (st.latest ?? st.avg) : null;
  const levelText =
    st?.level === 'relaxed'
      ? t.stressRelaxed
      : st?.level === 'moderate'
        ? t.stressModerate
        : st?.level === 'high'
          ? t.stressHigh
          : st?.level === 'normal'
            ? t.stressNormal
            : '—';

  // No heart rate means strain is unknown, not 0.
  const hasHr = data.heartRateSeries.length > 0;
  const z = data.strain.zones;
  const zoneTotal = z.zone1 + z.zone2 + z.zone3 + z.zone4 + z.zone5;
  const zoneRows = [
    { n: 5, m: z.zone5, color: PULSE_HEX.stressHigh, cls: 'text-stress-high' },
    { n: 4, m: z.zone4, color: PULSE_HEX.stressAmber, cls: 'text-stress-amber' },
    { n: 3, m: z.zone3, color: PULSE_HEX.recoveryGreen, cls: 'text-recovery-green' },
    { n: 2, m: z.zone2, color: PULSE_HEX.strain, cls: 'text-strain' },
    { n: 1, m: z.zone1, color: PULSE_HEX.sleepBlue, cls: 'text-sleep-blue' },
  ];
  const bounds = data.strain.zoneBounds;
  const bursts = data.shortBursts;
  const longRunOver = data.trainingLoad.longRun?.over;

  return (
    <CardStack
      pageKey="today.strain"
      lang={lang}
      items={[
        {
          id: 'gauges',
          label: t.cardRings,
          node: (
            <>
              <section className={`grid items-stretch gap-3 ${st ? 'grid-cols-2' : 'grid-cols-1'}`}>
                <div className="flex items-center justify-center rounded-2xl bg-surface-low p-4">
                  <Ring
                    pct={hasHr ? data.runningStrain.strainIndex / 21 : null}
                    color={PULSE_HEX.strain}
                    stroke={7}
                    className="h-32 w-32"
                    marker
                  >
                    <span className="font-display text-display-lg-mobile tabular-nums text-on-surface">
                      {hasHr ? data.runningStrain.strainIndex.toFixed(1) : '—'}
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      {t.strain}
                    </span>
                    {hasHr && (
                      <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                        {Math.round(data.runningStrain.strainPct)}%
                      </span>
                    )}
                  </Ring>
                </div>
                {st && (
                  <div className="flex flex-col items-center gap-1 rounded-2xl bg-surface-low p-4">
                    <span className="font-label text-label-sm uppercase text-on-surface">
                      {t.stressMonitor}
                    </span>
                    <StressGauge pct={stressValue != null ? stressValue / 100 : null}>
                      <span className="font-display text-display-lg-mobile tabular-nums text-on-surface">
                        {stressValue != null ? Math.round(stressValue) : '—'}
                      </span>
                      <span
                        className={`font-label text-label-sm uppercase ${stressLevelCls(st?.level)}`}
                      >
                        {levelText}
                      </span>
                    </StressGauge>
                  </div>
                )}
              </section>
            </>
          ),
        },
        {
          id: 'goal',
          label: t.targetStrainTitle,
          node: data.targetStrain ? (
            <>
              <TargetStrainCard lang={lang} target={data.targetStrain} />
              {longRunOver && <LongRunWarning lang={lang} over={longRunOver} />}
            </>
          ) : null,
        },
        {
          id: 'weekly',
          label: t.weeklyTitle,
          node:
            isToday && api ? (
              <WeeklyPlanCard
                lang={lang}
                api={api}
                refreshKey={`${data.date}:${data.syncStatus?.lastSyncAt ?? ''}`}
              />
            ) : null,
        },
        {
          id: 'zones',
          label: t.heartRateZonesTitle,
          node:
            zoneTotal > 0 ? (
              <Panel>
                <PanelHeader
                  title={t.heartRateZonesTitle}
                  right={
                    <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                      {t.totalSuffix.replace('{t}', formatHm(zoneTotal))}
                    </span>
                  }
                />
                {/* Vertical zone bars (collage): time on top, faint full-height track, Z1 → Z5. */}
                <div className="grid h-44 grid-cols-5 items-end gap-3 pt-1">
                  {[...zoneRows].reverse().map((row) => {
                    const pct = zoneTotal > 0 ? row.m / zoneTotal : 0;
                    const maxPct = Math.max(...zoneRows.map((r) => r.m)) / zoneTotal || 1;
                    return (
                      <div key={row.n} className="flex h-full flex-col items-center gap-1.5">
                        <span
                          className={`font-mono text-mono-sm tabular-nums ${row.m > 0 ? 'text-on-surface' : 'text-on-variant'}`}
                        >
                          {formatHm(row.m)}
                        </span>
                        <div className="relative flex w-full max-w-[34px] flex-1 items-end overflow-hidden rounded-md bg-surface-high">
                          <div
                            className="pulse-grow w-full rounded-md"
                            style={{
                              height: `${row.m > 0 ? Math.max(6, (pct / maxPct) * 100) : 0}%`,
                              background: `linear-gradient(180deg, ${row.color} 0%, ${row.color}99 100%)`,
                              boxShadow: row.m > 0 ? `0 0 12px ${row.color}55` : undefined,
                            }}
                          />
                        </div>
                        <span className={`font-label text-label-sm uppercase ${row.cls}`}>
                          Z{row.n}
                        </span>
                        <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                          {bounds ? `≥${bounds[row.n - 1]}` : `${Math.round(pct * 100)}%`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Panel>
            ) : null,
        },
        {
          id: 'bursts',
          label: t.shortBurstsTitle,
          node:
            bursts && bursts.count > 0 ? (
              <Panel>
                <PanelHeader
                  title={t.shortBurstsTitle}
                  right={
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                      {bursts.count} · {bursts.minutes} {t.minutesUnitShort}
                    </span>
                  }
                />
              </Panel>
            ) : null,
        },
        {
          id: 'stress',
          label: t.daytimeStressTitle,
          node: st ? (
            <DaytimeStressCard lang={lang} stress={st} stressSeries={data.stressSeries} />
          ) : null,
        },
        {
          id: 'workouts',
          label: t.workoutsTitle,
          node:
            data.workouts.length > 0 ? (
              <WorkoutsCard lang={lang} workouts={data.workouts} compact />
            ) : null,
        },
      ]}
    />
  );
});
