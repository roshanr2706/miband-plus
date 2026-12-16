import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  DEFAULT_USER_PROFILE,
  parseActiveMinuteRecords,
  parseStandHourRecords,
  type PulseDataReader,
  type RawFitnessEntry,
} from '../index.js';
import { summarizeXiaomiActivity } from '../analytics/dashboardHelpers.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;
const entry = (value: Record<string, unknown>, time: number, sid?: string): RawFitnessEntry => ({
  time,
  ...(sid ? { sid } : {}),
  value: JSON.stringify(value),
});

describe('parseActiveMinuteRecords (Xiaomi `intensity`)', () => {
  it('keeps one record per minute, floored and sorted, and skips malformed rows', () => {
    const t = ts('2026-12-12', 9, 5);
    const rows = parseActiveMinuteRecords([
      entry({ time: t + 60 }, t + 60),
      entry({ time: t }, t),
      entry({ time: t + 20 }, t + 20, 'xiaomiwear_app'), // same minute from the phone
      { time: t, value: 'not json' },
      entry({}, 0),
    ]);
    expect(rows.map((r) => r.timestamp)).toEqual([t, t + 60]);
  });
});

describe('parseStandHourRecords (Xiaomi `valid_stand`)', () => {
  it('keeps one record per start time with the latest end, and rejects bad spans', () => {
    const s = ts('2026-12-12', 10);
    const rows = parseStandHourRecords([
      entry({ start_time: s, end_time: s + 600 }, s),
      entry({ start_time: s, end_time: s + 900 }, s), // same hour, longer
      entry({ start_time: s + 3600, end_time: s + 3600 + 300 }, s + 3600),
      entry({ start_time: s + 7200, end_time: s + 7100 }, s + 7200), // ends before it starts
      entry({ start_time: s + 10800, end_time: s + 10800 + 3 * 3600 }, s + 10800), // too long
    ]);
    expect(rows.map((r) => [r.startTime, r.endTime])).toEqual([
      [s, s + 900],
      [s + 3600, s + 3900],
    ]);
  });
});

describe('summarizeXiaomiActivity', () => {
  const day = '2026-12-12';
  it('is null when the stream has nothing in the 7-day window (band does not send it)', () => {
    expect(summarizeXiaomiActivity(day, undefined, undefined)).toEqual({
      activeMinutes: null,
      activeMinutes7d: null,
      standHours: null,
    });
    expect(summarizeXiaomiActivity(day, new Map(), new Map())).toEqual({
      activeMinutes: null,
      activeMinutes7d: null,
      standHours: null,
    });
  });

  it('counts today and the 7-day total, and shows 0 on a quiet day of a band that sends data', () => {
    const active = new Map<string, number[]>([
      ['2026-12-06', [1, 2, 3]], // day 7 of the window
      ['2026-12-05', [1, 2, 3, 4]], // outside the window
      ['2026-12-10', [1, 2]],
    ]);
    const stand = new Map<string, number>([['2026-12-11', 5]]);
    expect(summarizeXiaomiActivity(day, active, stand)).toEqual({
      activeMinutes: 0,
      activeMinutes7d: 5,
      standHours: 0,
    });
  });
});

describe('intensity and stand parity', () => {
  it('Today and Trends (sync and async) report the same values per date', async () => {
    const end = '2026-12-12';
    const dates = Array.from({ length: 20 }, (_, i) =>
      new Date(Date.parse(`${end}T00:00:00Z`) - (19 - i) * 86400000).toISOString().slice(0, 10),
    );
    const active = new Map<string, number[]>(
      dates.map((d, i) => [d, Array.from({ length: (i * 7) % 40 }, (_, k) => ts(d, 9) + k * 60)]),
    );
    const stand = new Map<string, number>(dates.map((d, i) => [d, (i * 3) % 12]));
    const inRange = <T>(m: Map<string, T>, s: string, e: string) =>
      new Map([...m].filter(([d]) => d >= s && d <= e));
    const profile = { ...DEFAULT_USER_PROFILE, age: 34 };
    const reader: PulseDataReader = {
      getUserProfile: () => profile,
      getSleepSessionsByDateRange: () => [],
      getRestingHrRange: () => new Map(),
      getHeartRateByDateRange: () => new Map(),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map(),
      getActiveMinutesByDateRange: (s, e) => inRange(active, s, e),
      getStandHoursByDateRange: (s, e) => inRange(stand, s, e),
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
      getActiveMinutesByDateRange: async (s, e) => reader.getActiveMinutesByDateRange!(s, e),
      getStandHoursByDateRange: async (s, e) => reader.getStandHoursByDateRange!(s, e),
      getCaloriesByDateRange: async (s, e) => reader.getCaloriesByDateRange(s, e),
      getWorkoutsByDateRange: async (s, e) => reader.getWorkoutsByDateRange(s, e),
    };

    const trends = buildTrends(reader, 7, end, undefined, TZ);
    expect(await buildTrendsAsync(asyncReader, 7, end, undefined, TZ)).toEqual(trends);
    for (const d of dates.slice(-7)) {
      const today = buildDailyOverview(reader, d, TZ);
      expect(await buildDailyOverviewAsync(asyncReader, d, TZ)).toEqual(today);
      const point = trends.points.find((p) => p.date === d)!;
      expect(point.activeMinutes).toBe(today.activeMinutes);
      expect(point.activeMinutes7d).toBe(today.activeMinutes7d);
      expect(point.standHours).toBe(today.standHours);
      expect(today.activeMinutes).toBe(active.get(d)!.length);
      expect(today.standHours).toBe(stand.get(d));
    }
    // The first trend day's 7-day total reaches back before the period itself.
    const first = trends.points[0];
    const idx = dates.indexOf(first.date);
    const expected7 = dates.slice(idx - 6, idx + 1).reduce((a, d) => a + active.get(d)!.length, 0);
    expect(first.activeMinutes7d).toBe(expected7);
  });
});
