import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDailyOverview,
  calculateSleepNeed,
  DEFAULT_USER_PROFILE,
  normalizeUserProfilePatch,
  planBedtime,
  type PulseDataReader,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const base = {
  forDate: '2026-12-13',
  baseSleepNeedMin: 450,
  debtMin: 0,
  strainPct: 0,
  usualWakeMin: 6 * 60 + 45,
};

describe('planBedtime', () => {
  it('counts back from the usual wake time, adding time to fall asleep and time awake once', () => {
    const plan = planBedtime(base);
    // 450 + 15 + 35 = 500 min in bed → 06:45 − 8h20 = 22:25.
    expect(plan).toMatchObject({
      wakeSource: 'usual',
      wakeTimeMin: 405,
      sleepNeedMin: 450,
      timeInBedMin: 500,
      bedtimeMin: 22 * 60 + 25,
      latencyMin: 15,
      awakeMin: 35,
    });
  });

  it('adds debt and strain the same way the sleep score does', () => {
    const plan = planBedtime({ ...base, debtMin: 100, strainPct: 80 });
    expect(plan.sleepNeedMin).toBe(calculateSleepNeed(450, 100, 80));
    expect(plan.sleepNeedMin).toBe(450 + 40 + 13);
    expect(plan.bedtimeMin).toBeLessThan(planBedtime(base).bedtimeMin);
  });

  it('uses an override only for its own morning, and 07:00 when nothing is known', () => {
    expect(planBedtime({ ...base, plannedWake: { date: '2026-12-13', min: 5 * 60 } })).toMatchObject({
      wakeSource: 'override',
      wakeTimeMin: 300,
    });
    expect(planBedtime({ ...base, plannedWake: { date: '2026-12-12', min: 5 * 60 } }).wakeSource).toBe('usual');
    expect(planBedtime({ ...base, usualWakeMin: null })).toMatchObject({ wakeSource: 'default', wakeTimeMin: 420 });
  });

  it('wraps past midnight, rounds to 5 minutes and clamps odd inputs', () => {
    const early = planBedtime({ ...base, plannedWake: { date: '2026-12-13', min: 4 * 60 + 2 } });
    expect(early.bedtimeMin).toBeGreaterThan(18 * 60);
    expect(early.bedtimeMin % 5).toBe(0);
    const odd = planBedtime({ ...base, latencyMin: 200, awakeMin: 300 });
    expect([odd.latencyMin, odd.awakeMin]).toEqual([45, 90]);
    const none = planBedtime({ ...base, latencyMin: 0, awakeMin: 0 });
    expect([none.latencyMin, none.awakeMin]).toEqual([5, 10]);
    const bad = planBedtime({ ...base, latencyMin: Number.NaN, awakeMin: null });
    expect([bad.latencyMin, bad.awakeMin]).toEqual([15, 35]);
  });
});

describe('plannedWake in the profile', () => {
  const p = { ...DEFAULT_USER_PROFILE };
  it('accepts a valid value, clears with null, ignores bad input and keeps it otherwise', () => {
    const set = normalizeUserProfilePatch(p, { plannedWake: { date: '2026-12-13', min: 330 } });
    expect(set.plannedWake).toEqual({ date: '2026-12-13', min: 330 });
    expect(normalizeUserProfilePatch(set, { age: 40 }).plannedWake).toEqual({ date: '2026-12-13', min: 330 });
    expect(normalizeUserProfilePatch(set, { plannedWake: null }).plannedWake).toBeNull();
    for (const bad of [{ date: 'x', min: 1 }, { date: '2026-12-13', min: 1440 }, { date: '2026-12-13', min: 1.5 }]) {
      expect(normalizeUserProfilePatch(set, { plannedWake: bad as never }).plannedWake).toEqual(set.plannedWake);
    }
    expect('plannedWake' in normalizeUserProfilePatch(p, { age: 40 })).toBe(false);
  });
});

describe('bedtime plan on Today', () => {
  afterEach(() => vi.useRealTimers());
  const TZ = 'Asia/Taipei';
  const night = (date: string, wakeH: number, wakeM: number): StoredSleepRow => {
    const end = Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + wakeH * 3600 + wakeM * 60;
    const start = end - 450 * 60;
    return {
      date,
      startTime: start,
      endTime: end,
      durationMin: 450,
      deepMin: 90,
      lightMin: 252,
      remMin: 108,
      awakeMin: 10,
      efficiency: 94,
      stages: [],
      avgHrvMs: 50,
      minHrvMs: 40,
      maxHrvMs: 60,
      hrvAnalysisTimeSec: start + 3600,
      avgHr: 55,
      inBedStartTs: start - 12 * 60,
      inBedEndTs: end + 300,
      tzOffsetMin: 480,
    };
  };
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
  const rows = days.map((d, i) => night(d, 6, 40 + (i % 3) * 5)); // wakes 06:40–06:50
  const reader = (plannedWake?: { date: string; min: number }): PulseDataReader => ({
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE, ...(plannedWake ? { plannedWake } : {}) }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: () => new Map(),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  });

  it('plans tonight from the usual wake time, honours tomorrow\'s override, and is absent for past days', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T20:00:00+08:00'));
    const today = buildDailyOverview(reader(), '2026-12-12', TZ);
    expect(today.bedtimePlan).toMatchObject({ forDate: '2026-12-13', wakeSource: 'usual' });
    // Six nights are too few to know this person's habits, so the defaults are used.
    expect(today.bedtimePlan).toMatchObject({ latencyMin: 15, awakeMin: 35 });
    expect(Math.abs(today.bedtimePlan!.wakeTimeMin - 405)).toBeLessThanOrEqual(5);
    const overridden = buildDailyOverview(reader({ date: '2026-12-13', min: 330 }), '2026-12-12', TZ);
    expect(overridden.bedtimePlan).toMatchObject({ wakeSource: 'override', wakeTimeMin: 330 });
    expect(buildDailyOverview(reader(), '2026-12-11', TZ).bedtimePlan).toBeNull();
  });
});

describe('the person\'s own time to fall asleep and time awake', () => {
  afterEach(() => vi.useRealTimers());
  const TZ = 'Asia/Taipei';
  const TODAY = '2026-12-12';
  const shift = (iso: string, d: number) =>
    new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
  const row = (
    date: string,
    { dur = 450, latency = 10 as number | null, awake = 30, wakeH = 7, staged = true } = {},
  ): StoredSleepRow => {
    const end = Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + wakeH * 3600;
    const start = end - (dur + awake) * 60;
    return {
      date,
      startTime: start,
      endTime: end,
      durationMin: dur,
      deepMin: staged ? Math.round(dur * 0.2) : 0,
      lightMin: staged ? dur - Math.round(dur * 0.2) - Math.round(dur * 0.22) : 0,
      remMin: staged ? Math.round(dur * 0.22) : 0,
      awakeMin: awake,
      efficiency: 90,
      stages: [],
      avgHrvMs: null,
      minHrvMs: null,
      maxHrvMs: null,
      hrvAnalysisTimeSec: null,
      avgHr: 55,
      inBedStartTs: latency == null ? null : start - latency * 60,
      inBedEndTs: end,
      tzOffsetMin: 480,
    };
  };
  const readerFor = (rows: StoredSleepRow[]): PulseDataReader => ({
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE, baseSleepNeedMin: 480 }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: () => new Map(),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  });
  const plan = (rows: StoredSleepRow[]) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${TODAY}T20:00:00+08:00`));
    return buildDailyOverview(readerFor(rows), TODAY, TZ).bedtimePlan!;
  };
  const nights = (n: number, opts?: Parameters<typeof row>[1]) =>
    Array.from({ length: n }, (_, i) => row(shift(TODAY, -i), opts));

  it('takes the median of recent nights, so one bad night does not move bedtime', () => {
    const usual = plan(nights(14, { dur: 480 }));
    expect(usual).toMatchObject({ latencyMin: 10, awakeMin: 30, timeInBedMin: 520 });
    const badLast = plan([row(TODAY, { dur: 480, latency: 45, awake: 110 }), ...nights(14, { dur: 480 }).slice(1)]);
    expect(badLast.timeInBedMin).toBe(usual.timeInBedMin);
  });

  it('needs 7 nights with a value for each habit, and uses the default for the other', () => {
    expect(plan(nights(6))).toMatchObject({ latencyMin: 15, awakeMin: 35 });
    expect(plan(nights(7))).toMatchObject({ latencyMin: 10, awakeMin: 30 });
    // No bed time from the band, and no wake detail at all.
    expect(plan(nights(14, { latency: null }))).toMatchObject({ latencyMin: 15, awakeMin: 30 });
    expect(plan(nights(14, { awake: 0, staged: false }))).toMatchObject({ latencyMin: 10, awakeMin: 35 });
  });

  it('looks past skipped nights and leaves naps out', () => {
    // Sleeping every other day, with a nap on the days between.
    const rows = Array.from({ length: 16 }, (_, i) =>
      i % 2 === 0
        ? row(shift(TODAY, -i), { latency: 20, awake: 40 })
        : row(shift(TODAY, -i), { dur: 40, latency: 0, awake: 0, wakeH: 15 }),
    );
    expect(plan(rows)).toMatchObject({ latencyMin: 20, awakeMin: 40 });
  });

  it('plans for the same need tomorrow is scored against', () => {
    // 150 min short two nights ago, then exactly the goal last night: nothing is owed any more.
    const rows = nights(20, { dur: 480 });
    rows[1] = row(shift(TODAY, -1), { dur: 330 });
    const p = plan(rows);
    const tomorrow = shift(TODAY, 1);
    vi.setSystemTime(new Date(`${tomorrow}T20:00:00+08:00`));
    const scored = buildDailyOverview(readerFor([row(tomorrow, { dur: 480 }), ...rows]), tomorrow, TZ);
    expect(p.sleepNeedMin).toBe(480);
    expect(scored.sleep.sleepNeedMin).toBe(p.sleepNeedMin);
  });
});
