import { describe, expect, it } from 'vitest';
import {
  calculateHrEnergy,
  DEFAULT_STRAIN_CEILING,
  resolveStrainCeiling,
  strainFromTrimp,
  type UserProfileSettings,
} from '../index.js';

const T0 = 1_766_448_000;
const profile = { age: 25, sex: 'male', weightKg: 70, heightCm: 175 } as unknown as UserProfileSettings;
const minutes = <V>(n: number, f: (i: number) => V) => Array.from({ length: n }, (_, i) => f(i));
const kcal = (
  bpm: (i: number) => number,
  steps: (i: number) => number,
  exercise?: Array<{ startTime: number; endTime: number }>,
  n = 600,
) => {
  const minuteSteps = minutes(n, (i) => ({ ts: T0 + i * 60, steps: steps(i) })).filter((m) => m.steps > 0);
  const total = minuteSteps.reduce((s, m) => s + m.steps, 0);
  const hr = minutes(n, (i) => ({ timestamp: T0 + i * 60, bpm: bpm(i) }));
  return calculateHrEnergy(hr, profile, 60, null, [], total, undefined, { minuteSteps, exercise })!.activeKcal;
};

describe('calories check heart rate against steps', () => {
  it('counts a ten-hour shift on your feet as light work, not as ten hours of exercise', () => {
    const shift = kcal(() => 120, (i) => (i % 4 === 0 ? 45 : 0));
    // Light work on your feet is about 1 to 2 METs above rest: 700 to 1400 kcal here.
    expect(shift).toBeGreaterThan(700);
    expect(shift).toBeLessThan(1400);
  });

  it('gives a raised heart rate without any movement little', () => {
    expect(kcal(() => 115, () => 0)).toBeLessThan(300);
  });

  it('keeps a run at full value, logged or not', () => {
    const run = { startTime: T0, endTime: T0 + 3600 };
    const logged = kcal(() => 165, () => 165, [run], 60);
    expect(logged).toBeGreaterThan(550);
    expect(kcal(() => 165, () => 165, undefined, 60) / logged).toBeGreaterThan(0.95);
  });

  it('trusts heart rate for a logged ride, which has no steps', () => {
    const ride = { startTime: T0, endTime: T0 + 3600 };
    expect(kcal(() => 140, () => 0, [ride], 60)).toBeGreaterThan(kcal(() => 140, () => 0, undefined, 60) * 1.4);
  });
});

describe('personal strain ceiling', () => {
  const opts = { sex: 'male' as const, maxHr: 190, restingHr: 50 };
  const ride = (date: string, hours: number) => ({ date, durationSec: hours * 3600, avgHr: 145 });

  it('stays at the default without long training days', () => {
    expect(resolveStrainCeiling([], '2026-12-24', opts)).toBe(DEFAULT_STRAIN_CEILING);
    expect(resolveStrainCeiling([ride('2026-12-20', 0.5)], '2026-12-24', opts)).toBe(DEFAULT_STRAIN_CEILING);
  });

  it('rises with repeated long days, not with one, and forgets them after 90 days', () => {
    const one = [ride('2026-12-10', 5)];
    const two = [...one, ride('2026-12-17', 4)];
    expect(resolveStrainCeiling(one, '2026-12-24', opts)).toBe(DEFAULT_STRAIN_CEILING);
    const high = resolveStrainCeiling(two, '2026-12-24', opts);
    expect(high).toBeGreaterThan(DEFAULT_STRAIN_CEILING);
    expect(resolveStrainCeiling(two, '2026-12-17', opts)).toBe(DEFAULT_STRAIN_CEILING);
    expect(resolveStrainCeiling(two, '2027-04-01', opts)).toBe(DEFAULT_STRAIN_CEILING);
    expect(strainFromTrimp(200, high).strainPct).toBeLessThan(strainFromTrimp(200).strainPct);
  });
});
