import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildBodyAge,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildWeeklyPlan,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';

// Made-up nights only (UTC). END is a finished week of nights; "now" is noon on END.
const TZ = 'UTC';
const END = '2026-12-13';

/** A sleep on `date` from `startMin` minutes after midnight (negative: the evening before). */
function sleep(date: string, startMin: number, durationMin: number): StoredSleepRow {
  const startTime = Date.parse(`${date}T00:00:00Z`) / 1000 + startMin * 60;
  return {
    date,
    startTime,
    endTime: startTime + durationMin * 60,
    durationMin,
    deepMin: Math.round(durationMin * 0.18),
    remMin: Math.round(durationMin * 0.23),
    lightMin: Math.round(durationMin * 0.59),
    awakeMin: 0,
    efficiency: 95,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 58,
    restHr: 55,
    inBedStartTs: null,
    inBedEndTs: null,
    tzOffsetMin: 0,
  } as StoredSleepRow;
}
const days = (perDay: (date: string, i: number) => StoredSleepRow[], n = 40) =>
  Array.from({ length: n }, (_, i) => perDay(shiftIsoDate(END, i - n + 1), i)).flat();
const reader = (rows: StoredSleepRow[], age = 45): PulseDataReader => ({
  getUserProfile: () => ({ ...DEFAULT_USER_PROFILE, age, baseSleepNeedMin: 480 }),
  getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
  getRestingHrRange: () => new Map(),
  getHeartRateByDateRange: () => new Map(),
  getSpO2ByDateRange: () => new Map(),
  getSpO2SamplesByTimestampRange: () => [],
  getStepsByDateRange: () => new Map(),
  getCaloriesByDateRange: () => new Map(),
  getWorkoutsByDateRange: () => [],
});
const regularityOf = (db: PulseDataReader) =>
  buildBodyAge(db, END, 'default', TZ).current!.contributions.find((c) => c.factor === 'sleepRegularity')!.value;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${END}T12:00:00Z`));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a nap on a day without a night', () => {
  // 23:00 to 07:00 every night; one night skipped, with a nap from 14:00 to 15:00 that day.
  const rows = (nap: boolean) =>
    days((d, i) => (i === 36 ? (nap ? [sleep(d, 14 * 60, 60)] : []) : [sleep(d, -60, 480)]));

  it('is no bedtime for the weekly goal or for body age, as on the sleep tile', () => {
    const withNap = reader(rows(true));
    const without = reader(rows(false));
    expect(buildDailyOverview(withNap, END, TZ).sleep.regularity).toMatchObject({ avgStdMin: 0, score: 100 });
    const plan = buildWeeklyPlan(withNap, END, 'default', TZ);
    expect(plan.thisWeek.bedtimeSpreadMin).toBe(0);
    expect(plan.thisWeek.met.bedtime).toBe(true);
    expect(plan.thisWeek.nights).toBe(6);
    expect(regularityOf(withNap)).toBe(100);
    expect(buildBodyAge(withNap, END, 'default', TZ).current!.bodyAge).toBe(
      buildBodyAge(without, END, 'default', TZ).current!.bodyAge,
    );
  });
});

describe('sleeping in two near-equal parts', () => {
  // About 22:30 to 02:30 and 06:10 to 10:00. Which part is longer changes from day to day.
  const twoParts = days((d, i) => [
    sleep(d, -90 + (i % 3) * 5, 230 + ((i * 7) % 21)),
    sleep(d, 370 + (i % 2) * 5, 220 + ((i * 11) % 21)),
  ]);
  const db = reader(twoParts);

  it('reads as the steady schedule it is, on every screen', () => {
    const { sleep: s, bedtimePlan } = buildDailyOverview(db, END, TZ);
    expect(s.regularity!.avgStdMin).toBeLessThan(15);
    expect(s.regularity!.score).toBeGreaterThan(90);
    expect(s.score!).toBeGreaterThan(90);
    expect(buildWeeklyPlan(db, END, 'default', TZ).thisWeek.bedtimeSpreadMin).toBeLessThan(15);
    expect(regularityOf(db)).toBeGreaterThan(90);
    // They get up for the day at about 10:00, not at 02:30 or in between.
    expect(bedtimePlan!.wakeSource).toBe('usual');
    expect(bedtimePlan!.wakeTimeMin).toBeGreaterThan(9 * 60 + 40);
    expect(bedtimePlan!.wakeTimeMin).toBeLessThan(10 * 60 + 20);
  });

  it('gives Today, sync and async, and Trends the same score', async () => {
    const asyncDb = Object.fromEntries(
      Object.entries(db).map(([k, fn]) => [
        k,
        async (...a: unknown[]) => (fn as (...x: unknown[]) => unknown)(...a),
      ]),
    ) as unknown as AsyncPulseDataReader;
    for (const p of buildTrends(db, 14, END, 'default', TZ).points) {
      const today = buildDailyOverview(db, p.date, TZ);
      expect([p.date, p.sleepScore, p.recoveryScore]).toEqual([p.date, today.sleep.score, today.recovery.score]);
    }
    expect(await buildDailyOverviewAsync(asyncDb, END, TZ)).toEqual(buildDailyOverview(db, END, TZ));
  });

  it('still takes the longest sleep for the main sleep, and for the schedule when parts are unequal', () => {
    const unequal = days((d) => [sleep(d, -120, 180), sleep(d, 360, 300)]);
    const s = buildDailyOverview(reader(unequal), END, TZ).sleep;
    expect(s.primaryDurationMin).toBe(300);
    expect(s.regularity!.avgBedtimeMin).toBe(360);
    const evening = days((d) => [sleep(d, -240, 100), sleep(d, 60, 420)]);
    expect(buildDailyOverview(reader(evening), END, TZ).sleep.regularity!.avgBedtimeMin).toBe(60);
  });
});

describe('the usual wake time in the bedtime plan', () => {
  it('is the latest one when shifts rotate, not an average nobody wakes at', () => {
    // A week of waking at 07:00, then a week of waking at 16:00, ending in a 16:00 week.
    const rotating = reader(days((d, i) => [sleep(d, Math.floor((39 - i) / 7) % 2 ? -60 : 480, 480)]));
    expect(buildDailyOverview(rotating, END, TZ).bedtimePlan).toMatchObject({
      wakeSource: 'usual',
      wakeTimeMin: 16 * 60,
    });
  });

  it('stays the average for a steady sleeper, and 07:00 for a new one', () => {
    const steady = reader(days((d, i) => [sleep(d, (i % 2) * 40 - 60, 480)]));
    expect(buildDailyOverview(steady, END, TZ).bedtimePlan!.wakeTimeMin).toBe(7 * 60 + 20);
    const fresh = reader(days((d) => [sleep(d, 60, 480)], 2));
    expect(buildDailyOverview(fresh, END, TZ).bedtimePlan).toMatchObject({ wakeSource: 'default', wakeTimeMin: 420 });
  });
});
