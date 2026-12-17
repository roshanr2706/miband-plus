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
  it('counts back from the usual wake time with efficiency and time to fall asleep', () => {
    const plan = planBedtime({ ...base, efficiencyPct: 90, latencyMin: 15 });
    // 450 / 0.9 + 15 = 515 min in bed → 06:45 − 8h35 = 22:10.
    expect(plan).toMatchObject({
      wakeSource: 'usual',
      wakeTimeMin: 405,
      sleepNeedMin: 450,
      timeInBedMin: 515,
      bedtimeMin: 22 * 60 + 10,
    });
  });

  it('adds debt and strain the same way the sleep score does', () => {
    const plan = planBedtime({ ...base, debtMin: 100, strainPct: 80 });
    expect(plan.sleepNeedMin).toBe(calculateSleepNeed(450, 100, 80));
    expect(plan.sleepNeedMin).toBe(450 + 40 + 30);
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
    const odd = planBedtime({ ...base, efficiencyPct: 40, latencyMin: 200 });
    expect([odd.efficiencyPct, odd.latencyMin]).toEqual([75, 45]);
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
    expect(today.bedtimePlan).toMatchObject({ forDate: '2026-12-13', wakeSource: 'usual', latencyMin: 12 });
    expect(Math.abs(today.bedtimePlan!.wakeTimeMin - 405)).toBeLessThanOrEqual(5);
    const overridden = buildDailyOverview(reader({ date: '2026-12-13', min: 330 }), '2026-12-12', TZ);
    expect(overridden.bedtimePlan).toMatchObject({ wakeSource: 'override', wakeTimeMin: 330 });
    expect(buildDailyOverview(reader(), '2026-12-11', TZ).bedtimePlan).toBeNull();
  });
});
