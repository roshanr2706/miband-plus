import type { SpO2Sample } from '../domain/types.js';
import type { StoredSleepRow, StoredWorkoutRow } from '../storage/types.js';
import {
  buildDateList,
  formatDateInTz,
  getLocalHourInTz,
  shiftIsoDate,
} from '../time/index.js';
import {
  getEpisodeWindow,
  sliceSpO2ByTimestampRange,
  summarizeWorkoutSpO2,
  type WorkoutSummary,
} from './dashboardHelpers.js';
import { CARRY_EXTRA_DAYS, CARRY_MAX_AWAKE_DATES } from './carryover.js';
import { LOAD_HISTORY_DAYS } from './wornDays.js';
import { OBSERVED_MAX_HR_WINDOW_DAYS } from './strain.js';
import { VITALS_BASELINE_DAYS } from './nightlyVitals.js';

export interface DailyQueryWindow {
  todayInTz: string;
  nowHourInTz: number;
  effectiveDate: string;
  baselineStart: string;
  baselineDates: string[];
  /** First day of sleep and resting HR to load: the baseline plus the carry look-back. */
  historyStart: string;
  /** First day of workouts to load: far enough back for the observed max HR and the strain ceiling. */
  workoutStart: string;
  sleepFetchStart: string;
  sleepFetchEnd: string;
  /** First day of daily heart-rate summaries: the load history behind strain and training load. */
  hrSummaryStart: string;
  /** First day of raw heart rate: the carry look-back. */
  hrFetchStart: string;
  /** Heart rate runs one day past the date, for effort after midnight and before bed. */
  hrFetchEnd: string;
  /** Earlier nights to load SpO2 for: the baselines of the date and of a night carried into it. */
  spo2Dates: string[];
  spo2BatchStart: string;
  spo2BatchEnd: string;
}

export interface TrendsQueryWindow {
  clampedDays: number;
  todayInTz: string;
  nowHourInTz: number;
  dates: string[];
  evalDates: string[];
  /** First day of sleep and resting HR to load: the baselines plus the carry look-back. */
  historyStart: string;
  /** First day of workouts to load: far enough back for the observed max HR and the strain ceiling of the first date. */
  workoutStart: string;
  sleepFetchStart: string;
  sleepFetchEnd: string;
  /** First day of daily heart-rate summaries: the load history of the first evaluated date. */
  hrSummaryStart: string;
  /** First day of raw heart rate: the carry look-back of the first evaluated date. */
  hrFetchStart: string;
  /** Heart rate runs one day past the range, for effort after midnight and before bed. */
  hrFetchEnd: string;
  /**
   * Dates to load overnight SpO2 for: the evaluated ones, those a recovery can be carried from,
   * and the baseline nights before them.
   */
  spo2Dates: string[];
  spo2BatchStart: string;
  spo2BatchEnd: string;
}

/**
 * Date ranges the Today screen needs for `targetDate` (empty means today in `timeZone`): the
 * 60-day baseline before it, sleep one day either side so split nights are whole, the load
 * history (`LOAD_HISTORY_DAYS`, summarised) and a matching SpO2 batch range. `nowSec` is injectable
 * for tests.
 */
export function planDailyQueryWindow(
  targetDate: string,
  timeZone: string,
  nowSec = Math.floor(Date.now() / 1000),
): DailyQueryWindow {
  const todayInTz = formatDateInTz(nowSec, timeZone);
  const nowHourInTz = getLocalHourInTz(nowSec, timeZone);
  const effectiveDate = targetDate || todayInTz;
  const baselineStart = shiftIsoDate(effectiveDate, -60);
  const baselineDates = buildDateList(shiftIsoDate(effectiveDate, -1), 60);
  const historyStart = shiftIsoDate(baselineStart, -CARRY_EXTRA_DAYS);
  const sleepFetchStart = shiftIsoDate(historyStart, -1);
  const sleepFetchEnd = shiftIsoDate(effectiveDate, 1);
  const spo2Dates = buildDateList(
    shiftIsoDate(effectiveDate, -1),
    VITALS_BASELINE_DAYS + CARRY_MAX_AWAKE_DATES,
  );
  return {
    todayInTz,
    nowHourInTz,
    effectiveDate,
    baselineStart,
    baselineDates,
    historyStart,
    workoutStart: shiftIsoDate(effectiveDate, -OBSERVED_MAX_HR_WINDOW_DAYS),
    sleepFetchStart,
    sleepFetchEnd,
    hrSummaryStart: shiftIsoDate(effectiveDate, -LOAD_HISTORY_DAYS),
    hrFetchStart: shiftIsoDate(effectiveDate, -CARRY_EXTRA_DAYS),
    hrFetchEnd: sleepFetchEnd,
    spo2Dates,
    spo2BatchStart: shiftIsoDate(spo2Dates[0], -1),
    spo2BatchEnd: shiftIsoDate(effectiveDate, 1),
  };
}

/**
 * Date ranges for a Trends request. `days` is clamped to 7–90 (default 30). Scores are evaluated
 * over at least 31 days so 30-day comparisons have data, each with its own 60-day baseline, so
 * fetches start 60 days (and the carry look-back) before the first evaluated date. `nowSec` is injectable for tests.
 */
export function planTrendsQueryWindow(
  days: number,
  endDate: string,
  timeZone: string,
  nowSec = Math.floor(Date.now() / 1000),
): TrendsQueryWindow {
  const safeDays = Number.isFinite(days) ? Math.round(days) : 30;
  const clampedDays = Math.min(90, Math.max(7, safeDays));
  const dates = buildDateList(endDate, clampedDays);
  const evalDates = buildDateList(endDate, Math.max(clampedDays, 31));
  const historyStart = shiftIsoDate(evalDates[0], -(60 + CARRY_EXTRA_DAYS));
  const sleepFetchStart = shiftIsoDate(historyStart, -1);
  const sleepFetchEnd = shiftIsoDate(endDate, 1);
  const spo2Dates = buildDateList(
    endDate,
    evalDates.length + CARRY_MAX_AWAKE_DATES + VITALS_BASELINE_DAYS,
  );
  const todayInTz = formatDateInTz(nowSec, timeZone);
  const nowHourInTz = getLocalHourInTz(nowSec, timeZone);
  return {
    clampedDays,
    todayInTz,
    nowHourInTz,
    dates,
    evalDates,
    historyStart,
    workoutStart: shiftIsoDate(evalDates[0], -OBSERVED_MAX_HR_WINDOW_DAYS),
    sleepFetchStart,
    sleepFetchEnd,
    hrSummaryStart: shiftIsoDate(evalDates[0], -LOAD_HISTORY_DAYS),
    hrFetchStart: shiftIsoDate(evalDates[0], -CARRY_EXTRA_DAYS),
    hrFetchEnd: sleepFetchEnd,
    spo2Dates,
    spo2BatchStart: shiftIsoDate(spo2Dates[0], -1),
    spo2BatchEnd: shiftIsoDate(endDate, 1),
  };
}

/**
 * Splits one batched SpO2 query into what the Today screen needs: tonight's overnight readings,
 * each baseline night's readings (main sleep window per date) and today's workouts with their
 * SpO2 summary (30 minutes of padding each side).
 */
export function assembleDailySpo2FromBatch(
  batchedSpo2: SpO2Sample[],
  overnightWindow: { startTime: number; endTime: number } | null,
  baselineDates: string[],
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>,
  rawTodayWorkouts: StoredWorkoutRow[],
): {
  overnightSpo2Vals: number[];
  baselineOvernightSpo2ByDate: Map<string, number[]>;
  todayWorkouts: WorkoutSummary[];
} {
  const overnightSpo2Vals = overnightWindow
    ? sliceSpO2ByTimestampRange(batchedSpo2, overnightWindow.startTime, overnightWindow.endTime)
    : [];
  const baselineOvernightSpo2ByDate = new Map<string, number[]>();
  for (const d of baselineDates) {
    const ep = primaryEpisodeByDate.get(d);
    if (ep) {
      const win = getEpisodeWindow(ep);
      baselineOvernightSpo2ByDate.set(
        d,
        sliceSpO2ByTimestampRange(batchedSpo2, win.startTime, win.endTime),
      );
    }
  }
  const todayWorkouts = rawTodayWorkouts.map((w) =>
    summarizeWorkoutSpO2(
      w,
      sliceSpO2ByTimestampRange(batchedSpo2, w.startTime - 1800, w.endTime + 1800),
    ),
  );
  return { overnightSpo2Vals, baselineOvernightSpo2ByDate, todayWorkouts };
}

/**
 * Splits one batched SpO2 query into the overnight readings for each evaluated date (main sleep
 * window) and the range's workouts with their SpO2 summary (30 minutes of padding each side).
 */
export function assembleTrendsSpo2FromBatch(
  batchedSpo2: SpO2Sample[],
  evalDates: string[],
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>,
  rawRangeWorkouts: StoredWorkoutRow[],
): {
  overnightSpo2ByDate: Map<string, number[]>;
  rangeWorkouts: WorkoutSummary[];
} {
  const overnightSpo2ByDate = new Map<string, number[]>();
  for (const d of evalDates) {
    const primaryEp = primaryEpisodeByDate.get(d);
    if (primaryEp) {
      const win = getEpisodeWindow(primaryEp);
      overnightSpo2ByDate.set(
        d,
        sliceSpO2ByTimestampRange(batchedSpo2, win.startTime, win.endTime),
      );
    }
  }
  const rangeWorkouts = rawRangeWorkouts.map((w) =>
    summarizeWorkoutSpO2(
      w,
      sliceSpO2ByTimestampRange(batchedSpo2, w.startTime - 1800, w.endTime + 1800),
    ),
  );
  return { overnightSpo2ByDate, rangeWorkouts };
}
