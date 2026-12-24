import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  BODY_AGE_WEEKS,
  buildBodyAge,
  buildBodyAgeAsync,
  buildTrends,
  DEFAULT_USER_PROFILE,
  estimateBodyAge,
  factorYears,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';

describe('factorYears', () => {
  it('is neutral at the reference values and capped at the ends', () => {
    expect(factorYears('restingHr', 60)).toBe(0);
    expect(factorYears('restingHr', 50)).toBe(-2);
    expect(factorYears('restingHr', 90)).toBe(3);
    expect(factorYears('sleepRegularity', 70)).toBe(0);
    expect(factorYears('sleepRegularity', 100)).toBe(-2);
    expect(factorYears('sleepRegularity', 40)).toBe(2);
    expect(factorYears('steps', 7000)).toBe(0);
    expect(factorYears('steps', 3000)).toBe(2);
    expect(factorYears('steps', 9000)).toBe(-1);
    expect(factorYears('steps', 20000)).toBe(-1.5);
    expect(factorYears('cardio', 75)).toBe(0);
    expect(factorYears('cardio', 0)).toBe(1);
    expect(factorYears('cardio', 150)).toBe(-1);
    expect(factorYears('cardio', 600)).toBe(-2);
  });
});

describe('estimateBodyAge', () => {
  const base = { date: '2026-12-12', actualAge: 40, fitnessAge: null, restingHrBpm: null, sleepRegularityScore: null, avgSteps: null, weeklyCardioMin: null };

  it('starts halfway to fitness age when there is one, else at real age', () => {
    expect(estimateBodyAge(base)).toMatchObject({ bodyAge: 40, baseSource: 'age', factorsAvailable: 0 });
    expect(estimateBodyAge({ ...base, fitnessAge: 34 })).toMatchObject({ bodyAge: 37, base: 37, baseSource: 'fitness_age' });
    expect(estimateBodyAge({ ...base, fitnessAge: 55 })).toMatchObject({ bodyAge: 47.5, baseSource: 'fitness_age' });
  });

  it('stays within 12 years of real age', () => {
    const fit = { ...base, actualAge: 32, fitnessAge: 12, restingHrBpm: 45, sleepRegularityScore: 100, avgSteps: 15000, weeklyCardioMin: 300 };
    expect(estimateBodyAge(fit).bodyAge).toBe(20); // 22 − 8 = 14, held at 32 − 12
    expect(estimateBodyAge({ ...fit, actualAge: 20, fitnessAge: null }).bodyAge).toBe(15);
  });

  it('adds up the factors and caps the total adjustment at 8 years', () => {
    const good = estimateBodyAge({ ...base, fitnessAge: 36, restingHrBpm: 50, sleepRegularityScore: 85, avgSteps: 11000, weeklyCardioMin: 160 });
    // base 38; −2 −1 −1.5 −1.1 = −5.6
    expect(good.base).toBe(38);
    expect(good.bodyAge).toBe(32.4);
    expect(good.contributions.map((c) => [c.factor, c.years])).toEqual([
      ['restingHr', -2],
      ['sleepRegularity', -1],
      ['steps', -1.5],
      ['cardio', -1.1],
    ]);
    const bad = estimateBodyAge({ ...base, restingHrBpm: 95, sleepRegularityScore: 20, avgSteps: 1000, weeklyCardioMin: 0 });
    expect(bad.bodyAge).toBe(48); // 3 + 2 + 2 + 1 = 8, the cap
  });
});

describe('buildBodyAge', () => {
  const TZ = 'Asia/Taipei';
  const TODAY = '2026-12-12';
  const dates = Array.from({ length: 95 }, (_, i) => shiftIsoDate(TODAY, i - 94));
  // Synthetic nights with a sleeping resting HR; the band gives no daily resting HR, so Trends
  // takes it from sleep (fix/resting-hr-from-sleep).
  const rows: StoredSleepRow[] = dates.map((date, i) => {
    const start = Math.floor(Date.parse(`${shiftIsoDate(date, -1)}T22:40:00+08:00`) / 1000) + (i % 3) * 300;
    const end = start + 450 * 60;
    return {
      date,
      startTime: start,
      endTime: end,
      durationMin: 450,
      deepMin: 90,
      lightMin: 252,
      remMin: 108,
      awakeMin: 10,
      efficiency: 93,
      stages: [],
      avgHrvMs: 50,
      minHrvMs: 40,
      maxHrvMs: 60,
      hrvAnalysisTimeSec: start + 3600,
      avgHr: 58,
      restHr: 52,
      inBedStartTs: start - 600,
      inBedEndTs: end + 300,
      tzOffsetMin: 480,
    } as StoredSleepRow;
  });
  const reader: PulseDataReader = {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE, age: 40 }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: () => new Map(),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: (s, e) => new Map(dates.filter((d) => d >= s && d <= e).map((d) => [d, 9000])),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  };
  const asyncReader = Object.fromEntries(
    Object.entries(reader).map(([k, fn]) => [k, async (...a: unknown[]) => (fn as (...x: unknown[]) => unknown)(...a)]),
  ) as unknown as AsyncPulseDataReader;

  it('gives one estimate per week from Trends values, newest today, sync equal to async', async () => {
    const res = buildBodyAge(reader, TODAY, 'default', TZ);
    expect(await buildBodyAgeAsync(asyncReader, TODAY, 'default', TZ)).toEqual(res);
    expect(res.isEstimate).toBe(true);
    expect(res.weeks).toHaveLength(BODY_AGE_WEEKS);
    expect(res.weeks.at(-1)!.date).toBe(TODAY);
    expect(res.weeks[0].date).toBe(shiftIsoDate(TODAY, -49));
    expect(res.current).toBe(res.weeks.at(-1));

    const trend = buildTrends(reader, 7, TODAY, 'default', TZ).points;
    const rhr = trend.map((p) => p.restingHrBpm!).reduce((a, b) => a + b, 0) / trend.length;
    const c = Object.fromEntries(res.current!.contributions.map((x) => [x.factor, x.value]));
    expect(c.restingHr).toBe(Math.round(rhr));
    expect(c.restingHr).toBe(52);
    expect(c.steps).toBe(9000);
    // The fixture has no heart rate at all, so cardio is unknown rather than 0 minutes.
    expect(c.cardio).toBeNull();
    expect(c.sleepRegularity).toBeGreaterThan(80);
    // No workouts → no fitness age → starts from real age.
    expect(res.current!.baseSource).toBe('age');
  });
});
