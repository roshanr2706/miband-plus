import type { StoredSleepRow } from '../storage/types.js';
import { getLocalMinutesWithOffset, shiftIsoDate } from '../time/index.js';
import {
  extractEpisodeTzOffsetMin,
  getEpisodeWindow,
  getScheduleEpisodes,
} from './dashboardHelpers.js';
import {
  calculateSleepAnalysis,
  circularStdMin,
  isScheduleSleep,
  REGULARITY_MIN_NIGHTS,
} from './sleep.js';
import { median } from './stats.js';

/** Nights each habit is taken from, and the fewest that can give one. App's own choice. */
export const SLEEP_HABIT_NIGHTS = 14;
export const SLEEP_HABIT_MIN_NIGHTS = 7;
/** How far back those nights may lie: the days Today loads anyway. App's own choice. */
export const SLEEP_HABIT_LOOKBACK_DAYS = 60;

export interface SleepHabits {
  /** Usual minutes to fall asleep; `null` with too few nights that recorded it. */
  latencyMin: number | null;
  /** Usual minutes awake during the main sleep; `null` with too few nights that recorded it. */
  awakeMin: number | null;
}

/**
 * How long this person usually takes to fall asleep and lies awake, as medians over their latest
 * main sleeps up to `date`. One night's reading from a band can be off by an hour or more, so a
 * single night never decides.
 */
export function resolveSleepHabits(
  date: string,
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>,
): SleepHabits {
  const latency: number[] = [];
  const awake: number[] = [];
  for (let i = 0; i <= SLEEP_HABIT_LOOKBACK_DAYS; i++) {
    if (latency.length >= SLEEP_HABIT_NIGHTS && awake.length >= SLEEP_HABIT_NIGHTS) break;
    const episode = primaryEpisodeByDate.get(shiftIsoDate(date, -i));
    if (!episode || !isScheduleSleep(episode)) continue;
    const night = calculateSleepAnalysis(episode);
    if (night.sleepLatencyMin != null && latency.length < SLEEP_HABIT_NIGHTS) {
      latency.push(night.sleepLatencyMin);
    }
    // Without stages or time awake the band recorded no detail, which is not the same as 0 minutes.
    const hasDetail = night.awakeMin > 0 || night.deepMin + night.lightMin + night.remMin > 0;
    if (hasDetail && awake.length < SLEEP_HABIT_NIGHTS) awake.push(night.awakeMin);
  }
  const usual = (values: number[]) =>
    values.length >= SLEEP_HABIT_MIN_NIGHTS ? median(values) : null;
  return { latencyMin: usual(latency), awakeMin: usual(awake) };
}

/** Spread of wake times above which their average says nothing, as with rotating shifts. App's own choice. */
const WAKE_AVERAGE_MAX_SPREAD_MIN = 120;

/**
 * When this person usually gets up for the day (minutes after local midnight): the average end of
 * the day's last main sleep over the 14 days up to `date`, or the latest one when they are more
 * than 2 hours apart. `null` with too few nights.
 */
export function resolveUsualWakeMin(
  date: string,
  sleepByDate: Map<string, StoredSleepRow[]>,
  timeZone: string,
): number | null {
  const wakes: number[] = [];
  for (let i = 13; i >= 0; i--) {
    const parts = getScheduleEpisodes(sleepByDate.get(shiftIsoDate(date, -i)) ?? []);
    if (parts.length === 0) continue;
    const last = parts[parts.length - 1];
    const { endTime } = getEpisodeWindow(last);
    wakes.push(getLocalMinutesWithOffset(endTime, extractEpisodeTzOffsetMin(last), timeZone));
  }
  if (wakes.length < REGULARITY_MIN_NIGHTS) return null;
  const { meanMin, stdMin } = circularStdMin(wakes);
  return stdMin > WAKE_AVERAGE_MAX_SPREAD_MIN ? wakes[wakes.length - 1] : meanMin;
}
