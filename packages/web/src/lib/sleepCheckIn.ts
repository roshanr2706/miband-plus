import { asksHowYouFeel } from '@miband-pulse/core';
import type { DailyOverview } from './types';

const DISMISSED_KEY = 'miband_pulse_sleep_check_in_dismissed_v1';

/** Whether Today should ask how the user feels: the question is open and they have not closed it. */
export function asksForSleepRating(
  data: DailyOverview | null,
  isToday: boolean,
  dismissedDate: string | null,
): boolean {
  return Boolean(data && isToday && asksHowYouFeel(data) && dismissedDate !== data.date);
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
