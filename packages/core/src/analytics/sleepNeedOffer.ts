import { sleepNeedRange } from '../domain/sleepNeed.js';
import {
  type AsyncPulseDataReader,
  DEFAULT_USER_ID,
  type PulseDataReader,
  type StoredSleepRow,
  type UserProfileSettings,
} from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import { clipOverlappingDurationMin, dedupeStoredSleepRows } from './sleep.js';

/**
 * A person's own 75th percentile of daily sleep related better to alertness, mood and heart
 * measures than a fixed limit did (462 adults wearing rings for up to a year, press release and
 * preprint abstract read), and a month of nights was enough to set it.
 */
const OFFER_PERCENTILE = 0.75;
const OFFER_MIN_NIGHTS = 30;
/** App's own choices: how far back to look, and the smallest step worth offering. */
const OFFER_LOOKBACK_DAYS = 90;
const OFFER_STEP_MIN = 15;

/** A higher sleep goal suggested from the person's own nights. Only ever offered, never applied. */
export interface SleepNeedOffer {
  needMin: number;
  /** Nights it is based on. */
  nights: number;
}

/** The `p` quantile (0–1) of a non-empty list, interpolated between the two nearest values. */
function quantile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  return sorted[lo] + ((sorted[lo + 1] ?? sorted[lo]) - sorted[lo]) * (pos - lo);
}

/**
 * The sleep goal to suggest for these days' sleep (minutes), or null when there is nothing to
 * suggest: too few nights, not at least 15 minutes above the current goal, or a value below what
 * is recommended for the age. Never above that range, and never lower than the current goal,
 * because sleeping little for a long time does not show that someone needs little.
 */
export function suggestSleepNeed(
  dailySleepMin: number[],
  currentNeedMin: number,
  age: number,
): number | null {
  if (dailySleepMin.length < OFFER_MIN_NIGHTS) return null;
  const own = quantile(dailySleepMin, OFFER_PERCENTILE);
  if (own < currentNeedMin + OFFER_STEP_MIN) return null;
  const { min, max } = sleepNeedRange(age);
  const needMin = Math.min(max, Math.round(own / OFFER_STEP_MIN) * OFFER_STEP_MIN);
  return needMin >= min && needMin >= currentNeedMin + OFFER_STEP_MIN ? needMin : null;
}

/**
 * Minutes slept on each day, naps included. A day that follows one without sleep is left out: a
 * long sleep after a skipped night shows what was owed, not what is needed (Kitamura 2016).
 */
function dailySleepMinutes(rows: StoredSleepRow[]): number[] {
  const byDate = new Map<string, StoredSleepRow[]>();
  for (const row of dedupeStoredSleepRows(rows)) {
    byDate.set(row.date, [...(byDate.get(row.date) ?? []), row]);
  }
  return [...byDate]
    .filter(([date]) => byDate.has(shiftIsoDate(date, -1)))
    .map(([, day]) => clipOverlappingDurationMin(day))
    .filter((min) => min > 0);
}

/** The loaded days end yesterday, because today's sleep may not be complete. */
function offerWindow(today: string): [string, string] {
  return [shiftIsoDate(today, -OFFER_LOOKBACK_DAYS), shiftIsoDate(today, -1)];
}

function offerFrom(rows: StoredSleepRow[], profile: UserProfileSettings): SleepNeedOffer | null {
  const days = dailySleepMinutes(rows);
  const needMin = suggestSleepNeed(days, profile.baseSleepNeedMin, profile.age);
  return needMin == null ? null : { needMin, nights: days.length };
}

/** The offer shown next to the sleep goal in Settings, from the 90 days before `today`. */
export function buildSleepNeedOffer(
  db: Pick<PulseDataReader, 'getUserProfile' | 'getSleepSessionsByDateRange'>,
  today: string,
  userId = DEFAULT_USER_ID,
): SleepNeedOffer | null {
  const rows = db.getSleepSessionsByDateRange(...offerWindow(today), userId);
  return offerFrom(rows, db.getUserProfile(userId));
}

/** Async variant of `buildSleepNeedOffer` for the mobile SQLite store. */
export async function buildSleepNeedOfferAsync(
  db: Pick<AsyncPulseDataReader, 'getUserProfile' | 'getSleepSessionsByDateRange'>,
  today: string,
  userId = DEFAULT_USER_ID,
): Promise<SleepNeedOffer | null> {
  const rows = await db.getSleepSessionsByDateRange(...offerWindow(today), userId);
  return offerFrom(rows, await db.getUserProfile(userId));
}
