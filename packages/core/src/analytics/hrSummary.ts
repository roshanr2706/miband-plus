import type { HeartRateSample, StrengthSession } from '../domain/types.js';
import type { AsyncPulseDataReader, DayHrSummary, PulseDataReader } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import { cleanHrSamples, forEachHrSlice, OFF_WRIST_GAP_SEC } from './hrSlices.js';
import { createEffortMeter, type EffortTotals, missedLiftingTrimp, type StrainOptions } from './strain.js';

const toMinutes = (secByBpm: Map<number, number>): Array<[number, number]> =>
  [...secByBpm].sort((a, b) => a[0] - b[0]).map(([bpm, sec]) => [bpm, sec / 60]);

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
    minutesByBpm: toMinutes(secByBpm),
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
  for (const { session, minutesByBpm } of summary.lifts ?? []) {
    const during = createEffortMeter(restingHr, maxHr, sex);
    for (const [bpm, minutes] of minutesByBpm) during.add(bpm, minutes);
    meter.addLoad(missedLiftingTrimp(session, during.result().trimp, sex));
  }
  return meter.result();
}

const byDate = (rows: DayHrSummary[]) => new Map(rows.map((r) => [r.date, r]));
const fromRaw = (hr: Map<string, HeartRateSample[]>) =>
  new Map([...hr].map(([date, samples]) => [date, summarizeDayHr(date, samples)]));

/** Rated sessions by date: the only ones that can add load. */
function ratedLiftsByDate(
  sessions: StrengthSession[] | undefined,
  startDate: string,
  endDate: string,
): Map<string, StrengthSession[]> {
  const out = new Map<string, StrengthSession[]>();
  for (const s of sessions ?? []) {
    if (s.effort == null || s.date < startDate || s.date > endDate) continue;
    out.set(s.date, [...(out.get(s.date) ?? []), s]);
  }
  return out;
}

/** Adds each day's strength sessions with the heart rate during them. A day off the wrist counts too. */
function addLifts(
  summaries: Map<string, DayHrSummary>,
  lifts: Map<string, StrengthSession[]>,
  samplesOf: (date: string) => HeartRateSample[],
): Map<string, DayHrSummary> {
  for (const [date, sessions] of lifts) {
    const samples = cleanHrSamples(samplesOf(date));
    summaries.set(date, {
      ...(summaries.get(date) ?? { date, wornMin: 0, minutesByBpm: [] }),
      lifts: sessions.map((session) => {
        const secByBpm = new Map<number, number>();
        forEachHrSlice(samples, (bpm, sliceSec, _gapSec, ts) => {
          if (ts < session.startTime || ts > session.endTime) return;
          secByBpm.set(bpm, (secByBpm.get(bpm) ?? 0) + sliceSec);
        });
        return { session, minutesByBpm: toMinutes(secByBpm) };
      }),
    });
  }
  return summaries;
}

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
 * Earlier days with a strength session are read in full, one by one, because there are few.
 */
export function loadDayHrSummaries(
  db: PulseDataReader,
  window: HrSummaryWindow,
  hrByDate: Map<string, HeartRateSample[]>,
  endDate: string,
  userId: string,
  strengthSessions?: StrengthSession[],
): Map<string, DayHrSummary> {
  const startDate = window.hrSummaryStart;
  const lastOlder = shiftIsoDate(window.hrFetchStart, -1);
  const older = db.getDayHrSummaryByDateRange
    ? byDate(db.getDayHrSummaryByDateRange(startDate, lastOlder, userId))
    : fromRaw(db.getHeartRateByDateRange(startDate, lastOlder, userId));
  return addLifts(
    withRecentDays(older, hrByDate, endDate),
    ratedLiftsByDate(strengthSessions, startDate, endDate),
    (date) =>
      (date <= lastOlder ? db.getHeartRateByDateRange(date, date, userId) : hrByDate).get(date) ?? [],
  );
}

/** Async variant of `loadDayHrSummaries`. */
export async function loadDayHrSummariesAsync(
  db: AsyncPulseDataReader,
  window: HrSummaryWindow,
  hrByDate: Promise<Map<string, HeartRateSample[]>>,
  endDate: string,
  userId: string,
  strengthSessions?: Promise<StrengthSession[]>,
): Promise<Map<string, DayHrSummary>> {
  const startDate = window.hrSummaryStart;
  const lastOlder = shiftIsoDate(window.hrFetchStart, -1);
  const [older, recent] = await Promise.all([
    db.getDayHrSummaryByDateRange
      ? db.getDayHrSummaryByDateRange(startDate, lastOlder, userId).then(byDate)
      : db.getHeartRateByDateRange(startDate, lastOlder, userId).then(fromRaw),
    hrByDate,
  ]);
  const lifts = ratedLiftsByDate(await strengthSessions, startDate, endDate);
  const early = new Map<string, HeartRateSample[]>();
  for (const day of await Promise.all(
    [...lifts.keys()]
      .filter((date) => date <= lastOlder)
      .map((date) => db.getHeartRateByDateRange(date, date, userId)),
  )) {
    for (const [date, samples] of day) early.set(date, samples);
  }
  return addLifts(
    withRecentDays(older, recent, endDate),
    lifts,
    (date) => early.get(date) ?? recent.get(date) ?? [],
  );
}
