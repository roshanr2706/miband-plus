import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  BODY_AGE_WEEKS,
  type BodyAgeInput,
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
import { friendVo2 } from '../analytics/friendNorms.js';

describe('factorYears', () => {
  it('is neutral at the reference values and capped at the ends', () => {
    expect(factorYears('restingHr', 65)).toBe(0);
    expect(factorYears('restingHr', 75)).toBeCloseTo(0.86, 6);
    expect(factorYears('restingHr', 40)).toBe(-1.5);
    expect(factorYears('restingHr', 120)).toBe(3);
    expect(factorYears('sleepRegularity', 70)).toBe(0);
    expect(factorYears('sleepRegularity', 100)).toBe(-0.75);
    expect(factorYears('sleepRegularity', 40)).toBe(2);
    expect(factorYears('sleepRegularity', 0)).toBe(3);
    expect(factorYears('steps', 7000)).toBe(0);
    expect(factorYears('steps', 500)).toBe(5.5);
    expect(factorYears('steps', 3500)).toBe(5.5);
    expect(factorYears('steps', 5800)).toBe(0.5);
    expect(factorYears('steps', 7800)).toBe(-0.4);
    expect(factorYears('steps', 10900)).toBe(-1.9);
    expect(factorYears('steps', 30000)).toBe(-1.9);
    expect(factorYears('cardio', 0)).toBe(3.7);
    expect(factorYears('cardio', 37.5)).toBe(1.1);
    expect(factorYears('cardio', 75)).toBe(0);
    expect(factorYears('cardio', 150)).toBe(-0.4);
    expect(factorYears('cardio', 600)).toBe(-0.4);
  });
});

describe('estimateBodyAge', () => {
  const base = { date: '2026-12-12', actualAge: 40, sex: 'male' as const, vo2Max: null, restingHrBpm: null, sleepRegularityScore: null, avgSteps: null, weeklyCardioMin: null } as BodyAgeInput;
  const median40m = 37.28; // FRIEND 2022: 39.7 at 34.5, 35.3 at 44.5

  it('starts from real age, moved 0.33 years per mL of VO2 max away from the median, at most 5', () => {
    expect(estimateBodyAge(base)).toMatchObject({ bodyAge: 40, base: 40, baseSource: 'age', factorsAvailable: 0 });
    expect(estimateBodyAge({ ...base, vo2Max: median40m + 6 })).toMatchObject({ bodyAge: 38, base: 38, baseSource: 'fitness_age' });
    expect(estimateBodyAge({ ...base, vo2Max: median40m - 6 }).bodyAge).toBe(42);
    expect(estimateBodyAge({ ...base, vo2Max: 75 }).bodyAge).toBe(35);
    expect(estimateBodyAge({ ...base, vo2Max: 14 }).bodyAge).toBe(45);
  });

  it('averages steps and cardio, which measure the same behaviour, unless only one is known', () => {
    const years = (c: Partial<BodyAgeInput>) => estimateBodyAge({ ...base, ...c });
    const both = years({ avgSteps: 3500, weeklyCardioMin: 0 });
    expect(both.contributions.map((c) => c.years)).toEqual([0, 0, 2.8, 1.9]);
    expect(both.bodyAge).toBe(44.7);
    expect(years({ avgSteps: 3500 }).bodyAge).toBe(45.5);
    expect(years({ weeklyCardioMin: 0 }).bodyAge).toBe(43.7);
  });

  it('keeps the whole adjustment within 8 years of real age, VO2 max included', () => {
    const bad = { ...base, vo2Max: 14, restingHrBpm: 100, sleepRegularityScore: 0, avgSteps: 1000, weeklyCardioMin: 0 };
    expect(estimateBodyAge(bad).bodyAge).toBe(48);
    const fit = { ...base, vo2Max: 75, restingHrBpm: 42, sleepRegularityScore: 100, avgSteps: 15000, weeklyCardioMin: 300 };
    expect(estimateBodyAge(fit).bodyAge).toBe(32); // −5 −1.5 −0.8 −1.0 −0.2 = −8.5, held at −8
  });

  it('matches the worked examples for five kinds of user', () => {
    const est = (actualAge: number, sex: 'male' | 'female', vo2Max: number | null, rhr: number | null, steps: number, cardio: number | null) =>
      estimateBodyAge({ date: '2026-12-12', actualAge, sex, vo2Max, restingHrBpm: rhr, sleepRegularityScore: null, avgSteps: steps, weeklyCardioMin: cardio }).bodyAge;
    expect(est(21, 'male', 46, 58, 8000, 90)).toBeCloseTo(21.1, 0);
    expect(est(35, 'female', 30, 63, 6500, 60)).toBeCloseTo(34.7, 0);
    expect(est(35, 'female', 42, 52, 9000, 120)).toBeCloseTo(28.7, 0);
    expect(est(45, 'male', null, null, 5500, 30)).toBeCloseTo(46.4, 0);
    expect(est(45, 'male', 30, 72, 3500, null)).toBeCloseTo(52.9, 0);
  });

  it('is finite and sensible at every age, and never makes a child younger than 15', () => {
    for (const sex of ['male', 'female', 'other'] as const) {
      for (const actualAge of [10, 14, 16, 20, 65, 90, 110]) {
        const r = estimateBodyAge({ ...base, actualAge, sex, vo2Max: 60, restingHrBpm: 45, avgSteps: 15000, weeklyCardioMin: 300, sleepRegularityScore: 95 });
        expect(Number.isFinite(r.bodyAge)).toBe(true);
        expect(r.bodyAge).toBeGreaterThanOrEqual(Math.min(15, actualAge));
        expect(r.bodyAge).toBeLessThanOrEqual(actualAge + 8);
      }
    }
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

  const hrDay = (date: string, bpm: number) => {
    const t0 = Math.floor(Date.parse(`${date}T09:00:00+08:00`) / 1000);
    return Array.from({ length: 180 }, (_, i) => ({ timestamp: t0 + i * 60, bpm }));
  };

  it('needs four finished worn days in the week before it judges steps or cardio', () => {
    const at = (worn: number) => {
      const wornDates = new Set(dates.slice(-worn));
      const r: PulseDataReader = {
        ...reader,
        getHeartRateByDateRange: (s, e) =>
          new Map([...wornDates].filter((d) => d >= s && d <= e).map((d) => [d, hrDay(d, 80)])),
        getStepsByDateRange: (s, e) =>
          new Map([...wornDates].filter((d) => d >= s && d <= e).map((d) => [d, 1500])),
      };
      const cur = buildBodyAge(r, TODAY, 'default', TZ).current!;
      return Object.fromEntries(cur.contributions.map((x) => [x.factor, x.value]));
    };
    expect(at(1)).toMatchObject({ steps: null, cardio: null });
    expect(at(4)).toMatchObject({ steps: null, cardio: null }); // today is not finished
    expect(at(5)).toMatchObject({ steps: 1500, cardio: 0 });
  });

  it('leaves out today\'s unfinished steps when there are enough finished days', () => {
    const r: PulseDataReader = {
      ...reader,
      getStepsByDateRange: (s, e) =>
        new Map(dates.filter((d) => d >= s && d <= e).map((d) => [d, d === TODAY ? 120 : 9000])),
    };
    const cur = buildBodyAge(r, TODAY, 'default', TZ).current!;
    expect(cur.contributions.find((c) => c.factor === 'steps')!.value).toBe(9000);
  });

  it('uses the VO2 max shown on the fitness card, observed max heart rate included', () => {
    const runs = [-20, -10].map((off) => {
      const date = shiftIsoDate(TODAY, off);
      const startTime = Math.floor(Date.parse(`${date}T07:00:00+08:00`) / 1000);
      return {
        date, startTime, endTime: startTime + 1800, sportKey: 'outdoor_running', category: 'running', sportType: 1,
        durationSec: 1800, distanceM: 5000, calories: 400, avgHr: 160, maxHr: 192, minHr: 100, avgPaceSecPerKm: 360,
        maxSpeedKmh: null, steps: null, avgCadence: 160,
        zonesSec: { warmup: 0, fatBurn: 0, aerobic: 0, anaerobic: 0, extreme: 0 },
      };
    });
    const r: PulseDataReader = {
      ...reader,
      getWorkoutsByDateRange: (s, e) => runs.filter((w) => w.date >= s && w.date <= e),
    };
    const { vo2Max } = buildTrends(r, 7, TODAY, 'default', TZ).cardioFitness;
    const cur = buildBodyAge(r, TODAY, 'default', TZ).current!;
    expect(cur.baseSource).toBe('fitness_age');
    expect(cur.base).toBeCloseTo(40 - 0.33 * (vo2Max! - friendVo2(40, 'male', 50)), 0);
    expect(cur.base).toBe(estimateBodyAge({ date: TODAY, actualAge: 40, sex: DEFAULT_USER_PROFILE.sex, vo2Max, restingHrBpm: null, sleepRegularityScore: null, avgSteps: null, weeklyCardioMin: null }).base);
  });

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
