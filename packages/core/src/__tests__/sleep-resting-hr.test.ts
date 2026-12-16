import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  calculateSleepRestingHr,
  DEFAULT_USER_PROFILE,
  type HeartRateSample,
  mergeSleepRowInMemory,
  type PulseDataReader,
  resolveSleepRestHrForStorage,
  SLEEP_REST_HR_UNAVAILABLE,
  type SleepSession,
  type StoredSleepRow,
} from '../index.js';
import { getOvernightEpisodeRestHr, resolveRestingHr } from '../analytics/dashboardHelpers.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

/**
 * One night, 23:00 to 07:00, one reading a minute: mostly 60 to 66 bpm, a steady 30-minute
 * stretch at 51 to 53 bpm from 03:00, a one-minute optical dropout to 38 bpm at 01:00, and a
 * short arousal to 80 bpm at 05:00.
 */
function syntheticNight(wakeDate: string, deepBpm = 52): HeartRateSample[] {
  const start = ts(wakeDate, -1);
  const out: HeartRateSample[] = [];
  for (let i = 0; i < 8 * 60; i++) {
    const t = start + i * 60;
    const minuteOfNight = i;
    let bpm = 60 + (i % 7);
    if (minuteOfNight >= 240 && minuteOfNight < 270) bpm = deepBpm - 1 + (i % 3);
    if (minuteOfNight === 120) bpm = 38;
    if (minuteOfNight >= 360 && minuteOfNight < 364) bpm = 80;
    out.push({ timestamp: t, bpm });
  }
  return out;
}

function sleepRow(wakeDate: string, extra: Partial<StoredSleepRow> = {}): StoredSleepRow {
  return {
    date: wakeDate,
    startTime: ts(wakeDate, -1),
    endTime: ts(wakeDate, 7),
    durationMin: 450,
    deepMin: 90,
    lightMin: 250,
    remMin: 90,
    awakeMin: 20,
    efficiency: 94,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 62,
    tzOffsetMin: 480,
    restHr: null,
    ...extra,
  };
}

describe('calculateSleepRestingHr', () => {
  it('returns the lowest steady 15-minute stretch, not the average or a dropout', () => {
    const night = syntheticNight('2026-12-12');
    const avg = Math.round(night.reduce((a, s) => a + s.bpm, 0) / night.length);
    const value = calculateSleepRestingHr(night, ts('2026-12-12', -1), ts('2026-12-12', 7));
    expect(value).toBe(52);
    expect(avg).toBeGreaterThanOrEqual(61);
  });

  it('ignores heart rate outside the sleep window', () => {
    const night = syntheticNight('2026-12-12');
    const evening = Array.from({ length: 60 }, (_, i) => ({
      timestamp: ts('2026-12-12', -3) + i * 60,
      bpm: 45,
    }));
    expect(
      calculateSleepRestingHr([...evening, ...night], ts('2026-12-12', -1), ts('2026-12-12', 7)),
    ).toBe(52);
  });

  it('returns null when readings are too sparse (one every 10 minutes)', () => {
    const sparse = syntheticNight('2026-12-12').filter((_, i) => i % 10 === 0);
    expect(calculateSleepRestingHr(sparse, ts('2026-12-12', -1), ts('2026-12-12', 7))).toBeNull();
  });

  it('skips windows that are not steady', () => {
    // Alternating 50/70 bpm every minute: low on average but never steady.
    const jumpy = Array.from({ length: 120 }, (_, i) => ({
      timestamp: ts('2026-12-12', 1) + i * 60,
      bpm: i % 2 === 0 ? 50 : 70,
    }));
    expect(calculateSleepRestingHr(jumpy, ts('2026-12-12', 1), ts('2026-12-12', 3))).toBeNull();
  });
});

describe('resolveSleepRestHrForStorage', () => {
  const start = ts('2026-12-12', -1);
  const end = ts('2026-12-12', 7);
  const night = syntheticNight('2026-12-12');

  it('stores the value once the night has synced', () => {
    expect(resolveSleepRestHrForStorage(night, start, end, end + 600)).toBe(52);
  });

  it('waits (null) while heart rate does not yet reach wake time', () => {
    const half = night.filter((s) => s.timestamp < ts('2026-12-12', 3));
    expect(resolveSleepRestHrForStorage(half, start, end, end + 600)).toBeNull();
  });

  it('gives up (UNAVAILABLE) on old nights without usable heart rate', () => {
    expect(resolveSleepRestHrForStorage([], start, end, end + 2 * 86400)).toBe(
      SLEEP_REST_HR_UNAVAILABLE,
    );
  });
});

describe('resolveRestingHr order', () => {
  const date = '2026-12-12';
  it('band resting HR first, then sleep resting HR, then average sleeping HR', () => {
    const withRest = [sleepRow(date, { restHr: 52 })];
    expect(resolveRestingHr(date, new Map([[date, 57]]), withRest, [])).toBe(57);
    expect(resolveRestingHr(date, new Map(), withRest, [])).toBe(52);
    expect(resolveRestingHr(date, new Map(), [sleepRow(date)], [])).toBe(62);
    expect(
      resolveRestingHr(date, new Map(), [sleepRow(date, { restHr: SLEEP_REST_HR_UNAVAILABLE })], []),
    ).toBe(62);
  });

  it('uses the lowest value in a split night', () => {
    const split = [
      sleepRow(date, { endTime: ts(date, 3), durationMin: 230, restHr: 55 }),
      sleepRow(date, { startTime: ts(date, 3, 20), durationMin: 210, restHr: 53 }),
    ];
    expect(getOvernightEpisodeRestHr(split)).toBe(53);
  });
});

describe('mergeSleepRowInMemory keeps rest HR only for the same night window', () => {
  const date = '2026-12-12';
  const incoming: SleepSession = {
    startTime: ts(date, -1),
    endTime: ts(date, 7),
    durationMin: 450,
    deepMin: 90,
    lightMin: 250,
    remMin: 90,
    awakeMin: 20,
    efficiency: 94,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 62,
    inBedStart: ts(date, -1),
    inBedEnd: ts(date, 7),
    tzIn15Min: 32,
  };

  it('keeps it when the end time is unchanged and clears it when the night is extended', () => {
    const existing = sleepRow(date, { restHr: 52 });
    expect(mergeSleepRowInMemory(existing, incoming, TZ).restHr).toBe(52);
    const longer = { ...incoming, endTime: ts(date, 7, 40), durationMin: 490 };
    expect(mergeSleepRowInMemory(existing, longer, TZ).restHr).toBeNull();
    expect(mergeSleepRowInMemory(undefined, incoming, TZ).restHr).toBeNull();
  });
});

describe('sleep resting HR parity', () => {
  it('Today and Trends (sync and async) report the same resting HR from stored sleep values', async () => {
    const end = '2026-12-12';
    const dates = Array.from({ length: 21 }, (_, i) => {
      const d = new Date(Date.parse(`${end}T00:00:00Z`) - (20 - i) * 86400000);
      return d.toISOString().slice(0, 10);
    });
    const sleepRows = dates.map((d, i) => sleepRow(d, { restHr: 50 + (i % 4), avgHr: 61 + (i % 3) }));
    const hrByDate = new Map<string, HeartRateSample[]>(
      dates.map((d) => [
        d,
        Array.from({ length: 12 * 6 }, (_, i) => ({ timestamp: ts(d, 8) + i * 600, bpm: 70 + (i % 9) })),
      ]),
    );
    const profile = { ...DEFAULT_USER_PROFILE, age: 34 };
    const reader: PulseDataReader = {
      getUserProfile: () => profile,
      getSleepSessionsByDateRange: (s, e) => sleepRows.filter((r) => r.date >= s && r.date <= e),
      getRestingHrRange: () => new Map(),
      getHeartRateByDateRange: (s, e) =>
        new Map([...hrByDate].filter(([d]) => d >= s && d <= e)),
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

    const today = buildDailyOverview(reader, end, TZ);
    expect(await buildDailyOverviewAsync(asyncReader, end, TZ)).toEqual(today);
    const trends = buildTrends(reader, 14, end, undefined, TZ);
    expect(await buildTrendsAsync(asyncReader, 14, end, undefined, TZ)).toEqual(trends);

    const expected = sleepRows[sleepRows.length - 1].restHr;
    expect(today.restingHrBpm).toBe(expected);
    const point = trends.points[trends.points.length - 1];
    expect(point.restingHrBpm).toBe(expected);
    for (const p of trends.points) {
      const row = sleepRows.find((r) => r.date === p.date);
      if (row) expect(p.restingHrBpm).toBe(row.restHr);
    }
    // The baseline is built from the same per-night values (all 50 to 53 bpm).
    expect(trends.rhrBaselineMean).toBeGreaterThanOrEqual(50);
    expect(trends.rhrBaselineMean).toBeLessThanOrEqual(53);
  });
});
