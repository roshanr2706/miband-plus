import type { HeartRateSample } from '../domain/types.js';
import type { AsyncPulseDataReader, DayHrSummary, PulseDataReader } from '../storage/types.js';
import { cleanHrSamples, forEachHrSlice, OFF_WRIST_GAP_SEC } from './hrSlices.js';
import { createEffortMeter, type EffortTotals, type StrainOptions } from './strain.js';

/** The same summary as `buildDayHrSummarySql`, from raw readings of one date. */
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
    minutesByBpm: [...secByBpm].map(([bpm, sec]) => [bpm, sec / 60]),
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

/** Day summaries by date, from raw readings when the reader cannot sum them up itself. */
export function loadDayHrSummaries(
  db: PulseDataReader,
  startDate: string,
  endDate: string,
  userId: string,
): Map<string, DayHrSummary> {
  return db.getDayHrSummaryByDateRange
    ? byDate(db.getDayHrSummaryByDateRange(startDate, endDate, userId))
    : fromRaw(db.getHeartRateByDateRange(startDate, endDate, userId));
}

/** Async variant of `loadDayHrSummaries`. */
export async function loadDayHrSummariesAsync(
  db: AsyncPulseDataReader,
  startDate: string,
  endDate: string,
  userId: string,
): Promise<Map<string, DayHrSummary>> {
  return db.getDayHrSummaryByDateRange
    ? byDate(await db.getDayHrSummaryByDateRange(startDate, endDate, userId))
    : fromRaw(await db.getHeartRateByDateRange(startDate, endDate, userId));
}
