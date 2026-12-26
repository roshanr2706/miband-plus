import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  calculateRecovery,
  DEFAULT_USER_PROFILE,
  type HeartRateSample,
  HRV_RECOVERY_WEIGHTS,
  NO_HRV_RECOVERY_WEIGHTS,
  type PulseDataReader,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

const around = (mid: number, n: number, step = 1) =>
  Array.from({ length: n }, (_, i) => mid + ((i % 3) - 1) * step);
const rhrBaseline = around(55, 21);
const sleepHrBaseline = around(62, 21);
const breathBaseline = around(14, 21, 0.2);

describe('calculateRecovery for bands without HRV', () => {
  const base = {
    hrvMs: null,
    restingHrBpm: 55,
    sleepScore: 80,
    baselineHrvValues: [],
    baselineRhrValues: rhrBaseline,
  };
  const full = {
    ...base,
    breathRate: 14,
    baselineBreathRates: breathBaseline,
    sleepHrBpm: 62,
    baselineSleepHrValues: sleepHrBaseline,
  };

  it('uses resting HR 30%, average sleeping HR 25%, sleep 30%, breathing rate 15%', () => {
    expect(NO_HRV_RECOVERY_WEIGHTS).toEqual({ rhr: 0.3, sleepHr: 0.25, sleep: 0.3, breath: 0.15 });
    const r = calculateRecovery({ ...full, sleepHrBpm: 65, restingHrBpm: 53, breathRate: 14.7 });
    expect(r.mode).toBe('no_hrv');
    expect(r.notes).toContain('no_hrv');
    expect(r.breathBaseline).toBe(14);
    expect(r.sleepHrBaseline).toBe(62);
    // 3 bpm over with the 2.5 bpm floor is z = -1.2; 0.7 breaths over with the 0.7 floor is z = -1.
    expect([r.rhrComponent, r.sleepHrComponent, r.breathComponent]).toEqual([82, 39, 44]);
    expect(r.score).toBe(Math.round(82 * 0.3 + 39 * 0.25 + 80 * 0.3 + 44 * 0.15));
    expect(r.calibrating).toBe(false);
  });

  it('scores lower when breathing rate or average sleeping HR rises above baseline', () => {
    const calm = calculateRecovery(full);
    expect(calculateRecovery({ ...full, breathRate: 16.5 }).score!).toBeLessThan(calm.score!);
    expect(calculateRecovery({ ...full, sleepHrBpm: 68 }).score!).toBeLessThan(calm.score!);
  });

  it('softens a raised sleeping HR while adapting to a new time zone, as resting HR is', () => {
    const night = { ...full, sleepHrBpm: 66 };
    const away = calculateRecovery({ ...night, jetLagProtection: true });
    expect(away.sleepHrComponent!).toBeGreaterThan(calculateRecovery(night).sleepHrComponent!);
    expect(away.notes).toContain('jet_lag_protected');
  });

  it('drops missing components and renormalizes over what is present', () => {
    const noSleepHr = calculateRecovery({ ...full, sleepHrBpm: null });
    expect(noSleepHr.sleepHrComponent).toBeNull();
    expect(noSleepHr.weights!.rhr).toBeCloseTo(0.3 / 0.75, 10);
    expect(noSleepHr.weights!.sleepHr).toBeUndefined();
    expect(noSleepHr.score).toBe(Math.round((70 * 0.3 + 80 * 0.3 + 70 * 0.15) / 0.75));

    const shortBreath = calculateRecovery({ ...full, baselineBreathRates: around(14, 6, 0.2) });
    expect(shortBreath.breathComponent).toBeNull();
    expect(shortBreath.weights!.breath).toBeUndefined();
  });

  it('leaves bands with HRV on the HRV formula, whatever the extra inputs', () => {
    expect(HRV_RECOVERY_WEIGHTS).toEqual({ hrv: 0.375, rhr: 0.375, sleep: 0.25 });
    const hrvInput = { ...base, hrvMs: 48, baselineHrvValues: around(48, 21, 3) };
    const original = calculateRecovery(hrvInput);
    const withExtras = calculateRecovery({ ...full, ...hrvInput, breathRate: 18, sleepHrBpm: 75 });
    expect(withExtras.score).toBe(original.score);
    expect(withExtras.mode).toBe('hrv');
    expect(withExtras.breathComponent).toBeNull();
    expect(withExtras.sleepHrComponent).toBeNull();

    // An HRV band that missed HRV tonight still uses the HRV formula (HRV in baseline).
    const missedNight = calculateRecovery({ ...hrvInput, hrvMs: null });
    expect(missedNight.mode).toBe('hrv');
    expect(missedNight.score).toBe(Math.round((70 * 0.375 + 80 * 0.25) / 0.625));
  });
});

describe('recovery weights', () => {
  const night = {
    hrvMs: 40,
    restingHrBpm: 58,
    sleepScore: 90,
    baselineHrvValues: around(50, 21, 3),
    baselineRhrValues: rhrBaseline,
  };

  it('gives back the share each component had, adding up to 1', () => {
    const r = calculateRecovery(night);
    expect(r.weights).toEqual({ hrv: 0.375, rhr: 0.375, sleep: 0.25 });
    expect(r.score).toBe(
      Math.round(
        r.hrvComponent! * r.weights!.hrv! +
          r.rhrComponent! * r.weights!.rhr! +
          r.sleepComponent! * r.weights!.sleep!,
      ),
    );
    expect(calculateRecovery({ ...night, hrvMs: null, restingHrBpm: null, sleepScore: null })).toMatchObject({
      score: null,
      weights: {},
    });
  });

  it('takes other weights, and keeps the shared ones for keys that are missing or unusable', () => {
    const sleepOnly = calculateRecovery({ ...night, weights: { hrv: 0, rhr: 0, sleep: 1 } });
    expect(sleepOnly.score).toBe(90);
    expect(calculateRecovery({ ...night, weights: { hrv: 0.625 } }).weights).toEqual({
      hrv: 0.5,
      rhr: 0.3,
      sleep: 0.2,
    });
    const shared = calculateRecovery(night);
    for (const weights of [
      {},
      { hrv: Number.NaN, rhr: -1 },
      { hrv: 0, rhr: 0, sleep: 0 },
      { breath: 5, sleepHr: 5 },
    ]) {
      expect(calculateRecovery({ ...night, weights })).toEqual(shared);
    }
  });
});

describe('recovery for a new user', () => {
  const nights = (n: number) =>
    calculateRecovery({
      hrvMs: 30,
      restingHrBpm: 65,
      sleepScore: 85,
      baselineHrvValues: around(50, n, 3),
      baselineRhrValues: around(55, n),
    });

  it('gives no score while no baseline has 7 nights, and says so', () => {
    for (const n of [0, 1, 3, 6]) {
      const r = nights(n);
      expect(r.zone).toBe('calibrating');
      expect(r.score).toBeNull();
      expect(r.sleepComponent).toBe(85);
      expect(r.calibrating).toBe(true);
      expect([r.hrvComponent, r.rhrComponent, r.hrvDeltaPct, r.rhrDeltaBpm]).toEqual([
        null,
        null,
        null,
        null,
      ]);
      expect(r.weights).toEqual({});
    }
  });

  it('also gives none on an early night without a heart reading', () => {
    const night = { hrvMs: null, restingHrBpm: null, sleepScore: 85, baselineHrvValues: [] };
    const early = calculateRecovery({ ...night, baselineRhrValues: around(55, 3) });
    expect([early.score, early.zone]).toEqual([null, 'calibrating']);
    // An established user keeps a score from what there is, and so does a band with sleep alone.
    expect(calculateRecovery({ ...night, baselineRhrValues: around(55, 20) }).score).toBe(85);
    expect(calculateRecovery({ ...night, baselineRhrValues: [] }).score).toBe(85);
  });

  it('judges the night from 7 nights, still marked as calibrating until 14', () => {
    expect(nights(7)).toMatchObject({ zone: 'red', calibrating: true });
    expect(nights(13).calibrating).toBe(true);
    expect(nights(14)).toMatchObject({ zone: 'red', calibrating: false });
  });
});

describe('no-HRV recovery parity', () => {
  it('Today and Trends (sync and async) give the same no-HRV recovery', async () => {
    const end = '2026-12-12';
    const dates = Array.from({ length: 21 }, (_, i) =>
      new Date(Date.parse(`${end}T00:00:00Z`) - (20 - i) * 86400000).toISOString().slice(0, 10),
    );
    const sleepRows: StoredSleepRow[] = dates.map((d, i) => ({
      date: d,
      startTime: ts(d, -1),
      endTime: ts(d, 7),
      durationMin: 440 + (i % 3) * 10,
      deepMin: 90,
      lightMin: 250,
      remMin: 90,
      awakeMin: 20,
      efficiency: 93,
      stages: [],
      avgHrvMs: null,
      minHrvMs: null,
      maxHrvMs: null,
      hrvAnalysisTimeSec: null,
      avgHr: 60 + (i % 3),
      breathRate: 14 + (i % 4) * 0.2,
      tzOffsetMin: 480,
    }));
    // Night HR every 5 minutes, low point moving through the night from day to day.
    const hrByDate = new Map<string, HeartRateSample[]>();
    const push = (d: string, s: HeartRateSample) => {
      const arr = hrByDate.get(d) ?? [];
      arr.push(s);
      hrByDate.set(d, arr);
    };
    dates.forEach((d, i) => {
      const lowAt = 60 + ((i * 37) % 360);
      for (let m = 0; m < 8 * 60; m += 5) {
        const t = ts(d, -1) + m * 60;
        const bpm = Math.abs(m - lowAt) < 30 ? 50 : 60 + (m % 15 === 0 ? 2 : 0);
        push(m < 60 ? new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10) : d, {
          timestamp: t,
          bpm,
        });
      }
      for (let m = 0; m < 12 * 60; m += 10) push(d, { timestamp: ts(d, 8) + m * 60, bpm: 75 });
    });
    const profile = { ...DEFAULT_USER_PROFILE, age: 34 };
    const reader: PulseDataReader = {
      getUserProfile: () => profile,
      getSleepSessionsByDateRange: (s, e) => sleepRows.filter((r) => r.date >= s && r.date <= e),
      getRestingHrRange: () => new Map(),
      getHeartRateByDateRange: (s, e) => new Map([...hrByDate].filter(([d]) => d >= s && d <= e)),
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

    const trends = buildTrends(reader, 14, end, undefined, TZ);
    expect(await buildTrendsAsync(asyncReader, 14, end, undefined, TZ)).toEqual(trends);
    expect(trends.hasHrv).toBe(false);

    let checked = 0;
    for (const d of dates.slice(-7)) {
      const today = buildDailyOverview(reader, d, TZ);
      expect(await buildDailyOverviewAsync(asyncReader, d, TZ)).toEqual(today);
      expect(today.recovery.mode).toBe('no_hrv');
      const point = trends.points.find((p) => p.date === d)!;
      expect(point.recoveryScore).toBe(today.recovery.score);
      if (today.recovery.breathComponent != null && today.recovery.sleepHrComponent != null) checked++;
    }
    // The new inputs were really present on most days, not silently dropped.
    expect(checked).toBeGreaterThanOrEqual(5);
  });
});
