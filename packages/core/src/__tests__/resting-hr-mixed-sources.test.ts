import { describe, expect, it } from 'vitest';
import {
  analyzeHabitImpact,
  type ComparisonDailyPoint,
  computePeriodComparison,
  type RestingHrSource,
  shiftIsoDate,
} from '../index.js';

// Synthetic values only: the band's own resting HR of 55, or an average sleeping HR of 64.
const end = '2026-12-12';
const value = (source: RestingHrSource, i: number) => (source === 'band' ? 55 : 64) + (i % 3) - 1;

const point = (daysAgo: number, source: RestingHrSource): ComparisonDailyPoint => ({
  date: shiftIsoDate(end, -daysAgo),
  recoveryScore: 70,
  hrvMs: null,
  restingHrBpm: value(source, daysAgo),
  restingHrSource: source,
  sleepDurationMin: 460,
  steps: 0,
  activeCalories: 0,
  strainPct: 0,
});

describe('resting HR from two sources', () => {
  const rhrRow = (points: ComparisonDailyPoint[]) =>
    computePeriodComparison({ targetDate: end, isTargetToday: true, dailyPoints: points }).rows.find(
      (r) => r.key === 'rhr',
    )!;

  it('compares a day only with days from the same source', () => {
    const points = Array.from({ length: 31 }, (_, i) => point(i, i % 4 === 0 ? 'average' : 'band'));
    const row = rhrRow(points);
    expect(row.todayValue).toBe(63);
    expect(row.w30.count).toBe(7);
    expect(Math.abs(row.w30.delta!)).toBeLessThanOrEqual(2);
    expect(row.w7.count).toBe(1);
    // Without a source on the points nothing is left out.
    expect(rhrRow(points.map((p) => ({ ...p, restingHrSource: undefined }))).w30.count).toBe(30);
  });

  it('does not take a change of source for the effect of a habit', () => {
    const habits = [{ id: 'h', label: null }];
    const log = new Map<string, Record<string, boolean>>();
    const points = new Map<string, Parameters<typeof analyzeHabitImpact>[2] extends Map<string, infer P> ? P : never>();
    for (let i = 60; i >= 0; i--) {
      const date = shiftIsoDate(end, -i);
      const hadHabit = i >= 41;
      log.set(date, { h: i % 2 === 0 ? hadHabit : false });
      // The band began to send its own value 40 days ago, when the habit stopped.
      const source = i > 40 ? 'average' : 'band';
      points.set(date, { restingHrBpm: value(source, i), restingHrSource: source, sleepScore: 80, recoveryScore: 70 });
    }
    const [impact] = analyzeHabitImpact(habits, log, points).impact;
    const rhr = impact.metrics.find((m) => m.metric === 'restingHrBpm')!;
    expect(['none', null]).toContain(rhr.strength);
    expect(rhr.withDays + rhr.withoutDays).toBe(41);
  });
});
