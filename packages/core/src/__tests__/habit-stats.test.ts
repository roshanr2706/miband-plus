import { describe, expect, it } from 'vitest';
import { analyzeHabitImpact, shiftIsoDate } from '../index.js';
import {
  benjaminiHochberg,
  compareGroupsPValue,
  lag1Autocorrelation,
  twoSidedTTestP,
} from '../analytics/habitStats.js';

// Synthetic data only: a small seeded generator, so every run sees the same made-up days.
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const START = '2026-01-01';

/** `effectSd` moves the metrics on the morning after the first habit; the rest do nothing. */
function journal(seed: number, nDays: number, nHabits: number, effectSd = 0) {
  const r = rng(seed);
  const habits = Array.from({ length: nHabits }, (_, i) => ({ id: `h${i}`, label: null }));
  const log = new Map<string, Record<string, boolean>>();
  const points = new Map<string, { restingHrBpm: number; sleepScore: number; recoveryScore: number }>();
  const ar = [0, 0, 0];
  for (let i = 0; i <= nDays; i++) {
    const d = shiftIsoDate(START, i);
    const hit = i > 0 && log.get(shiftIsoDate(d, -1))!.h0 ? effectSd : 0;
    for (let k = 0; k < 3; k++) ar[k] = 0.4 * ar[k] + Math.sqrt(1 - 0.16) * normal(r);
    points.set(d, {
      restingHrBpm: 55 + 3 * (ar[0] + hit),
      sleepScore: 75 - 8 * (ar[1] + hit),
      recoveryScore: 65 - 12 * (ar[2] + hit),
    });
    if (i < nDays) log.set(d, Object.fromEntries(habits.map((h) => [h.id, r() < 0.3])));
  }
  return { habits, log, points };
}
const shown = (j: ReturnType<typeof journal>) =>
  analyzeHabitImpact(j.habits, j.log, j.points).impact.flatMap((i) =>
    i.metrics.filter((m) => m.strength != null && m.strength !== 'none').map((m) => ({ id: i.habit.id, ...m })),
  );

describe('habit statistics', () => {
  it('matches known two-sided t probabilities', () => {
    expect(twoSidedTTestP(2.228, 10)).toBeCloseTo(0.05, 3);
    expect(twoSidedTTestP(12.706, 1)).toBeCloseTo(0.05, 3);
    expect(twoSidedTTestP(1.96, 1e6)).toBeCloseTo(0.05, 3);
    expect(twoSidedTTestP(0, 7)).toBe(1);
    expect(twoSidedTTestP(-2.228, 10)).toBeCloseTo(0.05, 3);
    expect(twoSidedTTestP(60, 40)).toBeLessThan(1e-20);
  });

  it('measures day-to-day correlation on consecutive dates only', () => {
    const d = (i: number) => shiftIsoDate(START, i);
    const slow = Array.from({ length: 40 }, (_, i) => ({ date: d(i), value: i < 20 ? 1 : 0 }));
    expect(lag1Autocorrelation(slow)).toBeGreaterThan(0.85);
    expect(lag1Autocorrelation(slow)).toBeLessThanOrEqual(0.9);
    const flip = Array.from({ length: 40 }, (_, i) => ({ date: d(i), value: i % 2 }));
    expect(lag1Autocorrelation(flip)).toBe(0);
    // Every other day logged: no consecutive pairs to judge from.
    expect(lag1Autocorrelation(slow.filter((_, i) => i % 2 === 0))).toBe(0);
    expect(lag1Autocorrelation(slow.slice(15, 25))).toBe(0); // 9 pairs, below the minimum of 10
    expect(lag1Autocorrelation(slow.map((x) => ({ ...x, value: 3 })))).toBe(0);
  });

  it('is less sure when both the habit and the metric run in streaks', () => {
    const date = (i: number) => shiftIsoDate(START, i);
    const wave = (i: number) => (i % 3) + (i % 7) / 7;
    const streaks = Array.from({ length: 40 }, (_, i) => ({
      date: date(i),
      done: Math.floor(i / 10) % 2 === 0,
      value: wave(i) + (Math.floor(i / 10) % 2 === 0 ? 1.5 : 0),
    }));
    // The same days dealt out singly: equal groups and difference, no streaks.
    const [yes, no] = [streaks.filter((x) => x.done), streaks.filter((x) => !x.done)];
    const mixed = Array.from({ length: 40 }, (_, i) => ({
      ...(i % 2 === 0 ? yes[i / 2] : no[(i - 1) / 2]),
      date: date(i),
    }));
    expect(compareGroupsPValue(streaks)).toBeGreaterThan(compareGroupsPValue(mixed));
  });

  it('keeps only comparisons that pass the false discovery rate', () => {
    // m = 5, q = 0.10: limits 0.02, 0.04, 0.06, 0.08, 0.10
    expect(benjaminiHochberg([0.5, 0.001, 0.05, 0.045, 0.9], 0.1)).toEqual([false, true, true, true, false]);
    expect(benjaminiHochberg([0.03, 0.5, 0.6, 0.7, 0.9], 0.1)).toEqual([false, false, false, false, false]);
    expect(benjaminiHochberg([], 0.1)).toEqual([]);
  });
});

describe('habit effects against chance', () => {
  it('rarely shows an effect for habits that do nothing', () => {
    for (const [nDays, nHabits] of [[21, 4], [60, 4], [90, 12]] as const) {
      let withFalse = 0;
      for (let s = 0; s < 100; s++) if (shown(journal(1000 + s, nDays, nHabits)).length > 0) withFalse++;
      expect(withFalse, `${nDays} days, ${nHabits} habits`).toBeLessThanOrEqual(18);
    }
    // 300 simulated journals: about 2 s alone, longer on a busy machine.
  }, 30_000);

  it('still finds a large real effect after two months and names the right habit', () => {
    let found = 0;
    for (let s = 0; s < 40; s++) if (shown(journal(5000 + s, 60, 4, 1.5)).some((x) => x.id === 'h0' && x.worse)) found++;
    expect(found).toBeGreaterThanOrEqual(36);
  });

  it('never claims anything from a single entry, a one-sided journal or a metric that never changes', () => {
    const one = journal(1, 40, 1);
    [...one.log.keys()].forEach((d, i) => one.log.set(d, { h0: i === 5 }));
    one.points.set(shiftIsoDate(START, 6), { restingHrBpm: 120, sleepScore: 1, recoveryScore: 1 });
    expect(shown(one)).toEqual([]);

    const flat = journal(2, 40, 1);
    for (const [d] of flat.points) {
      const after = flat.log.get(shiftIsoDate(d, -1))?.h0;
      flat.points.set(d, { restingHrBpm: after ? 60.1 : 55.3, sleepScore: 70, recoveryScore: 60 });
    }
    // No spread inside the groups: nothing to compare the difference with, so no claim.
    expect(shown(flat)).toEqual([]);
  });
});
