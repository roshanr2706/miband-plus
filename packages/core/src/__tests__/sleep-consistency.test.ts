import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  calculateSleepAnalysis,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  type StoredSleepRow,
} from '../index.js';
import { resolveSleepRegularityForDate } from '../analytics/dashboardHelpers.js';

// Synthetic nights only (UTC+8).
const TZ = 'Asia/Taipei';
const END = '2026-12-12';
const shift = (iso: string, d: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
/** Night ending on `date`: bed at `bedMin` minutes after 22:00 the evening before, 7.5 h asleep. */
function night(date: string, bedMin: number, durMin = 450): StoredSleepRow {
  const start = Math.floor(Date.parse(`${shift(date, -1)}T22:00:00+08:00`) / 1000) + bedMin * 60;
  const end = start + durMin * 60;
  return {
    date,
    startTime: start,
    endTime: end,
    durationMin: durMin,
    deepMin: Math.round(durMin * 0.2),
    lightMin: Math.round(durMin * 0.56),
    remMin: Math.round(durMin * 0.24),
    awakeMin: 10,
    efficiency: 93,
    stages: [],
    avgHrvMs: 50,
    minHrvMs: 40,
    maxHrvMs: 62,
    hrvAnalysisTimeSec: start + 3600,
    avgHr: 55,
    inBedStartTs: start - 600,
    inBedEndTs: end + 300,
    tzOffsetMin: 480,
  };
}
const dates = Array.from({ length: 30 }, (_, i) => shift(END, i - 29));
// Regular sleeper: within ±10 min. Irregular: bedtime swings by up to 3 h.
const regular = dates.map((d, i) => night(d, 30 + ((i * 7) % 21) - 10));
const irregular = dates.map((d, i) => night(d, [0, 180, 30, 150, 60, 120, 90][i % 7]));

describe('consistency in the sleep score', () => {
  it('keeps the original score without a consistency score', () => {
    const rows = [regular[29]];
    expect(calculateSleepAnalysis(rows, 450, 0, 0, null)).toEqual(calculateSleepAnalysis(rows, 450));
  });

  it('counts consistency as 20% and still respects the duration cap', () => {
    const rows = [regular[29]];
    const base = calculateSleepAnalysis(rows, 450).score!;
    const steady = calculateSleepAnalysis(rows, 450, 0, 0, 100).score!;
    const erratic = calculateSleepAnalysis(rows, 450, 0, 0, 0).score!;
    expect(steady - erratic).toBe(20);
    expect(Math.abs(steady - base)).toBeLessThanOrEqual(10);
    // A short night cannot be lifted above its duration cap by perfect consistency.
    const short = [night(END, 30, 240)];
    const shortBase = calculateSleepAnalysis(short, 450).score!;
    const shortSteady = calculateSleepAnalysis(short, 450, 0, 0, 100).score!;
    expect(shortSteady).toBeLessThanOrEqual(Math.round((240 / 450) * 100 + 2));
    expect(shortSteady).toBeGreaterThanOrEqual(shortBase);
  });

  it('needs at least 4 nights in the last 14 before it counts', () => {
    const byDate = new Map(regular.slice(-3).map((r) => [r.date, [r]]));
    expect(resolveSleepRegularityForDate(END, byDate, TZ)).toBeNull();
    const four = new Map(regular.slice(-4).map((r) => [r.date, [r]]));
    expect(resolveSleepRegularityForDate(END, four, TZ)?.sampleDays).toBe(4);
  });

  it('gives a regular sleeper a higher score than an irregular one with the same nights', () => {
    const reg = new Map(regular.map((r) => [r.date, [r]]));
    const irr = new Map(irregular.map((r) => [r.date, [r]]));
    const regScore = resolveSleepRegularityForDate(END, reg, TZ)!.score;
    const irrScore = resolveSleepRegularityForDate(END, irr, TZ)!.score;
    expect(regScore).toBeGreaterThan(90);
    expect(irrScore).toBeLessThan(60);
  });

  it('Today and Trends (sync and async) give the same sleep score per date', async () => {
    const profile = { ...DEFAULT_USER_PROFILE, age: 34 };
    const reader: PulseDataReader = {
      getUserProfile: () => profile,
      getSleepSessionsByDateRange: (s, e) => irregular.filter((r) => r.date >= s && r.date <= e),
      getRestingHrRange: (s, e) => new Map(dates.filter((d) => d >= s && d <= e).map((d) => [d, 55])),
      getHeartRateByDateRange: () => new Map(),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map(),
      getCaloriesByDateRange: () => new Map(),
      getWorkoutsByDateRange: () => [],
    };
    const asyncReader: AsyncPulseDataReader = {
      getUserProfile: async () => reader.getUserProfile(),
      getSleepSessionsByDateRange: async (s, e) => reader.getSleepSessionsByDateRange(s, e),
      getRestingHrRange: async (s, e) => reader.getRestingHrRange(s, e),
      getHeartRateByDateRange: async (s, e) => reader.getHeartRateByDateRange(s, e),
      getSpO2ByDateRange: async (s, e) => reader.getSpO2ByDateRange(s, e),
      getSpO2SamplesByTimestampRange: async (s, e) => reader.getSpO2SamplesByTimestampRange(s, e),
      getStepsByDateRange: async (s, e) => reader.getStepsByDateRange(s, e),
      getCaloriesByDateRange: async (s, e) => reader.getCaloriesByDateRange(s, e),
      getWorkoutsByDateRange: async (s, e) => reader.getWorkoutsByDateRange(s, e),
    };
    const trends = buildTrends(reader, 7, END, undefined, TZ);
    expect(await buildTrendsAsync(asyncReader, 7, END, undefined, TZ)).toEqual(trends);
    for (const p of trends.points) {
      const today = buildDailyOverview(reader, p.date, TZ);
      expect(await buildDailyOverviewAsync(asyncReader, p.date, TZ)).toEqual(today);
      expect(p.sleepScore).toBe(today.sleep.score);
      expect(p.recoveryScore).toBe(today.recovery.score);
      // The irregular schedule is really counted: the score is below the no-consistency score.
      const plain = calculateSleepAnalysis(
        irregular.filter((r) => r.date === p.date),
        profile.baseSleepNeedMin,
      ).score!;
      expect(today.sleep.regularity).not.toBeNull();
      expect(today.sleep.score!).toBeLessThan(plain + 1);
    }
  });
});
