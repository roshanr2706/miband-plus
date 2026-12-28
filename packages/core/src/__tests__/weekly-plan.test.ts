import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  bedtimesByDate,
  buildTrends,
  buildWeeklyPlan,
  buildWeeklyPlanAsync,
  DEFAULT_USER_PROFILE,
  DEFAULT_WEEKLY_TARGETS,
  normalizeUserProfilePatch,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
  summarizeWeek,
  type TrendPoint,
  weekStartOf,
} from '../index.js';

// Synthetic fixtures only. 2026-12-13 is a Sunday.
const TZ = 'Asia/Taipei';

function point(date: string, cardioMin: number, strainPct: number): TrendPoint {
  return {
    date,
    recoveryScore: 70,
    recoveryZone: 'green',
    strainPct,
    strainIndex: 10,
    rawTrimp: 50,
    // The week counts `cardioMin`; plain vigorous minutes stay out of it.
    aerobicMin: 1000,
    cardioMin,
    sleepScore: 80,
    sleepDurationMin: 450,
    hrvMs: 50,
    restingHrBpm: 55,
    spo2Avg: null,
    stressAvg: null,
    highStressMin: 0,
    steps: 8000,
    activeCalories: 400,
  } as TrendPoint;
}

describe('weekStartOf', () => {
  it('returns the Monday of the week', () => {
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // Monday
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07'); // Sunday
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
  });
});

describe('summarizeWeek', () => {
  const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
  const points = new Map(week.map((d, i) => [d, point(d, 25, 30 + i * 2)]));
  const bedtimes = new Map(week.map((d, i) => [d, 22 * 60 + 30 + (i % 2 ? 10 : -10)]));

  it('scores a full week against the targets', () => {
    const s = summarizeWeek('2026-12-07', '2026-12-13', points, bedtimes, DEFAULT_WEEKLY_TARGETS);
    // Today (Sunday) is left out of the average strain: Mon–Sat = 30..40 → 35.
    expect(s).toMatchObject({ weekEnd: '2026-12-13', daysElapsed: 7, cardioMin: 175, avgStrainPct: 35, nights: 7 });
    expect(s.bedtimeSpreadMin).toBeGreaterThan(5);
    expect(s.bedtimeSpreadMin).toBeLessThan(15);
    expect(s.met).toEqual({ cardio: true, strain: true, bedtime: true });
  });

  it('counts only days up to today and needs 3 nights for bedtime', () => {
    const s = summarizeWeek('2026-12-07', '2026-12-08', points, bedtimes, DEFAULT_WEEKLY_TARGETS);
    expect(s).toMatchObject({ daysElapsed: 2, cardioMin: 50, avgStrainPct: 30, bedtimeSpreadMin: null, nights: 2 });
    expect(s.met).toEqual({ cardio: false, strain: false, bedtime: null });
    // Monday morning: only today exists, so its strain is used.
    expect(summarizeWeek('2026-12-07', '2026-12-07', points, bedtimes, DEFAULT_WEEKLY_TARGETS).avgStrainPct).toBe(30);
  });

  it('fails the bedtime target for a scattered schedule, wrapping past midnight correctly', () => {
    const wrap = new Map(week.map((d, i) => [d, i % 2 ? 23 * 60 + 50 : 10]));
    expect(summarizeWeek('2026-12-07', '2026-12-13', points, wrap, DEFAULT_WEEKLY_TARGETS).bedtimeSpreadMin).toBeLessThan(15);
    const scattered = new Map(week.map((d, i) => [d, [21 * 60, 0, 23 * 60, 90, 22 * 60, 120, 21 * 60 + 30][i]]));
    const s = summarizeWeek('2026-12-07', '2026-12-13', points, scattered, DEFAULT_WEEKLY_TARGETS);
    expect(s.bedtimeSpreadMin).toBeGreaterThan(60);
    expect(s.met.bedtime).toBe(false);
  });
});

describe('weekly targets in the profile', () => {
  it('validate ranges and keep the stored values otherwise', () => {
    expect('weeklyTargets' in normalizeUserProfilePatch(DEFAULT_USER_PROFILE, {})).toBe(false);
    const p = normalizeUserProfilePatch(DEFAULT_USER_PROFILE, {
      weeklyTargets: { cardioMin: 200, avgStrainPct: 150, bedtimeSpreadMin: 20.4 },
    });
    expect(p.weeklyTargets).toEqual({ cardioMin: 200, avgStrainPct: 35, bedtimeSpreadMin: 20 });
    expect(normalizeUserProfilePatch(p, { age: 40 }).weeklyTargets).toEqual(p.weeklyTargets);
    expect(normalizeUserProfilePatch(p, { weeklyTargets: null as never }).weeklyTargets).toEqual(p.weeklyTargets);
  });
});

describe('buildWeeklyPlan', () => {
  const night = (date: string, i: number): StoredSleepRow => {
    const start = Math.floor(Date.parse(`${shiftIsoDate(date, -1)}T22:30:00+08:00`) / 1000) + (i % 3) * 600;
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
      avgHr: 55,
      inBedStartTs: start - 600,
      inBedEndTs: end + 300,
      tzOffsetMin: 480,
    };
  };
  const dates = Array.from({ length: 30 }, (_, i) => shiftIsoDate('2026-12-13', i - 29));
  const rows = dates.map(night);
  const reader: PulseDataReader = {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: (s, e) => new Map(dates.filter((d) => d >= s && d <= e).map((d) => [d, 55])),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  };
  const asyncReader = Object.fromEntries(
    Object.entries(reader).map(([k, fn]) => [k, async (...a: unknown[]) => (fn as (...x: unknown[]) => unknown)(...a)]),
  ) as unknown as AsyncPulseDataReader;

  it('uses Trends values and local bedtimes; Sunday is a recap; sync equals async', async () => {
    const res = buildWeeklyPlan(reader, '2026-12-13', 'default', TZ);
    expect(await buildWeeklyPlanAsync(asyncReader, '2026-12-13', 'default', TZ)).toEqual(res);
    expect(res.isRecapDay).toBe(true);
    expect(res.thisWeek.weekStart).toBe('2026-12-07');
    expect(res.lastWeek).toMatchObject({ weekStart: '2026-11-30', daysElapsed: 7, nights: 7 });
    const trend = buildTrends(reader, 14, '2026-12-13', 'default', TZ).points;
    const sleepAvg = trend.filter((p) => p.date >= '2026-12-07').map((p) => p.sleepScore!);
    expect(res.thisWeek.avgSleepScore).toBeCloseTo(sleepAvg.reduce((a, b) => a + b, 0) / sleepAvg.length, 1);
    expect(res.thisWeek.met.bedtime).toBe(true);
    expect(buildWeeklyPlan(reader, '2026-12-12', 'default', TZ).isRecapDay).toBe(false);
    const beds = bedtimesByDate(rows, TZ);
    expect(beds.get('2026-12-13')).toBe(22 * 60 + 30 + ((29 % 3) * 10));
  });
});
