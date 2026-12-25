import { Watch } from 'lucide-react';
import { useEffect, useState } from 'react';
import { shiftIsoDate } from '../lib/format';
import {
  asksForSleepRating,
  readDismissedSleepCheckIn,
  storeDismissedSleepCheckIn,
} from '../lib/sleepCheckIn';
import { copy, type Lang } from '../lib/i18n';
import type { PulseApiClient } from '../lib/api';
import type { DailyOverview } from '../lib/types';
import { DateSwipeContainer } from './DateSwipeContainer';
import { HealthPanel } from './today/HealthPanel';
import { OverviewPanel } from './today/OverviewPanel';
import { RecoveryPanel } from './today/RecoveryPanel';
import { SleepCheckInCard } from './today/SleepCheckInCard';
import { StrainPanel } from './today/StrainPanel';
import { resolveInitialSubTab, TodaySubNav, type TodaySubTab } from './today/TodaySubNav';
import { TravelAndHealthBanners } from './today/TravelAndHealthBanners';
import type { ActivityLabelChoice } from './DetectedActivitiesCard';

interface TodayViewProps {
  lang: Lang;
  data: DailyOverview | null;
  loading: boolean;
  selectedDate: string;
  todayDate: string;
  isToday: boolean;
  /** The banner above the tabs already says the band has sent nothing, so don't repeat it. */
  bandGapReported?: boolean;
  onShiftDate: (delta: number) => void;
  onSelectDate: (isoDate: string) => void;
  onGoToday: () => void;
  onGoSettings: () => void;
  deviceName: string | null;
  /** Sub-view to open first (defaults to the `?sub=` query, else Overview). */
  initialSub?: TodaySubTab;
  onSaveActivityLabel?: (choice: ActivityLabelChoice) => Promise<void>;
  onSetPlannedWake?: (forDate: string, min: number | null) => Promise<void>;
  /** Saves how the user felt on `date`. */
  onRateSleep?: (date: string, rating: number) => Promise<void>;
  onResetLearning?: () => Promise<void>;
  /** Enables cards that load their own data. */
  api?: PulseApiClient | null;
}

export function TodayView({
  lang,
  data,
  loading,
  selectedDate,
  todayDate,
  isToday,
  bandGapReported = false,
  onShiftDate,
  onSelectDate,
  onGoToday,
  onGoSettings,
  deviceName,
  initialSub,
  onSaveActivityLabel,
  onSetPlannedWake,
  onRateSleep,
  onResetLearning,
  api,
}: TodayViewProps) {
  const t = copy[lang];
  const [sub, setSub] = useState<TodaySubTab>(() => initialSub ?? resolveInitialSubTab());
  const [sleepDismissed, setSleepDismissed] = useState(readDismissedSleepCheckIn);
  const activeDate = selectedDate || data?.date || todayDate;
  const prevDate = activeDate ? shiftIsoDate(activeDate, -1) : '';
  const nextDate = activeDate ? shiftIsoDate(activeDate, 1) : '';
  const prevSwipeLabel = prevDate ? prevDate.slice(5) : t.swipePrevDay;
  const nextSwipeLabel =
    nextDate && todayDate && nextDate === todayDate
      ? t.today
      : nextDate
        ? nextDate.slice(5)
        : t.swipeNextDay;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            target.closest('[role="dialog"]'))) ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onShiftDate(-1);
      } else if (e.key === 'ArrowRight' && !isToday) {
        e.preventDefault();
        onShiftDate(1);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isToday, onShiftDate]);

  const hideEmptyDisconnected = Boolean(
    data &&
    data.miConnected === false &&
    data.steps === 0 &&
    data.sleep.durationMin === 0 &&
    data.heartRateSeries.length === 0,
  );
  // Nothing recorded at all: the band was off, or its data has not reached Xiaomi's cloud yet.
  const noBandData = Boolean(
    data &&
    data.miConnected !== false &&
    data.sleep.durationMin === 0 &&
    data.heartRateSeries.length === 0,
  );
  // The score waits for the answer, so that it does not sway it.
  const asking = Boolean(onRateSleep) && asksForSleepRating(data, isToday, sleepDismissed);
  const dismissQuestion = () => {
    if (!data) return;
    storeDismissedSleepCheckIn(data.date);
    setSleepDismissed(data.date);
  };
  const banners = (
    <TravelAndHealthBanners
      lang={lang}
      data={data}
      todayDate={todayDate}
      isToday={isToday}
      onSelectDate={onSelectDate}
      onGoToday={onGoToday}
    />
  );

  return (
    <div className="space-y-4">
      {/* Band name and the four Today views (template header) */}
      <div className="flex justify-center pt-1">
        <span className="font-headline text-title-md uppercase tracking-[0.2em] text-on-surface">
          {deviceName || t.appName}
        </span>
      </div>
      <TodaySubNav lang={lang} value={sub} onChange={setSub} />

      {data && data.miConnected === false && (
        <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-5 text-center sm:flex sm:items-center sm:justify-between sm:gap-4 sm:text-left">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              {t.miDisconnected}
            </div>
            <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-200/90">
              {t.notConnectedBanner}
            </p>
          </div>
          <button
            type="button"
            onClick={onGoSettings}
            className="mt-3 shrink-0 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400 dark:bg-amber-400 sm:mt-0"
          >
            {t.goToSettings}
          </button>
        </div>
      )}

      {!hideEmptyDisconnected && (
        <DateSwipeContainer
          dateKey={activeDate}
          canGoNext={!isToday}
          prevLabel={prevSwipeLabel}
          nextLabel={nextSwipeLabel}
          atLatestLabel={t.alreadyLatestDay}
          onPrevDay={() => onShiftDate(-1)}
          onNextDay={() => onShiftDate(1)}
        >
          <div className={`transition-opacity duration-200 ${loading && data ? 'opacity-65' : ''}`}>
            {noBandData && !(isToday && bandGapReported) && (
              <p className="mb-4 flex items-center gap-3 rounded-2xl bg-surface-low p-4 font-body text-body-sm text-on-variant">
                <Watch className="h-4 w-4 shrink-0" aria-hidden="true" />
                {isToday ? t.noBandDataToday : t.noBandDataPast}
              </p>
            )}
            {sub === 'overview' &&
              data &&
              onRateSleep &&
              asking && (
                <div className="mb-4">
                  <SleepCheckInCard
                    lang={lang}
                    rating={null}
                    onRate={(rating) => onRateSleep(data.date, rating)}
                    onDismiss={dismissQuestion}
                  />
                </div>
              )}
            {sub === 'overview' && (
              <OverviewPanel
                lang={lang}
                data={data}
                banners={banners}
                onOpen={(next) => {
                  setSub(next);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onSaveActivityLabel={onSaveActivityLabel}
                api={api}
                isToday={isToday}
                todayDate={todayDate}
                recoveryHidden={asking}
              />
            )}
            {sub === 'health' && data && (
              <HealthPanel lang={lang} data={data} banners={banners} onGoSettings={onGoSettings} />
            )}
            {sub === 'recovery' && data && (
              <RecoveryPanel
                lang={lang}
                data={data}
                loading={loading}
                onGoSettings={onGoSettings}
                onSetPlannedWake={onSetPlannedWake}
                onRateSleep={onRateSleep}
                onResetLearning={onResetLearning}
                scoreHidden={asking}
                onDismissQuestion={dismissQuestion}
              />
            )}
            {sub === 'strain' && data && (
              <StrainPanel lang={lang} data={data} api={api} isToday={isToday} />
            )}
          </div>
        </DateSwipeContainer>
      )}
    </div>
  );
}
