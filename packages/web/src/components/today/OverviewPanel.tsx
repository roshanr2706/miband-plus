import { classifyStressLevel, type StressLevel } from '@miband-pulse/core';
import { Check, ChevronDown, ChevronRight, Moon, Sunrise, TriangleAlert } from 'lucide-react';
import { memo, type ReactNode, useState } from 'react';
import { formatClockHmWithOffset } from '../../lib/format';
import { type Lang, useCopy } from '../../lib/i18n';
import type { CopyDict } from '../../lib/locales/types';
import type { DailyOverview, DatedDetectedActivity } from '../../lib/types';
import { formatHm, Panel, PanelHeader, PULSE_HEX, recoveryHex, Ring } from '../ui/pulse';
import { localizeSportName, sportVisual, formatWorkoutTime } from '../workouts/workoutMeta';
import { CardStack } from '../ui/CardStack';
import {
  type ActivityLabelChoice,
  ActivityRow,
  DetectedActivityRow,
  DetectedActivitySheet,
} from '../DetectedActivitiesCard';
import type { PulseApiClient } from '../../lib/api';
import { DailySummaryCard } from './DailySummaryCard';
import { HabitJournalCard } from './HabitJournalCard';
import { TargetStrainCard } from './TargetStrainCard';
import type { TodaySubTab } from './TodaySubNav';

interface OverviewPanelProps {
  lang: Lang;
  data: DailyOverview | null;
  banners: ReactNode;
  onOpen: (sub: TodaySubTab) => void;
  onSaveActivityLabel?: (choice: ActivityLabelChoice) => Promise<void>;
  /** Enables the cards that load their own data (habit journal). */
  api?: PulseApiClient | null;
  isToday?: boolean;
  todayDate?: string;
  /** "How do you feel?" is still open: the recovery score waits for the answer. */
  recoveryHidden?: boolean;
}

export function stressLevelCls(level: string | null | undefined): string {
  if (level === 'relaxed') return 'text-sleep-blue';
  if (level === 'moderate') return 'text-stress-amber';
  if (level === 'high') return 'text-stress-high';
  if (level === 'normal') return 'text-recovery-green';
  return 'text-on-variant';
}

const STRESS_HEX = {
  relaxed: PULSE_HEX.sleepBlue,
  normal: PULSE_HEX.recoveryGreen,
  moderate: PULSE_HEX.stressAmber,
  high: PULSE_HEX.stressHigh,
} as const;

/** The number on the stress tile, the latest value of the day, with the level it belongs to. */
export function stressReading(
  st: DailyOverview['stress'] | null | undefined,
  t: CopyDict,
): { value: number | null; level: StressLevel | null; text: string } {
  const value = st ? (st.latest ?? st.avg) : null;
  if (value == null) return { value: null, level: null, text: '—' };
  const level = classifyStressLevel(value);
  const text = {
    relaxed: t.stressRelaxed,
    normal: t.stressNormal,
    moderate: t.stressModerate,
    high: t.stressHigh,
  }[level];
  return { value, level, text };
}

/** Mini stress line for the Overview tile (collage stress card), coloured by stress level. */
function StressSpark({ points }: { points: Array<{ ts: number; value: number }> }) {
  const pts = points.filter((p) => Number.isFinite(p.value) && Number.isFinite(p.ts));
  if (pts.length < 2) return null;
  const t0 = pts[0].ts;
  const span = pts[pts.length - 1].ts - t0 || 1;
  const xy = pts.map((p) => ({
    x: ((p.ts - t0) / span) * 80,
    y: 30 - (Math.max(0, Math.min(100, p.value)) / 100) * 28,
    v: p.value,
  }));
  const last = xy[xy.length - 1];
  const color = (v: number) => STRESS_HEX[classifyStressLevel(v)];
  return (
    <svg viewBox="-2 0 86 32" className="h-9 min-w-0 max-w-20 flex-1 overflow-visible" aria-hidden="true">
      {xy.slice(1).map((p, i) => (
        <line
          key={i}
          x1={xy[i].x}
          y1={xy[i].y}
          x2={p.x}
          y2={p.y}
          stroke={color((xy[i].v + p.v) / 2)}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ))}
      <circle cx={last.x} cy={last.y} r="2.4" fill="#ffffff" />
    </svg>
  );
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
      <span className="font-label text-label-sm uppercase text-on-surface">{label}</span>
    </button>
  );
}

/** Today's activity row: coloured value chip, uppercase label, start/end times in mono. */
export const OverviewPanel = memo(function OverviewPanel({
  lang,
  data,
  banners,
  onOpen,
  onSaveActivityLabel,
  api,
  isToday,
  todayDate,
  recoveryHidden = false,
}: OverviewPanelProps) {
  const t = useCopy(lang);
  const [outlookOpen, setOutlookOpen] = useState(false);
  const [openActivity, setOpenActivity] = useState<DatedDetectedActivity | null>(null);

  const sleepScore = data?.sleep.score ?? null;
  const recScore = recoveryHidden ? null : (data?.recovery.score ?? null);
  // No heart rate means strain is unknown, not 0.
  const strainIdx = data && data.heartRateSeries.length > 0 ? data.runningStrain.strainIndex : null;

  // A past day the band recorded nothing on gets no training advice: there is nothing to base it on.
  const nothingRecorded =
    isToday === false &&
    data != null &&
    data.heartRateSeries.length === 0 &&
    data.sleep.durationMin === 0;
  const targetStrain = nothingRecorded ? null : (data?.targetStrain ?? null);

  // Health monitor summary
  const hm = data?.healthMonitor;
  const evaluated = hm ? hm.signals.filter((s) => s.severity !== 'no_data') : [];
  const inRange = evaluated.filter((s) => s.severity === 'normal').length;
  const showHealth = evaluated.length > 0;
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
  const stress = stressReading(st, t);

  // Today's activities: sleep, workouts
  const sleep = data?.sleep;
  const workouts = data?.workouts ?? [];
  const detected = data?.detectedActivities ?? [];
  // Logged workouts and heart-rate-detected activities, in time order.
  const timeline = [
    ...workouts.map((w) => ({ at: w.startTime, w, d: null as DatedDetectedActivity | null })),
    ...detected.map((d) => ({ at: d.startTime, w: null, d })),
  ].sort((x, y) => x.at - y.at);

  const sleepRow =
    sleep && sleep.hasOvernight && sleep.bedtimeTs != null && sleep.wakeTimeTs != null
      ? { start: sleep.bedtimeTs, end: sleep.wakeTimeTs, sleep }
      : null;
  const hasActivities = sleepRow != null || (sleep?.naps?.length ?? 0) > 0 || timeline.length > 0;

  return (
    <>
      <CardStack
        pageKey="today.overview"
        lang={lang}
        items={[
          {
            id: 'rings',
            label: t.cardRings,
            node: (
              <section aria-label={t.subOverview} className="grid grid-cols-3 items-start gap-3">
                <RingLink label={t.sleep} onClick={() => onOpen('recovery')}>
                  <Ring
                    pct={sleepScore != null ? sleepScore / 100 : null}
                    color={PULSE_HEX.sleepBlue}
                  >
                    <span className="font-headline text-headline-md tabular-nums text-on-surface">
                      {sleepScore != null ? `${Math.round(sleepScore)}%` : '—'}
                    </span>
                  </Ring>
                </RingLink>
                <RingLink label={t.recovery} onClick={() => onOpen('recovery')}>
                  <Ring
                    pct={recScore != null ? recScore / 100 : null}
                    color={recoveryHex(recoveryHidden ? undefined : data?.recovery.zone)}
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
            ),
          },
          {
            id: 'summary',
            label: t.summaryTitle,
            node:
              data?.summary && !nothingRecorded && !recoveryHidden ? (
                <DailySummaryCard lang={lang} summary={data.summary} />
              ) : null,
          },
          {
            id: 'monitors',
            label: t.cardMonitors,
            // A tile appears only once it has something to say.
            node:
              showHealth || st ? (
                <section
                  className={`grid items-stretch gap-3 ${showHealth && st ? 'grid-cols-2' : 'grid-cols-1'}`}
                >
                  {showHealth && (
                    <button
                      type="button"
                      onClick={() => onOpen('health')}
                      className="flex h-full flex-col justify-between gap-3 rounded-2xl bg-surface-low p-4 text-left transition-colors hover:bg-surface-mid"
                    >
                      <span className="font-label text-label-sm uppercase text-on-surface">
                        {t.healthMonitorTitle}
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
                          <span className={`font-label text-label-sm uppercase ${hmCls}`}>
                            {hmText}
                          </span>
                          <span className="font-body text-body-sm tabular-nums text-on-variant">
                            {t.metricsInRange
                              .replace('{n}', String(inRange))
                              .replace('{total}', String(evaluated.length))}
                          </span>
                        </span>
                      </span>
                    </button>
                  )}

                  {st && (
                    <button
                      type="button"
                      onClick={() => onOpen('strain')}
                      className="flex h-full flex-col justify-between gap-3 rounded-2xl bg-surface-low p-4 text-left transition-colors hover:bg-surface-mid"
                    >
                      <span className="font-label text-label-sm uppercase text-on-surface">
                        {t.stressMonitor}
                      </span>
                      <span className="flex items-end justify-between gap-2">
                        <span className="flex shrink-0 flex-col">
                          <span className="font-headline text-headline-md tabular-nums text-on-surface">
                            {stress.value != null ? Math.round(stress.value) : '—'}
                          </span>
                          <span
                            className={`font-label text-label-sm uppercase ${stressLevelCls(stress.level)}`}
                          >
                            {stress.text}
                          </span>
                        </span>
                        <StressSpark points={data?.stressSeries ?? []} />
                      </span>
                      <span className="font-mono text-mono-sm tabular-nums text-on-variant">
                        {`${t.stressHighTimeLabel} ${formatHm(st.highStressMin)}`}
                      </span>
                    </button>
                  )}
                </section>
              ) : null,
          },
          { id: 'alerts', label: t.cardAlerts, node: banners ?? null },
          {
            id: 'myDay',
            label: t.myDay,
            node:
              targetStrain || hasActivities ? (
                <section aria-label={t.myDay} className="flex flex-col gap-3">
                  <h2 className="font-headline text-headline-md text-on-surface">{t.myDay}</h2>
                  {targetStrain && (
                    <div className="flex flex-col gap-3">
                      <button
                        type="button"
                        aria-expanded={outlookOpen}
                        onClick={() => setOutlookOpen((v) => !v)}
                        className="flex w-full items-center justify-between gap-3 rounded-2xl bg-surface-low px-4 py-3 text-left transition-colors hover:bg-surface-mid"
                      >
                        <span className="flex items-center gap-3">
                          <Sunrise className="h-5 w-5 text-on-variant" aria-hidden="true" />
                          <span className="font-title text-title-md text-on-surface">
                            {t.dailyOutlook}
                          </span>
                        </span>
                        {outlookOpen ? (
                          <ChevronDown className="h-5 w-5 text-on-variant" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-5 w-5 text-on-variant" aria-hidden="true" />
                        )}
                      </button>
                      {outlookOpen && <TargetStrainCard lang={lang} target={targetStrain} />}
                    </div>
                  )}
                </section>
              ) : null,
          },
          {
            id: 'activities',
            label: t.todaysActivities,
            node: hasActivities ? (
              <Panel>
                <PanelHeader title={t.todaysActivities} />
                <div className="flex flex-col gap-2">
                  {sleepRow && (
                    <ActivityRow
                      chipColor={PULSE_HEX.sleepBlue}
                      icon={<Moon className="h-4 w-4" fill="currentColor" aria-hidden="true" />}
                      value={formatHm(
                        sleepRow.sleep.primaryDurationMin ?? sleepRow.sleep.durationMin,
                      )}
                      label={t.sleep}
                      start={formatClockHmWithOffset(sleepRow.start, sleepRow.sleep.tzOffsetMin)}
                      end={formatClockHmWithOffset(sleepRow.end, sleepRow.sleep.tzOffsetMin)}
                    />
                  )}
                  {(sleep?.naps ?? []).map((nap) => (
                    <ActivityRow
                      key={`nap-${nap.startTime}`}
                      chipColor={PULSE_HEX.sleepBlue}
                      icon={<Moon className="h-4 w-4" fill="currentColor" aria-hidden="true" />}
                      value={formatHm(nap.durationMin)}
                      label={t.sleep}
                      start={formatClockHmWithOffset(nap.startTime, nap.tzOffsetMin)}
                      end={formatClockHmWithOffset(nap.endTime, nap.tzOffsetMin)}
                    />
                  ))}
                  {timeline.map(({ w, d }) => {
                    if (d) {
                      return (
                        <DetectedActivityRow
                          key={`d-${d.startTime}`}
                          lang={lang}
                          a={d}
                          onOpen={() => setOpenActivity(d)}
                        />
                      );
                    }
                    if (!w) return null;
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
                </div>
              </Panel>
            ) : null,
          },
          {
            id: 'habits',
            label: t.habitsTitle,
            node:
              isToday && api && data && todayDate ? (
                <HabitJournalCard
                  lang={lang}
                  api={api}
                  todayDate={todayDate}
                  refreshKey={`${data.date}:${data.syncStatus?.lastSyncAt ?? ''}`}
                />
              ) : null,
          },
        ]}
      />
      {openActivity && (
        <DetectedActivitySheet
          lang={lang}
          activity={openActivity}
          onClose={() => setOpenActivity(null)}
          onSave={onSaveActivityLabel}
        />
      )}
    </>
  );
});
