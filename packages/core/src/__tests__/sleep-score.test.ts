import { describe, expect, it } from 'vitest';
import {
  buildDailyOverview,
  buildTrends,
  calculateSleepAnalysis,
  calculateSleepNeed,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  scoredConsistency,
  SLEEP_SCORE_WEIGHTS,
  SLEEP_SCORE_WEIGHTS_WITH_CONSISTENCY,
  type SleepStage,
  STAGE_TARGET_SHARE,
  type StoredSleepRow,
} from '../index.js';
import { sleepPaydown } from '../analytics/carryover.js';
import { resolveSleepRegularityForDate } from '../analytics/dashboardHelpers.js';
import { exerciseCapacityPct } from '../analytics/sleepLoss.js';

// Synthetic nights only (UTC+8).
const TZ = 'Asia/Taipei';
const END = '2026-12-12';
const at = (local: string) => Math.floor(Date.parse(`${local}:00+08:00`) / 1000);
const shift = (iso: string, d: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);

/** A sleep ending at `end`, `dur` minutes long, with the given deep and REM shares. */
function sleep(
  date: string,
  end: string,
  dur: number,
  { deep = 0.18, rem = 0.23, awake = 10, efficiency = 95 } = {},
): StoredSleepRow {
  const endTime = at(`${date}T${end}`);
  const startTime = endTime - (dur + awake) * 60;
  const deepMin = Math.round(dur * deep);
  const remMin = Math.round(dur * rem);
  return {
    date,
    startTime,
    endTime,
    durationMin: dur,
    deepMin,
    remMin,
    lightMin: dur - deepMin - remMin,
    awakeMin: awake,
    efficiency,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 55,
    inBedStartTs: startTime - 600,
    inBedEndTs: endTime,
    tzOffsetMin: 480,
  };
}

/** `row` cut into sleep stages with awake stretches of the given minutes in between. */
function withWakes(row: StoredSleepRow, wakes: number[]): StoredSleepRow {
  const awakeMin = wakes.reduce((a, b) => a + b, 0);
  const sleepSec = Math.floor(((row.endTime - row.startTime - awakeMin * 60) / (wakes.length + 1)) | 0);
  const stages: SleepStage[] = [];
  let t = row.startTime;
  for (let i = 0; i <= wakes.length; i++) {
    stages.push({ startTime: t, endTime: t + sleepSec, stage: 2 });
    t += sleepSec;
    if (i < wakes.length) {
      stages.push({ startTime: t, endTime: t + wakes[i] * 60, stage: 5 });
      t += wakes[i] * 60;
    }
  }
  return { ...row, stages, awakeMin };
}

const readerFor = (rows: StoredSleepRow[], age = 34): PulseDataReader => ({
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

describe('awakenings in the sleep score', () => {
  const night = sleep(END, '07:00', 480, { efficiency: 95 });
  const score = (wakes: number[], age?: number) =>
    calculateSleepAnalysis([withWakes(night, wakes)], 480, 0, 0, null, age);

  it('does not take points off for wakes of 5 minutes or less, but still counts them', () => {
    const four = score([2, 2, 2, 2]);
    expect(four.awakeningsCount).toBe(4);
    expect(four.score).toBe(score([]).score);
    expect(score([5, 5, 5]).score).toBe(score([15]).score);
  });

  it('takes 5 continuity points for each longer wake after the first, and after the second from 65', () => {
    // Under 20 minutes awake in all, so only the number of wakes differs.
    expect(score([6, 6, 6]).score!).toBe(score([18]).score! - 1);
    expect(score([6, 6], 66).score).toBe(score([12], 66).score);
    expect(score([6, 6, 6], 66).score!).toBeGreaterThanOrEqual(score([6, 6, 6], 40).score!);
  });
});

describe('weights and stage targets', () => {
  it('puts duration first and stages at 10 %', () => {
    expect(SLEEP_SCORE_WEIGHTS).toEqual({ duration: 0.8, stages: 0.1, continuity: 0.1 });
    expect(SLEEP_SCORE_WEIGHTS_WITH_CONSISTENCY).toEqual({
      duration: 0.6,
      stages: 0.1,
      continuity: 0.1,
      consistency: 0.2,
    });
    const nights = [sleep(END, '07:00', 480)];
    const steady = calculateSleepAnalysis(nights, 480, 0, 0, 100).score!;
    const erratic = calculateSleepAnalysis(nights, 480, 0, 0, 0).score!;
    expect(steady - erratic).toBe(20);
  });

  it('gives full stage credit from 16 % deep and 21 % REM', () => {
    expect(STAGE_TARGET_SHARE).toEqual({ deep: 0.16, rem: 0.21 });
    const score = (deep: number, rem: number) =>
      calculateSleepAnalysis([sleep(END, '07:00', 480, { deep, rem })], 480).score;
    expect(score(0.16, 0.21)).toBe(100);
    // Half of each target costs half of the 10 %.
    expect(score(0.08, 0.105)).toBe(95);
  });

  it('uses the same targets to clear strain', () => {
    const atTarget = calculateSleepAnalysis([sleep(END, '07:00', 480, { deep: 0.08, rem: 0.105 })], 480);
    // Half of the targets is still ordinary sleep, so it clears everything.
    expect(sleepPaydown(atTarget).share).toBeCloseTo(1, 2);
    const poor = calculateSleepAnalysis([sleep(END, '07:00', 480, { deep: 0.04, rem: 0.05 })], 480);
    expect(sleepPaydown(poor).share).toBeCloseTo(0.848, 2);
  });
});

describe('extra sleep need after a hard day', () => {
  it('adds at most 20 minutes', () => {
    expect(calculateSleepNeed(480, 0, 40)).toBe(480);
    expect(calculateSleepNeed(480, 0, 70)).toBe(490);
    expect(calculateSleepNeed(480, 0, 100)).toBe(500);
    expect(calculateSleepNeed(480, 0, 140)).toBe(500);
  });
});

describe('exercise capacity', () => {
  it('drops by 0.3 % for each hour awake after 16', () => {
    expect(exerciseCapacityPct(0, 16)).toBe(100);
    expect(exerciseCapacityPct(0, 36)).toBe(94);
  });
});

describe('consistency needs more than a week of nights', () => {
  const history = (n: number) =>
    Array.from({ length: n }, (_, i) => sleep(shift(END, -i), i % 2 ? '06:00' : '09:00', 480));
  const today = (n: number) => buildDailyOverview(readerFor(history(n)), END, TZ).sleep;

  it('is shown from 4 nights but scored from 8, on Today and in Trends', () => {
    const plain = calculateSleepAnalysis(history(1), 480).score;
    expect(today(7).regularity?.sampleDays).toBe(7);
    expect(scoredConsistency(today(7).regularity)).toBeNull();
    expect(today(7).score).toBe(plain);
    expect(today(8).score!).toBeLessThan(plain! - 5);
    for (const n of [7, 8]) {
      const point = buildTrends(readerFor(history(n)), 7, END, undefined, TZ).points.at(-1)!;
      expect(point.sleepScore).toBe(today(n).score);
    }
  });

  it('gives a new user with one night a score without consistency', () => {
    expect(today(1).regularity).toBeNull();
    expect(today(1).score).toBeGreaterThan(90);
  });
});

describe('the main sleep of people with other rhythms', () => {
  it('scores a night-shift worker on the daytime sleep, not the evening nap', () => {
    const rows = Array.from({ length: 14 }, (_, i) => shift(END, -i)).flatMap((d) => [
      sleep(d, '16:00', 450),
      sleep(d, '21:00', 60),
    ]);
    const s = buildDailyOverview(readerFor(rows), END, TZ).sleep;
    expect(s).toMatchObject({ primaryDurationMin: 450, napMin: 60, durationMin: 510 });
    expect(s.regularity?.avgWakeTimeMin).toBe(16 * 60);
    expect(s.score).toBe(100);
  });

  it('counts both parts for someone who sleeps in two parts', () => {
    const rows = Array.from({ length: 14 }, (_, i) => shift(END, -i)).flatMap((d) => [
      sleep(d, '04:00', 300),
      sleep(d, '16:00', 180),
    ]);
    const s = buildDailyOverview(readerFor(rows), END, TZ).sleep;
    expect(s).toMatchObject({ primaryDurationMin: 300, durationMin: 480, score: 100 });
  });

  it('leaves a nap on a day without a night out of the schedule', () => {
    const rows = Array.from({ length: 14 }, (_, i) => sleep(shift(END, -i), '07:00', 480));
    rows[3] = sleep(shift(END, -3), '15:00', 60);
    const map = new Map(rows.map((r) => [r.date, [r]]));
    const reg = resolveSleepRegularityForDate(END, map, TZ);
    expect(reg).toMatchObject({ sampleDays: 13, avgStdMin: 0, score: 100 });
  });
});
