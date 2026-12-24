import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  buildWeeklyPlan,
  buildWeeklyPlanAsync,
  DEFAULT_USER_PROFILE,
  type HeartRateSample,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';
import { latestBandDataAt } from '../analytics/dashboardHelpers.js';

// Synthetic fixtures only. 2026-12-16 is a Wednesday.
const TZ = 'Asia/Taipei';
const USER = 'default';
const TODAY = '2026-12-16';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

/** 23:00 to 07:00, resting HR 52 to 54 bpm, no HRV (as a Smart Band 10 sends it). */
function night(date: string, i: number): StoredSleepRow {
  return {
    date,
    startTime: ts(date, -1),
    endTime: ts(date, 7),
    durationMin: 450,
    deepMin: 90,
    lightMin: 252,
    remMin: 108,
    awakeMin: 20,
    efficiency: 94,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 60,
    tzOffsetMin: 480,
    restHr: 52 + (i % 3),
  };
}

/** A reading every 10 minutes from midnight: 55 bpm asleep, 78 bpm and up awake. */
function dayHr(date: string, slept: boolean): HeartRateSample[] {
  return Array.from({ length: 144 }, (_, i) => ({
    timestamp: ts(date, 0, i * 10),
    bpm: slept && i < 42 ? 55 : 78 + (i % 25),
  }));
}

/** 70 days ending on `TODAY`: `awake` nights have no sleep, `bandOff` days have no data at all. */
function fixture(awake: string[], bandOff: string[] = []) {
  const dates = Array.from({ length: 70 }, (_, i) => shiftIsoDate(TODAY, i - 69));
  const worn = dates.filter((d) => !bandOff.includes(d));
  const rows = worn.filter((d) => !awake.includes(d)).map(night);
  const hr = new Map(worn.map((d) => [d, dayHr(d, !awake.includes(d))]));
  const reader: PulseDataReader = {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: () => new Map(),
    getHeartRateByDateRange: (s, e) => new Map([...hr].filter(([d]) => d >= s && d <= e)),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: (s, e) =>
      new Map(worn.filter((d) => d >= s && d <= e).map((d) => [d, 7000])),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  };
  const asyncReader = Object.fromEntries(
    Object.entries(reader).map(([k, fn]) => [
      k,
      async (...a: unknown[]) => (fn as (...x: unknown[]) => unknown)(...a),
    ]),
  ) as unknown as AsyncPulseDataReader;
  return { reader, asyncReader };
}

const YESTERDAY = shiftIsoDate(TODAY, -1);

describe('a night with no sleep', () => {
  it('has no resting HR, instead of a waking heart rate passed off as one', () => {
    const { reader } = fixture([TODAY]);
    const day = buildDailyOverview(reader, TODAY, TZ);
    expect(day.sleep.hasOvernight).toBe(false);
    expect(day.restingHrBpm).toBeNull();
    // Nothing overnight to score, so recovery is yesterday's run down by the hours awake.
    const yesterday = buildDailyOverview(reader, YESTERDAY, TZ);
    expect(day.recovery.carried?.fromDate).toBe(YESTERDAY);
    expect(day.recovery.score!).toBeLessThan(yesterday.recovery.score!);
    expect(day.recovery.rhrDeltaBpm).toBeNull();
    // No false "resting HR is high" warning.
    expect(day.healthMonitor.status).not.toBe('alert');
    expect(day.summary?.reasons.map((r) => r.code)).toEqual(['awake_long']);
  });

  it('still scores the day\'s strain, against the usual resting HR', () => {
    const { reader } = fixture([TODAY]);
    const day = buildDailyOverview(reader, TODAY, TZ);
    expect(day.strain.strainPct).toBeGreaterThan(0);
    expect(day.strain.restingHrUsed).toBeCloseTo(53, 0);
  });

  it('does not raise the baseline that later mornings are compared with', () => {
    const skipped = [2, 5, 9, 14, 20, 27, 35, 44].map((n) => shiftIsoDate(TODAY, -n));
    const usual = buildDailyOverview(fixture([]).reader, TODAY, TZ);
    const after = buildDailyOverview(fixture(skipped).reader, TODAY, TZ);
    expect(usual.recovery.rhrBaseline!.mean).toBeCloseTo(53, 0);
    expect(after.recovery.rhrBaseline!.mean).toBeCloseTo(53, 0);
    expect(after.recovery.rhrBaseline!.count).toBe(52);
  });

  it.each([
    ['awake last night', [TODAY]],
    ['awake the night before', [YESTERDAY]],
    ['awake 45 hours, over two nights', [YESTERDAY, TODAY]],
  ])('Today and Trends agree, sync and async: %s', async (_name, awake) => {
    const { reader, asyncReader } = fixture(awake);
    const trends = buildTrends(reader, 14, TODAY, USER, TZ);
    expect(await buildTrendsAsync(asyncReader, 14, TODAY, USER, TZ)).toEqual(trends);
    for (const date of [TODAY, YESTERDAY]) {
      const day = buildDailyOverview(reader, date, TZ);
      expect(await buildDailyOverviewAsync(asyncReader, date, TZ)).toEqual(day);
      const p = trends.points.find((x) => x.date === date)!;
      expect({
        rhr: p.restingHrBpm,
        recovery: p.recoveryScore,
        sleep: p.sleepScore,
        strain: p.strainPct,
        kcal: p.activeCalories,
      }).toEqual({
        rhr: day.restingHrBpm,
        recovery: day.recovery.score,
        sleep: day.sleep.score,
        strain: day.strain.strainPct,
        kcal: day.activeCalories,
      });
    }
    expect(trends.trainingLoad).toEqual(buildDailyOverview(reader, TODAY, TZ).trainingLoad);
  });
});

describe('last resting HR', () => {
  it('is the newest earlier value, with its date, when the day has none', () => {
    const { reader } = fixture([YESTERDAY, TODAY]);
    const day = buildDailyOverview(reader, TODAY, TZ);
    const from = shiftIsoDate(TODAY, -2);
    const bpm = buildDailyOverview(reader, from, TZ).restingHrBpm;
    expect(bpm).not.toBeNull();
    expect(day.lastRestingHr).toEqual({ bpm, date: from });
  });

  it('is null when the day has its own value or none was ever recorded', () => {
    expect(buildDailyOverview(fixture([]).reader, TODAY, TZ).lastRestingHr).toBeNull();
    const all = Array.from({ length: 70 }, (_, i) => shiftIsoDate(TODAY, i - 69));
    expect(buildDailyOverview(fixture(all).reader, TODAY, TZ).lastRestingHr).toBeNull();
  });
});

describe('weekly plan around skipped nights and days without the band', () => {
  it('judges bedtime consistency from the last 7 nights, even on a Monday', async () => {
    // Monday 14th: only one night of the new week exists.
    const { reader, asyncReader } = fixture([]);
    const plan = buildWeeklyPlan(reader, '2026-12-14', USER, TZ);
    expect(plan.thisWeek).toMatchObject({ nights: 1, bedtimeNights: 7, bedtimeSpreadMin: 0 });
    expect(plan.thisWeek.met.bedtime).toBe(true);
    expect(await buildWeeklyPlanAsync(asyncReader, '2026-12-14', USER, TZ)).toEqual(plan);
  });

  it('skips over nights without sleep when it reaches back', () => {
    const { reader } = fixture(['2026-12-13', '2026-12-15', TODAY]);
    const plan = buildWeeklyPlan(reader, TODAY, USER, TZ);
    expect(plan.thisWeek).toMatchObject({ nights: 1, bedtimeNights: 7 });
    expect(plan.thisWeek.bedtimeSpreadMin).not.toBeNull();
  });

  it('still uses 7 nights later in the week, and for last week with a skipped night', async () => {
    const { reader, asyncReader } = fixture(['2026-12-09', '2026-12-10']);
    const plan = buildWeeklyPlan(reader, TODAY, USER, TZ);
    expect(plan.thisWeek).toMatchObject({ nights: 3, bedtimeNights: 7 });
    expect(plan.lastWeek).toMatchObject({ nights: 5, bedtimeNights: 7 });
    expect(await buildWeeklyPlanAsync(asyncReader, TODAY, USER, TZ)).toEqual(plan);
  });

  it('looks back 14 days at most', () => {
    const awake = Array.from({ length: 12 }, (_, i) => shiftIsoDate(TODAY, -i));
    const plan = buildWeeklyPlan(fixture(awake).reader, TODAY, USER, TZ);
    expect(plan.thisWeek).toMatchObject({ nights: 0, bedtimeNights: 2, bedtimeSpreadMin: null });
  });

  it('leaves days without the band out of the average strain', () => {
    const plain = buildWeeklyPlan(fixture([]).reader, TODAY, USER, TZ).thisWeek.avgStrainPct!;
    const off = buildWeeklyPlan(fixture([], [YESTERDAY]).reader, TODAY, USER, TZ).thisWeek.avgStrainPct!;
    expect(plain).toBeGreaterThan(0);
    // The other two days alone decide it, so it stays near the usual average instead of halving.
    expect(Math.abs(off - plain)).toBeLessThan(5);
    // A week with no heart rate at all has no average, rather than 0 %.
    const none = fixture([], ['2026-12-14', YESTERDAY, TODAY]).reader;
    const week = buildWeeklyPlan(none, TODAY, USER, TZ).thisWeek;
    expect(week.avgStrainPct).toBeNull();
    expect(week.met.strain).toBeNull();
  });

  it('marks Trends days without heart rate', () => {
    const pts = buildTrends(fixture([], [YESTERDAY]).reader, 7, TODAY, USER, TZ).points;
    expect(pts.map((p) => p.hasHrData)).toEqual([true, true, true, true, true, false, true]);
  });
});

describe('when the band last recorded anything', () => {
  afterEach(() => vi.useRealTimers());

  it('is the newest reading for today, the same from both readers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ts(TODAY, 20) * 1000));
    const { reader, asyncReader } = fixture([], [YESTERDAY, TODAY]);
    const lastWorn = shiftIsoDate(TODAY, -2);
    const day = buildDailyOverview(reader, TODAY, TZ);
    expect(day.lastBandDataAt).toBe(ts(lastWorn, 23, 50));
    expect((await buildDailyOverviewAsync(asyncReader, TODAY, TZ)).lastBandDataAt).toBe(
      day.lastBandDataAt,
    );
    expect(buildDailyOverview(reader, YESTERDAY, TZ).lastBandDataAt).toBeNull();
  });

  it('counts a sleep that is newer than the last reading, and is null with neither', () => {
    const hr = new Map([[TODAY, [{ timestamp: ts(TODAY, 1), bpm: 60 }]]]);
    expect(latestBandDataAt(hr, [{ endTime: ts(TODAY, 7) }])).toBe(ts(TODAY, 7));
    expect(latestBandDataAt(hr, [{ endTime: ts(TODAY, 0) }])).toBe(ts(TODAY, 1));
    expect(latestBandDataAt(new Map(), [])).toBeNull();
  });
});
