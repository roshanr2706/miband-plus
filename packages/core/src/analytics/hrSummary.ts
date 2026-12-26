import type { HeartRateSample } from '../domain/types.js';
import type { AsyncPulseDataReader, DayHrSummary, PulseDataReader } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import { cleanHrSamples, forEachHrSlice, OFF_WRIST_GAP_SEC } from './hrSlices.js';
import { createEffortMeter, type EffortTotals, type StrainOptions } from './strain.js';

/** The same summary as `DAY_HR_SUMMARY_SQL`, bit for bit, from raw readings of one date. */
export function summarizeDayHr(date: string, samples: HeartRateSample[]): DayHrSummary {
  const secByBpm = new Map<number, number>();
  let wornSec = 0;
  forEachHrSlice(cleanHrSamples(samples), (bpm, sliceSec, gapSec) => {
    secByBpm.set(bpm, (secByBpm.get(bpm) ?? 0) + sliceSec);
    wornSec += Math.min(OFF_WRIST_GAP_SEC, gapSec);
  });
  return {
    date,
    wornMin: wornSec / 60,
    minutesByBpm: [...secByBpm].sort((a, b) => a[0] - b[0]).map(([bpm, sec]) => [bpm, sec / 60]),
  };
}

/** TRIMP and zone minutes of a summarised day, as `calculateDailyStrain` scores its readings. */
export function effortFromSummary(
  summary: DayHrSummary,
  restingHr: number,
  maxHr: number,
  sex: StrainOptions['sex'],
): EffortTotals {
  const meter = createEffortMeter(restingHr, maxHr, sex);
  for (const [bpm, minutes] of summary.minutesByBpm) meter.add(bpm, minutes);
  return meter.result();
}

/** TRIMP of a summarised day. */
export function trimpFromSummary(
  summary: DayHrSummary,
  restingHr: number,
  maxHr: number,
  sex: StrainOptions['sex'],
): number {
  return effortFromSummary(summary, restingHr, maxHr, sex).trimp;
}

const byDate = (rows: DayHrSummary[]) => new Map(rows.map((r) => [r.date, r]));
const fromRaw = (hr: Map<string, HeartRateSample[]>) =>
  new Map([...hr].map(([date, samples]) => [date, summarizeDayHr(date, samples)]));

/** First day of the load history, and the later day from which its raw readings are loaded anyway. */
interface HrSummaryWindow {
  hrSummaryStart: string;
  hrFetchStart: string;
}

/** `older` with the days up to `endDate` added, worked out from the readings already loaded. */
function withRecentDays(
  older: Map<string, DayHrSummary>,
  hrByDate: Map<string, HeartRateSample[]>,
  endDate: string,
): Map<string, DayHrSummary> {
  for (const [date, samples] of hrByDate) {
    if (date > endDate) continue;
    const summary = summarizeDayHr(date, samples);
    // A date without a usable reading has no row in the database query either.
    if (summary.minutesByBpm.length > 0) older.set(date, summary);
  }
  return older;
}

/**
 * Day summaries by date up to `endDate`. Only the days before `hrFetchStart` are asked for, from the
 * reader's own summaries or from raw readings when it has none; the later ones are in `hrByDate`.
 */
export function loadDayHrSummaries(
  db: PulseDataReader,
  window: HrSummaryWindow,
  hrByDate: Map<string, HeartRateSample[]>,
  endDate: string,
  userId: string,
): Map<string, DayHrSummary> {
  const startDate = window.hrSummaryStart;
  const lastOlder = shiftIsoDate(window.hrFetchStart, -1);
  const older = db.getDayHrSummaryByDateRange
    ? byDate(db.getDayHrSummaryByDateRange(startDate, lastOlder, userId))
    : fromRaw(db.getHeartRateByDateRange(startDate, lastOlder, userId));
  return withRecentDays(older, hrByDate, endDate);
}

/** Async variant of `loadDayHrSummaries`. */
export async function loadDayHrSummariesAsync(
  db: AsyncPulseDataReader,
  window: HrSummaryWindow,
  hrByDate: Promise<Map<string, HeartRateSample[]>>,
  endDate: string,
  userId: string,
): Promise<Map<string, DayHrSummary>> {
  const startDate = window.hrSummaryStart;
  const lastOlder = shiftIsoDate(window.hrFetchStart, -1);
  const [older, recent] = await Promise.all([
    db.getDayHrSummaryByDateRange
      ? db.getDayHrSummaryByDateRange(startDate, lastOlder, userId).then(byDate)
      : db.getHeartRateByDateRange(startDate, lastOlder, userId).then(fromRaw),
    hrByDate,
  ]);
  return withRecentDays(older, recent, endDate);
}
