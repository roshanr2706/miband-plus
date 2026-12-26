import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  type StoredWorkoutRow,
  totalBurnKcal,
} from '../index.js';

// Synthetic fixtures only: one made-up day in a fixed UTC+8 zone.
const TZ = 'Asia/Taipei';
const DAY = '2026-12-12';
const dayStart = Math.floor(Date.parse(`${DAY}T00:00:00+08:00`) / 1000);
const at = (h: number, m = 0) => dayStart + h * 3600 + m * 60;
const PROFILE = { ...DEFAULT_USER_PROFILE, age: 35, sex: 'male' as const, heightCm: 175, weightKg: 75 };

const RUN = { start: at(18), min: 45, cadence: 165 };
const inRun = (ts: number) => ts >= RUN.start && ts < RUN.start + RUN.min * 60;
/** 07:00 to 22:00, one sample a minute: 70 bpm, 150 while running. */
const hr = Array.from({ length: 900 }, (_, i) => {
  const timestamp = at(7, i);
  return { timestamp, bpm: inRun(timestamp) ? 150 : 70 };
});
/** 3,000 everyday steps in the morning and 7,425 in the run. */
const minuteSteps = [
  ...Array.from({ length: 60 }, (_, i) => ({ ts: at(9, i), steps: 50 })),
  ...Array.from({ length: RUN.min }, (_, i) => ({ ts: RUN.start + i * 60, steps: RUN.cadence })),
];
const DAILY_STEPS = 3000 + RUN.min * RUN.cadence;
const workout = (over: Partial<StoredWorkoutRow> = {}): StoredWorkoutRow => ({
  date: DAY,
  startTime: RUN.start,
  endTime: RUN.start + RUN.min * 60,
  sportKey: 'outdoor_running',
  category: 'running',
  sportType: 1,
  durationSec: RUN.min * 60,
  distanceM: 7500,
  calories: 500,
  avgHr: 150,
  maxHr: 160,
  minHr: 100,
  avgPaceSecPerKm: 360,
  maxSpeedKmh: null,
  steps: null,
  avgCadence: null,
  zonesSec: { warmup: 0, fatBurn: 0, aerobic: 0, anaerobic: 0, extreme: 0 },
  ...over,
});
describe('total burn', () => {
  it('adds the tenth that digestion takes', () => {
    expect(totalBurnKcal(1700, 400)).toBe(2333);
    expect(totalBurnKcal(null, 400)).toBeNull();
    expect(totalBurnKcal(1700, 0)).toBe(1889);
  });

  it('is the same on Today and Trends, sync and async', async () => {
    const reader: PulseDataReader = {
      getUserProfile: () => PROFILE,
      getSleepSessionsByDateRange: () => [],
      getRestingHrRange: () => new Map([[DAY, 55]]),
      getHeartRateByDateRange: () => new Map([[DAY, hr]]),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map([[DAY, DAILY_STEPS]]),
      getMinuteStepsByDateRange: () => new Map([[DAY, minuteSteps]]),
      getCaloriesByDateRange: () => new Map(),
      getWorkoutsByDateRange: () => [workout()],
    };
    const asyncReader = Object.fromEntries(
      Object.entries(reader).map(([k, fn]) => [k, async (...a: unknown[]) => (fn as (...x: unknown[]) => unknown)(...a)]),
    ) as unknown as AsyncPulseDataReader;
    const today = buildDailyOverview(reader, DAY, TZ);
    const trends = buildTrends(reader, 7, DAY, 'default', TZ);
    const point = trends.points.at(-1)!;
    expect(point.activeCalories).toBe(today.activeCalories);
    expect(point.totalCalories).toBe(today.totalCalories);
    expect(today.totalCalories).toBe(Math.round((today.bmrCalories! + today.activeCalories) / 0.9));
    expect(trends.avgTotalCalories).toBe(totalBurnKcal(trends.bmrCalories, trends.avgActiveCalories!));
    expect((await buildDailyOverviewAsync(asyncReader, DAY, TZ)).totalCalories).toBe(today.totalCalories);
    expect(await buildTrendsAsync(asyncReader, 7, DAY, 'default', TZ)).toEqual(trends);

    const noHeight: PulseDataReader = { ...reader, getUserProfile: () => ({ ...PROFILE, heightCm: null }) };
    expect(buildDailyOverview(noHeight, DAY, TZ).totalCalories).toBeNull();
    expect(buildTrends(noHeight, 7, DAY, 'default', TZ).points.at(-1)!.totalCalories).toBeNull();
  });
});
