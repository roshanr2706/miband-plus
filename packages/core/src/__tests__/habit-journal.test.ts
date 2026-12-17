import { describe, expect, it } from 'vitest';
import {
  analyzeHabitImpact,
  type AsyncPulseDataReader,
  buildHabitsResponse,
  buildHabitsResponseAsync,
  buildTrends,
  DEFAULT_HABITS,
  DEFAULT_USER_PROFILE,
  HABIT_MIN_LOGGED_DAYS,
  normalizeHabitList,
  normalizeUserProfilePatch,
  parseHabitLogPayload,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const END = '2026-12-12';
const days = (n: number) => Array.from({ length: n }, (_, i) => shiftIsoDate(END, i - n + 1));

describe('analyzeHabitImpact', () => {
  const habits = [{ id: 'alcohol', label: null }];
  // Next-day resting HR is 6 bpm higher after alcohol days; sleep 8 points lower.
  function fixture(nDays: number, everyNth: number) {
    const log = new Map<string, Record<string, boolean>>();
    const points = new Map<string, { restingHrBpm: number | null; sleepScore: number | null; recoveryScore: number | null }>();
    days(nDays + 1).forEach((d, i) => {
      if (i < nDays) log.set(d, { alcohol: i % everyNth === 0 });
      const prevAlcohol = i > 0 && (i - 1) % everyNth === 0;
      const jitter = (i % 3) - 1;
      points.set(d, {
        restingHrBpm: (prevAlcohol ? 60 : 54) + jitter,
        sleepScore: (prevAlcohol ? 74 : 82) + jitter,
        recoveryScore: 70 + jitter,
      });
    });
    return { log, points };
  }

  it('reports the next-day difference once enough days are logged', () => {
    const { log, points } = fixture(28, 3);
    const { loggedDays, impact } = analyzeHabitImpact(habits, log, points);
    expect(loggedDays).toBe(28);
    const [a] = impact;
    expect(a.status).toBe('ready');
    expect(a.daysWith).toBe(10);
    expect(a.daysWithout).toBe(18);
    const rhr = a.metrics.find((m) => m.metric === 'restingHrBpm')!;
    expect(rhr.delta).toBeCloseTo(6, 0);
    expect(rhr).toMatchObject({ strength: 'strong', worse: true });
    const sleep = a.metrics.find((m) => m.metric === 'sleepScore')!;
    expect(sleep.delta).toBeCloseTo(-8, 0);
    expect(sleep.worse).toBe(true);
    const rec = a.metrics.find((m) => m.metric === 'recoveryScore')!;
    expect(rec).toMatchObject({ strength: 'none', worse: false });
  });

  it('keeps collecting below the minimum days, or with too few days on one side', () => {
    const short = fixture(HABIT_MIN_LOGGED_DAYS - 1, 3);
    expect(analyzeHabitImpact(habits, short.log, short.points).impact[0].status).toBe('collecting');
    const rare = fixture(28, 10); // 3 days with the habit
    const r = analyzeHabitImpact(habits, rare.log, rare.points).impact[0];
    expect(r.status).toBe('collecting');
    expect(r.metrics.every((m) => m.delta == null)).toBe(true);
  });

  it('ignores habits missing from an entry (added later) rather than counting them as "no"', () => {
    const { log, points } = fixture(28, 3);
    const both = [...habits, { id: 'late_meal', label: null }];
    const [, late] = analyzeHabitImpact(both, log, points).impact;
    expect([late.daysWith, late.daysWithout, late.status]).toEqual([0, 0, 'collecting']);
  });
});

describe('habit list and log validation', () => {
  it('accepts built-ins and custom habits, rejects bad lists, and keeps the list on other edits', () => {
    expect(normalizeHabitList([{ id: 'alcohol', label: 'ignored' }, { id: 'c-1', label: '  Nap after 4 pm ' }])).toEqual([
      { id: 'alcohol', label: null },
      { id: 'c-1', label: 'Nap after 4 pm' },
    ]);
    for (const bad of [
      'x',
      [{ id: 'A B', label: 'x' }],
      [{ id: 'c-1', label: '' }],
      [{ id: 'c-1', label: 'a' }, { id: 'c-1', label: 'b' }],
      Array.from({ length: 13 }, (_, i) => ({ id: `c-${i}`, label: 'x' })),
    ]) {
      expect(normalizeHabitList(bad)).toBeUndefined();
    }
    const p = normalizeUserProfilePatch(DEFAULT_USER_PROFILE, { habits: [{ id: 'c-1', label: 'Nap' }] });
    expect(p.habits).toEqual([{ id: 'c-1', label: 'Nap' }]);
    expect(normalizeUserProfilePatch(p, { age: 50 }).habits).toEqual(p.habits);
    expect(normalizeUserProfilePatch(p, { habits: 'x' as never }).habits).toEqual(p.habits);
    expect('habits' in normalizeUserProfilePatch(DEFAULT_USER_PROFILE, {})).toBe(false);
  });

  it('parses a log entry against the habit list and rejects future dates and unknown ids', () => {
    expect(parseHabitLogPayload({ date: '2026-12-11', done: ['alcohol'] }, DEFAULT_HABITS, END)).toEqual({
      date: '2026-12-11',
      entry: { alcohol: true, late_meal: false, late_caffeine: false, screens_in_bed: false },
    });
    expect(parseHabitLogPayload({ date: '2026-12-13', done: [] }, DEFAULT_HABITS, END)).toBeNull();
    expect(parseHabitLogPayload({ date: '2026-12-11', done: ['nope'] }, DEFAULT_HABITS, END)).toBeNull();
    expect(parseHabitLogPayload({ date: 'x', done: [] }, DEFAULT_HABITS, END)).toBeNull();
    expect(parseHabitLogPayload({ date: '2026-12-11', done: 'alcohol' }, DEFAULT_HABITS, END)).toBeNull();
  });
});

describe('buildHabitsResponse', () => {
  const TZ = 'Asia/Taipei';
  const night = (date: string, i: number): StoredSleepRow => {
    const end = Math.floor(Date.parse(`${date}T06:45:00+08:00`) / 1000);
    const dur = 420 + (i % 4) * 15;
    const start = end - dur * 60;
    return {
      date,
      startTime: start,
      endTime: end,
      durationMin: dur,
      deepMin: Math.round(dur * 0.2),
      lightMin: Math.round(dur * 0.56),
      remMin: Math.round(dur * 0.24),
      awakeMin: 10,
      efficiency: 93,
      stages: [],
      avgHrvMs: 45 + (i % 5) * 2,
      minHrvMs: 35,
      maxHrvMs: 60,
      hrvAnalysisTimeSec: start + 3600,
      avgHr: 55,
      inBedStartTs: start - 600,
      inBedEndTs: end + 300,
      tzOffsetMin: 480,
    };
  };
  const all = days(60);
  const rows = all.map(night);
  const log = new Map(all.slice(-25, -1).map((d, i) => [d, { alcohol: i % 3 === 0, late_meal: false, late_caffeine: false, screens_in_bed: i % 2 === 0 }]));
  const reader: PulseDataReader = {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: (s, e) => new Map(all.filter((d) => d >= s && d <= e).map((d, i) => [d, 52 + (i % 4)])),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
    getHabitLogByDateRange: (s, e) => new Map([...log].filter(([d]) => d >= s && d <= e)),
  };
  const asyncReader: AsyncPulseDataReader = Object.fromEntries(
    Object.entries(reader).map(([k, fn]) => [k, async (...a: unknown[]) => (fn as (...x: unknown[]) => unknown)(...a)]),
  ) as unknown as AsyncPulseDataReader;

  it('uses the Trends values of the following day, and sync equals async', async () => {
    const res = buildHabitsResponse(reader, END, 'default', TZ);
    expect(await buildHabitsResponseAsync(asyncReader, END, 'default', TZ)).toEqual(res);
    expect(res.loggedDays).toBe(24);
    expect(res.habits).toEqual(DEFAULT_HABITS);
    expect(res.log.length).toBe(13); // 14-day window ending today; today has no entry yet
    expect(res.log.at(-1)!.date).toBe(shiftIsoDate(END, -1));

    // Recompute the alcohol sleep-score difference straight from Trends.
    const points = new Map(buildTrends(reader, 90, END, 'default', TZ).points.map((p) => [p.date, p]));
    const next = (d: string) => points.get(shiftIsoDate(d, 1))!.sleepScore!;
    const withA = [...log].filter(([, e]) => e.alcohol).map(([d]) => next(d));
    const without = [...log].filter(([, e]) => !e.alcohol).map(([d]) => next(d));
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const alcohol = res.impact.find((i) => i.habit.id === 'alcohol')!;
    expect(alcohol.status).toBe('ready');
    expect(alcohol.metrics.find((m) => m.metric === 'sleepScore')!.delta).toBeCloseTo(avg(withA) - avg(without), 1);
  });

  it('works without journal storage', () => {
    const { getHabitLogByDateRange: _omit, ...bare } = reader;
    const res = buildHabitsResponse(bare, END, 'default', TZ);
    expect([res.loggedDays, res.log.length]).toEqual([0, 0]);
    expect(res.impact.every((i) => i.status === 'collecting')).toBe(true);
  });
});
