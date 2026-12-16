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
  hrDipTimingSubScore,
  type PulseDataReader,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

const rhrBaseline = [55, 56, 54, 55, 57, 55, 56, 54, 55, 56];
const breathBaseline = [14.0, 14.2, 13.8, 14.1, 14.0, 13.9, 14.3, 14.0];

describe('calculateRecovery for bands without HRV', () => {
  const base = {
    hrvMs: null,
    restingHrBpm: 55,
    sleepScore: 80,
    baselineHrvValues: [],
    baselineRhrValues: rhrBaseline,
  };

  it('uses resting HR 45%, sleep 30%, breathing rate 15%, HR low point 10%', () => {
    const r = calculateRecovery({
      ...base,
      breathRate: 14.0,
      baselineBreathRates: breathBaseline,
      hrDipPct: 30,
    });
    expect(r.mode).toBe('no_hrv');
    expect(r.notes).toContain('no_hrv');
    expect(r.breathBaseline).toBe(14);
    expect(r.hrDipComponent).toBe(85);
    const expected =
      r.rhrComponent! * 0.45 + 80 * 0.3 + r.breathComponent! * 0.15 + 85 * 0.1;
    expect(r.score).toBe(Math.round(expected));
  });

  it('scores lower when breathing rate rises above baseline or the HR low point comes late', () => {
    const calm = calculateRecovery({
      ...base,
      breathRate: 14.0,
      baselineBreathRates: breathBaseline,
      hrDipPct: 35,
    });
    const fastBreathing = calculateRecovery({
      ...base,
      breathRate: 16.5,
      baselineBreathRates: breathBaseline,
      hrDipPct: 35,
    });
    const lateDip = calculateRecovery({
      ...base,
      breathRate: 14.0,
      baselineBreathRates: breathBaseline,
      hrDipPct: 95,
    });
    expect(fastBreathing.breathComponent!).toBeLessThan(calm.breathComponent!);
    expect(fastBreathing.score!).toBeLessThan(calm.score!);
    expect(lateDip.score!).toBeLessThan(calm.score!);
  });

  it('drops missing components and renormalizes (breathing baseline needs 3 nights)', () => {
    const r = calculateRecovery({ ...base, breathRate: 14, baselineBreathRates: [14, 14] });
    expect(r.breathComponent).toBeNull();
    expect(r.hrDipComponent).toBeNull();
    expect(r.score).toBe(Math.round(r.rhrComponent! * 0.6 + 80 * 0.4));
  });

  it('leaves bands with HRV on the original formula, whatever the extra inputs', () => {
    const hrvInput = {
      hrvMs: 48,
      restingHrBpm: 55,
      sleepScore: 80,
      baselineHrvValues: [45, 50, 47, 52, 49, 46, 51],
      baselineRhrValues: rhrBaseline,
    };
    const original = calculateRecovery(hrvInput);
    const withExtras = calculateRecovery({
      ...hrvInput,
      breathRate: 18,
      baselineBreathRates: breathBaseline,
      hrDipPct: 95,
    });
    expect(withExtras.score).toBe(original.score);
    expect(withExtras.mode).toBe('hrv');
    expect(withExtras.breathComponent).toBeNull();

    // An HRV band that missed HRV tonight still uses the original formula (HRV in baseline).
    const missedNight = calculateRecovery({ ...hrvInput, hrvMs: null, hrDipPct: 95 });
    expect(missedNight.mode).toBe('hrv');
    expect(missedNight.score).toBe(Math.round(missedNight.rhrComponent! * (0.3 / 0.55) + 80 * (0.25 / 0.55)));
  });

  it('maps HR low point timing on a fixed scale', () => {
    expect(hrDipTimingSubScore(20)).toBe(85);
    expect(hrDipTimingSubScore(40)).toBe(85);
    expect(hrDipTimingSubScore(50)).toBe(78);
    expect(hrDipTimingSubScore(75)).toBe(59);
    expect(hrDipTimingSubScore(100)).toBe(40);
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
      if (today.recovery.breathComponent != null && today.recovery.hrDipComponent != null) checked++;
    }
    // The new inputs were really present on most days, not silently dropped.
    expect(checked).toBeGreaterThanOrEqual(5);
  });
});
