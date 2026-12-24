import { formatClockHm, formatShortDate } from './format';
import type { DailyOverview } from './types';

/** A sync that finds nothing newer than this from the band is worth a reminder. */
export const BAND_GAP_MIN_SEC = 6 * 3600;

const DISMISSED_KEY = 'miband_pulse_band_gap_dismissed_v1';

/**
 * When the band last recorded anything, if the last successful sync found nothing newer for 6
 * hours or more; otherwise null. The band was off, or its data is still waiting in Mi Fitness.
 * `data` must be today's overview: past days carry no `lastBandDataAt`, so they never match.
 */
export function bandGapSince(data: DailyOverview | null, syncing: boolean): number | null {
  if (!data || syncing || data.miConnected === false) return null;
  const { lastSyncAt, lastSyncStatus } = data.syncStatus ?? {};
  if (lastSyncAt == null || lastSyncStatus !== 'ok' || data.lastBandDataAt == null) return null;
  return lastSyncAt - data.lastBandDataAt >= BAND_GAP_MIN_SEC ? data.lastBandDataAt : null;
}

/** One dismissal covers this gap for the rest of the day; new band data or a new day resets it. */
export function bandGapKey(since: number, todayDate: string): string {
  return `${todayDate}:${since}`;
}

export function readDismissedBandGap(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function storeDismissedBandGap(key: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, key);
  } catch {
    // Storage unavailable: the dismissal lasts until the app is reopened.
  }
}

/** "23:10" for a time on `todayDate`, else with its date: "Dec 22, 23:10". */
export function formatGapSince(since: number, todayDate: string, intlLocale: string): string {
  const d = new Date(since * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const clock = formatClockHm(since);
  return date === todayDate ? clock : `${formatShortDate(date, intlLocale)}, ${clock}`;
}
