import type { DailyOverview } from './types';

const DISMISSED_KEY = 'miband_pulse_sleep_check_in_dismissed_v1';

/**
 * Whether Today should ask how the user slept: last night has synced, they have not rated it, and
 * they have not closed the question. With no night recorded there is nothing to rate, so a band
 * that was off only shows the missing data banner.
 */
export function asksForSleepRating(
  data: DailyOverview | null,
  isToday: boolean,
  dismissedDate: string | null,
): boolean {
  return Boolean(
    data &&
    isToday &&
    data.sleep.hasOvernight &&
    data.sleepRating == null &&
    dismissedDate !== data.date,
  );
}

export function readDismissedSleepCheckIn(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function storeDismissedSleepCheckIn(date: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, date);
  } catch {
    // Storage unavailable: the dismissal lasts until the app is reopened.
  }
}
