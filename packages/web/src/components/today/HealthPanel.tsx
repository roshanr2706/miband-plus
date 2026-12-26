import { memo, type ReactNode } from 'react';
import { getLanguageMeta, type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import { Panel, PanelHeader, PULSE_HEX } from '../ui/pulse';
import { DailyBurnCard } from './DailyBurnCard';
import { FitnessOrb, orbMood, orbMoodTextCls } from './FitnessOrb';
import { HeartRateCard } from './HeartRateCard';
import { CardStack } from '../ui/CardStack';
import { formatNumber, formatShortDate } from '../../lib/format';

interface HealthPanelProps {
  lang: Lang;
  data: DailyOverview;
  banners: ReactNode;
  onGoSettings: () => void;
}

function VitalTile({
  label,
  tip,
  value,
  unit,
  sub,
}: {
  label: string;
  tip?: ReactNode;
  value: string;
  unit?: string;
  sub: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-surface-mid p-3">
      <span className="flex items-center gap-1 font-label text-label-sm uppercase text-on-variant">
        {label}
        {tip}
      </span>
      <span className="flex flex-wrap items-baseline gap-1">
        <span className="font-headline text-headline-md tabular-nums text-on-surface">{value}</span>
        {unit && <span className="font-body text-body-sm text-on-variant">{unit}</span>}
      </span>
      <span className="min-h-4 font-mono text-mono-sm tabular-nums text-on-variant">{sub}</span>
    </div>
  );
}

export const HealthPanel = memo(function HealthPanel({
  lang,
  data,
  banners,
  onGoSettings,
}: HealthPanelProps) {
  const t = useCopy(lang);
  const cf = data.cardioFitness;
  const secondVital: 'hrv' | 'breath' | null =
    data.hrvMs != null ? 'hrv' : data.sleep.breathRate != null ? 'breath' : null;
  const stepGoal = data.stepGoal > 0 ? data.stepGoal : 8000;
  const stepPct = Math.round((data.steps / stepGoal) * 100);

  const evaluated = data.healthMonitor.signals.filter((s) => s.severity !== 'no_data');
  const inRange = evaluated.filter((s) => s.severity === 'normal').length;
  const allIn = evaluated.length > 0 && inRange === evaluated.length;

  // SpO2 is judged against this person's own usual night, not one range for everyone.
  const spo2Signal = data.healthMonitor?.signals.find((s) => s.key === 'spo2');
  const spo2Usual = spo2Signal?.baselineMean ?? null;
  const spo2Low = spo2Signal?.severity === 'elevated' || spo2Signal?.severity === 'alert';

  // With no resting HR for this day (no sleep, or the band was off), show the last one, dated.
  const rhr =
    data.restingHrBpm != null
      ? { bpm: data.recovery.rhrBpm ?? data.restingHrBpm, suffix: '' }
      : data.lastRestingHr
        ? {
            bpm: data.lastRestingHr.bpm,
            suffix: ` (${formatShortDate(data.lastRestingHr.date, getLanguageMeta(lang).intlLocale)})`,
          }
        : null;
  // 0 steps is only a real count if the band was recording that day.
  const showSteps =
    data.steps > 0 ||
    data.heartRateSeries.length > 0 ||
    data.activeMinutes != null ||
    data.standHours != null;
  const hasVitals = secondVital != null || rhr != null || data.spo2Avg != null || showSteps;

  const ageDelta = cf.ageDelta;
  const mood = orbMood(ageDelta, cf.fitnessAge != null);
  const ageNote =
    ageDelta == null || cf.fitnessAge == null
      ? null
      : mood === 'good'
        ? t.youngerBy.replace('{n}', String(Math.abs(Math.round(ageDelta))))
        : mood === 'bad'
          ? t.olderBy.replace('{n}', String(Math.abs(Math.round(ageDelta))))
          : t.onParAge;

  return (
    <CardStack
      pageKey="today.health"
      lang={lang}
      items={[
        { id: 'alerts', label: t.cardAlerts, node: banners ?? null },
        {
          id: 'fitnessAge',
          label: t.cardFitnessAge,
          node: (
            <>
              <Panel className="items-center">
                <FitnessOrb mood={mood}>
                  <span className="font-display text-display-lg tabular-nums text-on-surface">
                    {cf.fitnessAge != null ? cf.fitnessAge : '—'}
                  </span>
                  <span className="font-label text-label-sm uppercase text-on-variant">
                    {t.fitnessAgeLabel}
                  </span>
                  {ageNote ? (
                    <span className={`mt-1 font-body text-body-sm ${orbMoodTextCls(mood)}`}>
                      {ageNote}
                    </span>
                  ) : (
                    <span className="mt-1 max-w-[150px] font-body text-body-sm text-on-variant">
                      {cf.roughEstimate ? t.fitnessAgeNeedsRun : t.cardioFitnessUncalibratedTitle}
                    </span>
                  )}
                </FitnessOrb>
                <div
                  className={`grid w-full gap-2 border-t border-outline-variant pt-3 text-center ${rhr ? 'grid-cols-3' : 'grid-cols-2'}`}
                >
                  <div className="flex flex-col gap-1">
                    <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                      {cf.actualAge}
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      {t.actualAgeLabel}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="font-mono text-mono-sm tabular-nums text-recovery-green">
                      {cf.vo2Max != null ? cf.vo2Max.toFixed(1) : '—'}
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      VO₂ max
                    </span>
                    {cf.roughEstimate && (
                      <span className="font-body text-body-sm text-on-variant">{t.roughEstimate}</span>
                    )}
                  </div>
                  {rhr && (
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-mono-sm tabular-nums text-recovery-green">
                        {`${rhr.bpm} bpm`}
                      </span>
                      <span className="font-label text-label-sm uppercase text-on-variant">
                        {t.healthSignalRhr}
                        {rhr.suffix}
                      </span>
                    </div>
                  )}
                </div>
              </Panel>
            </>
          ),
        },
        {
          id: 'vitals',
          label: t.vitalsTitle,
          node: (
            <>
              <Panel>
                <PanelHeader
                  title={t.vitalsTitle}
                  right={
                    evaluated.length > 0 ? (
                      <span
                        className={`font-label text-label-sm uppercase ${
                          allIn ? 'text-recovery-green' : 'text-stress-amber'
                        }`}
                      >
                        {t.inRangeBadge
                          .replace('{n}', String(inRange))
                          .replace('{total}', String(evaluated.length))}
                      </span>
                    ) : undefined
                  }
                />
                {!hasVitals && (
                  <p className="font-body text-body-sm text-on-variant">{t.notRecordedYet}</p>
                )}
                {hasVitals && (
                  <div className={`grid gap-2 ${secondVital ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {/* HRV when the night has it; otherwise breathing rate (a no-HRV Recovery
                      input) when available; otherwise no tile rather than a blank one. */}
                    {secondVital === 'hrv' && (
                      <VitalTile
                        label={t.hrv}
                        value={String(data.hrvMs)}
                        unit="ms"
                        sub={
                          data.recovery.hrvDeltaPct != null ? (
                            <>
                              <span
                                className={
                                  data.recovery.hrvDeltaPct >= 0
                                    ? 'text-recovery-green'
                                    : 'text-stress-high'
                                }
                              >
                                {data.recovery.hrvDeltaPct >= 0 ? '+' : ''}
                                {data.recovery.hrvDeltaPct}%
                              </span>{' '}
                              · {t.baseline} {data.recovery.hrvBaseline?.mean}
                            </>
                          ) : (
                            '—'
                          )
                        }
                      />
                    )}
                    {secondVital === 'breath' && (
                      <VitalTile
                        label={t.breathContrib}
                        value={String(data.sleep.breathRate)}
                        unit={t.breathUnit}
                        sub={
                          data.recovery.breathBaseline != null
                            ? `${t.baseline} ${data.recovery.breathBaseline} ${t.breathUnit}`
                            : '—'
                        }
                      />
                    )}
                    {rhr && (
                      <VitalTile
                        label={`${t.rhr}${rhr.suffix}`}
                        value={String(rhr.bpm)}
                        unit="bpm"
                        sub={
                          data.recovery.rhrDeltaBpm != null ? (
                            <>
                              <span
                                className={
                                  data.recovery.rhrDeltaBpm <= 0
                                    ? 'text-recovery-green'
                                    : 'text-stress-amber'
                                }
                              >
                                {data.recovery.rhrDeltaBpm > 0 ? '+' : ''}
                                {data.recovery.rhrDeltaBpm}
                              </span>{' '}
                              · {t.baseline} {data.recovery.rhrBaseline?.mean}
                            </>
                          ) : null
                        }
                      />
                    )}
                    {data.spo2Avg != null && (
                      <VitalTile
                        label={t.spo2}
                        value={String(data.spo2Avg)}
                        unit="%"
                        sub={
                          spo2Low ? (
                            <span className="text-stress-amber">
                              {spo2Usual != null && spo2Signal.delta! <= -2
                                ? `${t.spo2LowNote} · ${t.baseline} ${spo2Usual}`
                                : t.spo2Under90Note}
                            </span>
                          ) : spo2Usual != null ? (
                            `${t.baseline} ${spo2Usual}`
                          ) : data.spo2Avg >= 95 ? (
                            t.spo2NormalNote
                          ) : spo2Signal?.value != null ? (
                            t.healthCalibratingShort
                          ) : (
                            '—'
                          )
                        }
                      />
                    )}
                    {showSteps && (
                      <VitalTile
                        label={t.steps}
                        value={formatNumber(data.steps)}
                        unit={`/ ${formatNumber(stepGoal)}`}
                        sub={
                          <span className="flex flex-col gap-1.5">
                            <span className="block h-1.5 w-full overflow-hidden rounded-full bg-surface-high">
                              <span
                                className="block h-full rounded-full"
                                style={{
                                  width: `${Math.min(100, stepPct)}%`,
                                  backgroundColor:
                                    data.steps >= stepGoal
                                      ? PULSE_HEX.recoveryGreen
                                      : PULSE_HEX.strain,
                                }}
                              />
                            </span>
                            {data.steps >= stepGoal ? (
                              <span className="text-recovery-green">
                                {t.stepGoalReached} · {stepPct}%
                              </span>
                            ) : (
                              <span>
                                {stepPct}% ·{' '}
                                {t.stepGoalRemaining.replace(
                                  '{n}',
                                  formatNumber(stepGoal - data.steps),
                                )}
                              </span>
                            )}
                            {/* Xiaomi-rated active minutes and stand hours; hidden when the band sends neither. */}
                            {(data.activeMinutes != null || data.standHours != null) && (
                              <span data-xiaomi-activity="true">
                                {[
                                  data.activeMinutes != null
                                    ? t.activeMinutesShort
                                        .replace('{n}', String(data.activeMinutes))
                                        .replace(
                                          '{w}',
                                          String(data.activeMinutes7d ?? data.activeMinutes),
                                        )
                                    : null,
                                  data.standHours != null
                                    ? t.standHoursShort.replace('{n}', String(data.standHours))
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            )}
                          </span>
                        }
                      />
                    )}
                  </div>
                )}
              </Panel>
            </>
          ),
        },
        {
          id: 'heartRate',
          label: t.hrCurve,
          node: data.heartRateSeries.length > 0 ? <HeartRateCard lang={lang} data={data} /> : null,
        },
        {
          id: 'burn',
          label: t.dailyBurnTitle,
          node: (
            <>
              <DailyBurnCard lang={lang} data={data} onGoSettings={onGoSettings} />
            </>
          ),
        },
      ]}
    />
  );
});
