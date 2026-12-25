import { memo } from 'react';
import { type Lang, useCopy } from '../../lib/i18n';
import type { DailyOverview } from '../../lib/types';
import { formatHm, Panel, PULSE_HEX, recoveryHex, Ring, StatBar } from '../ui/pulse';
import { RecoveryBreakdownCard } from './RecoveryBreakdownCard';
import { BedtimePlanCard } from './BedtimePlanCard';
import { LearningNote } from './LearningNote';
import { SleepCheckInCard } from './SleepCheckInCard';
import { SleepStagesCard } from './SleepStagesCard';
import { CardStack } from '../ui/CardStack';

interface RecoveryPanelProps {
  lang: Lang;
  data: DailyOverview;
  loading: boolean;
  onGoSettings: () => void;
  onSetPlannedWake?: (forDate: string, min: number | null) => Promise<void>;
  onRateSleep?: (date: string, rating: number) => Promise<void>;
  onResetLearning?: () => Promise<void>;
  /** "How do you feel?" is still open: ask first, then show the score. */
  scoreHidden?: boolean;
  onDismissQuestion?: () => void;
}

export const RecoveryPanel = memo(function RecoveryPanel({
  lang,
  data,
  loading,
  onGoSettings,
  onSetPlannedWake,
  onRateSleep,
  onResetLearning,
  scoreHidden = false,
  onDismissQuestion,
}: RecoveryPanelProps) {
  const t = useCopy(lang);
  const rec = data.recovery;
  const score = rec.score;

  const zoneText =
    rec.zone === 'green'
      ? t.zoneGreen
      : rec.zone === 'yellow'
        ? t.zoneYellow
        : rec.zone === 'red'
          ? t.zoneRed
          : rec.zone === 'pending'
            ? null
            : t.zoneCalibrating;

  // Nothing overnight (no sleep, or the band was off) leaves the box and the breakdown blank.
  const hasInputs =
    data.hrvMs != null || data.restingHrBpm != null || data.sleep.breathRate != null;
  const hasBreakdown = [
    rec.hrvComponent,
    rec.rhrComponent,
    rec.sleepComponent,
    rec.breathComponent,
    rec.hrDipComponent,
  ].some((v) => v != null);

  const s = data.sleep;
  const stageTotal = s.deepMin + s.lightMin + s.remMin + s.awakeMin;
  const pctOf = (m: number) => (stageTotal > 0 ? (m / stageTotal) * 100 : 0);

  const question =
    onRateSleep && (s.hasOvernight || rec.score != null) ? (
      <SleepCheckInCard
        key={data.date}
        lang={lang}
        rating={data.sleepRating}
        onRate={(rating) => onRateSleep(data.date, rating)}
        onDismiss={scoreHidden ? onDismissQuestion : undefined}
      >
        {!scoreHidden && (
          <LearningNote lang={lang} learning={data.learning} onReset={onResetLearning} />
        )}
      </SleepCheckInCard>
    ) : null;
  if (scoreHidden && question) return question;

  return (
    <CardStack
      pageKey="today.recovery"
      lang={lang}
      items={[
        {
          id: 'recovery',
          label: t.recovery,
          node: (
            <>
              <Panel className="relative items-center gap-4">
                <span className="absolute right-4 top-4"></span>
                <Ring
                  pct={score != null ? score / 100 : null}
                  color={recoveryHex(rec.zone)}
                  stroke={6.5}
                  className="h-44 w-44"
                >
                  <span className="font-label text-label-sm uppercase text-on-variant">
                    {t.recovery}
                  </span>
                  <span className="font-display text-display-lg tabular-nums text-on-surface">
                    {score != null ? `${Math.round(score)}%` : '—'}
                  </span>
                  {score != null && rec.calibrating && (
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      {t.calibratingShort}
                    </span>
                  )}
                </Ring>
                {(loading || zoneText || hasInputs) && (
                  <div className="flex w-full flex-col gap-1 rounded-xl bg-surface-mid p-3">
                    {(loading || zoneText) && (
                      <h2 className="font-title text-title-md text-on-surface">
                        {loading ? '…' : zoneText}
                      </h2>
                    )}
                    {rec.carried && (
                      <p className="font-body text-body-sm text-on-variant">
                        {t.recoveryCarried.replace(
                          '{hours}',
                          String(Math.round(rec.carried.awakeHours)),
                        )}
                      </p>
                    )}
                    <p className="font-body text-body-sm text-on-variant">
                      {data.hrvMs != null && (
                        <>
                          {t.hrv} {data.hrvMs} ms
                          {rec.hrvDeltaPct != null && (
                            <span
                              className={
                                rec.hrvDeltaPct >= 0 ? 'text-recovery-green' : 'text-stress-high'
                              }
                            >
                              {' '}
                              ({rec.hrvDeltaPct >= 0 ? '+' : ''}
                              {rec.hrvDeltaPct}%)
                            </span>
                          )}
                          {rec.hrvBaseline
                            ? ` · ${t.baselineShort} ${rec.hrvBaseline.mean} ms`
                            : ''}
                          <br />
                        </>
                      )}
                      {data.restingHrBpm != null && (
                        <>
                          {t.rhr} {data.restingHrBpm} bpm
                          {rec.rhrDeltaBpm != null && (
                            <span
                              className={
                                rec.rhrDeltaBpm <= 0 ? 'text-recovery-green' : 'text-stress-amber'
                              }
                            >
                              {' '}
                              ({rec.rhrDeltaBpm > 0 ? '+' : ''}
                              {rec.rhrDeltaBpm})
                            </span>
                          )}
                          {rec.rhrBaseline
                            ? ` · ${t.baselineShort} ${rec.rhrBaseline.mean} bpm`
                            : ''}
                        </>
                      )}
                      {rec.mode === 'no_hrv' && s.breathRate != null && (
                        <>
                          <br />
                          {t.breathContrib} {s.breathRate} {t.breathUnit}
                          {rec.breathBaseline != null
                            ? ` · ${t.baselineShort} ${rec.breathBaseline} ${t.breathUnit}`
                            : ''}
                        </>
                      )}
                    </p>
                  </div>
                )}
              </Panel>
            </>
          ),
        },
        { id: 'sleepCheckIn', label: t.sleepCheckInTitle, node: question },
        {
          id: 'sleep',
          label: t.hoursOfSleep,
          node:
            s.durationMin > 0 ? (
              <Panel>
                <header className="grid grid-cols-2 gap-3 border-b border-outline-variant pb-3">
                  <div className="flex flex-col gap-1">
                    <span className="font-headline text-headline-md tabular-nums text-on-surface">
                      {formatHm(s.durationMin)}
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      {t.hoursOfSleep}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="font-headline text-headline-md tabular-nums text-on-surface">
                      {formatHm(s.deepMin + s.remMin)}
                    </span>
                    <span className="font-label text-label-sm uppercase text-on-variant">
                      {t.restorativeSleep}
                    </span>
                  </div>
                </header>
                {stageTotal > 0 && (
                  <div className="flex flex-col gap-2">
                    <StatBar
                      label={t.awake}
                      pct={pctOf(s.awakeMin)}
                      value={formatHm(s.awakeMin)}
                      color={PULSE_HEX.neutral}
                    />
                    <StatBar
                      label={t.light}
                      pct={pctOf(s.lightMin)}
                      value={formatHm(s.lightMin)}
                      color={PULSE_HEX.sleepBlue}
                    />
                    <StatBar
                      label={t.deep}
                      pct={pctOf(s.deepMin)}
                      value={formatHm(s.deepMin)}
                      color="#7c5cff"
                    />
                    <StatBar
                      label={t.rem}
                      pct={pctOf(s.remMin)}
                      value={formatHm(s.remMin)}
                      color={PULSE_HEX.sleepRem}
                    />
                  </div>
                )}
              </Panel>
            ) : null,
        },
        {
          id: 'bedtime',
          label: t.bedtimeTitle,
          node: data.bedtimePlan ? (
            <BedtimePlanCard
              lang={lang}
              plan={data.bedtimePlan}
              onSetWake={
                onSetPlannedWake
                  ? (min) => onSetPlannedWake(data.bedtimePlan!.forDate, min)
                  : undefined
              }
            />
          ) : null,
        },
        {
          id: 'breakdown',
          label: t.recoveryBreakdown,
          node: hasBreakdown ? <RecoveryBreakdownCard lang={lang} data={data} /> : null,
        },
        {
          id: 'stages',
          label: t.sleepStages,
          node:
            data.sleep.durationMin > 0 ? (
              <SleepStagesCard
                lang={lang}
                sleep={data.sleep}
                sleepWindow={data.sleepWindow}
                onGoSettings={onGoSettings}
              />
            ) : null,
        },
      ]}
    />
  );
});
