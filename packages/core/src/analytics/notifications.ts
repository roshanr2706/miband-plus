import type { NotificationPrefs } from '../storage/types.js';
import { formatDateInTz, getLocalMinutesOfDay } from '../time/index.js';
import type { DailyOverview } from './dashboardHelpers.js';

export type NotificationKind =
  | 'recovery_ready'
  | 'strain_target'
  | 'warning_signs'
  | 'bedtime'
  | 'sleep_check_in';

/** Stable ids so a re-plan replaces (never duplicates) a pending notification. */
export const NOTIFICATION_IDS: Record<NotificationKind, number> = {
  recovery_ready: 7101,
  strain_target: 7102,
  warning_signs: 7103,
  bedtime: 7104,
  sleep_check_in: 7105,
};

/** Local date each kind was last sent, so the once-a-day kinds fire at most once per day. */
export type NotificationLedger = Partial<Record<NotificationKind, string>>;

export interface PlannedNotification {
  kind: NotificationKind;
  id: number;
  /** Values for the message text (translated by the app). */
  values: Record<string, number | string>;
  /** When to show it (epoch seconds); `null` = now. */
  atSec: number | null;
}

export interface NotificationPlan {
  /** Show now (each once per day). */
  immediate: PlannedNotification[];
  /** The bedtime reminder to schedule for tonight, or `null` to cancel any pending one. */
  bedtime: PlannedNotification | null;
  /** The ledger after the immediate notifications are sent. */
  ledger: NotificationLedger;
}

/**
 * Epoch seconds of `minOfDay` (minutes after midnight) on local `date` in `timeZone`.
 * Iterates on the zone's offset, so it is DST-safe; a time skipped by a DST jump resolves to the
 * nearest valid instant.
 */
export function localTimeToEpochSec(date: string, minOfDay: number, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const targetDay = Date.UTC(y, m - 1, d) / 86400000;
  let guess = Date.UTC(y, m - 1, d) / 1000 + minOfDay * 60;
  for (let i = 0; i < 4; i++) {
    const localDate = formatDateInTz(guess, timeZone);
    const [ly, lm, ld] = localDate.split('-').map(Number);
    const dayDiff = targetDay - Date.UTC(ly, lm - 1, ld) / 86400000;
    const diffMin = dayDiff * 1440 + (minOfDay - getLocalMinutesOfDay(guess, timeZone));
    if (diffMin === 0) break;
    guess += diffMin * 60;
  }
  return guess;
}

/** Awake this long without a night's sleep, the question is worth asking anyway. */
const ASK_AFTER_AWAKE_HOURS = 24;

/**
 * Whether today's "How do you feel?" is still open: the night is in, or a whole night was skipped.
 * With the band off there is no score to compare an answer with, so it is not asked.
 */
export function asksHowYouFeel(
  data: Pick<DailyOverview, 'sleep' | 'recovery' | 'sleepRating'>,
): boolean {
  return (
    data.sleepRating == null &&
    (data.sleep.hasOvernight ||
      (data.recovery.carried?.awakeHours ?? 0) >= ASK_AFTER_AWAKE_HOURS)
  );
}

/**
 * Decides which notifications to send after a sync, from today's overview:
 * - **How do you feel**: recovery is ready and the user has not answered today. It takes the place of
 *   Recovery ready, so the score does not sway the answer.
 * - **Recovery ready**: last night's sleep is in and recovery is scored.
 * - **Strain target reached**: the running strain has reached the target range.
 * - **Warning signs**: the health monitor is at "alert".
 * - **Bedtime**: a reminder at tonight's planned bedtime (rescheduled on every run).
 * Everything but the bedtime reminder is sent at most once per local day. Pure: the app does the sending.
 */
export function planNotifications(
  overview: Pick<
    DailyOverview,
    | 'date'
    | 'recovery'
    | 'sleep'
    | 'sleepRating'
    | 'targetStrain'
    | 'healthMonitor'
    | 'bedtimePlan'
  >,
  prefs: NotificationPrefs,
  ledger: NotificationLedger,
  nowSec: number,
  timeZone: string,
): NotificationPlan {
  const today = formatDateInTz(nowSec, timeZone);
  const nextLedger: NotificationLedger = { ...ledger };
  const immediate: PlannedNotification[] = [];
  const isToday = overview.date === today;
  const once = (kind: NotificationKind, values: PlannedNotification['values']) => {
    if (ledger[kind] === today) return;
    immediate.push({ kind, id: NOTIFICATION_IDS[kind], values, atSec: null });
    nextLedger[kind] = today;
  };

  if (isToday) {
    if (prefs.sleepCheckIn && asksHowYouFeel(overview)) {
      once('sleep_check_in', {});
      nextLedger.recovery_ready = today;
    } else if (prefs.recoveryReady && overview.sleep.hasOvernight && overview.recovery.score != null) {
      once('recovery_ready', {
        recovery: Math.round(overview.recovery.score),
        sleep: overview.sleep.score != null ? Math.round(overview.sleep.score) : '–',
      });
    }
    const target = overview.targetStrain;
    if (
      prefs.strainTarget &&
      target.minPct > 0 &&
      target.currentPct >= target.minPct &&
      target.progressStatus !== 'below'
    ) {
      once('strain_target', {
        strain: Math.round(target.currentPct),
        min: Math.round(target.minPct),
        max: Math.round(target.maxPct),
      });
    }
    if (prefs.warningSigns && overview.healthMonitor.status === 'alert') {
      once('warning_signs', { count: overview.healthMonitor.flaggedCount });
    }
  }

  let bedtime: PlannedNotification | null = null;
  const plan = overview.bedtimePlan;
  if (prefs.bedtime && isToday && plan) {
    // Evening bedtimes fall on today; after-midnight ones on the morning date.
    const bedDate = plan.bedtimeMin >= 12 * 60 ? today : plan.forDate;
    const atSec = localTimeToEpochSec(bedDate, plan.bedtimeMin, timeZone);
    if (atSec > nowSec) {
      bedtime = {
        kind: 'bedtime',
        id: NOTIFICATION_IDS.bedtime,
        values: { bedtime: plan.bedtimeMin, wake: plan.wakeTimeMin, need: plan.sleepNeedMin },
        atSec,
      };
    }
  }

  return { immediate, bedtime, ledger: nextLedger };
}
