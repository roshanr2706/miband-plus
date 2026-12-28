import { describe, expect, it } from 'vitest';
import {
  calculateDailyStrain,
  type HeartRateSample,
  type StrainOptions,
  whoCardioMinutes,
} from '../index.js';

// 30 years old: max 187. Resting 60 gives a reserve of 127 bpm.
const MALE: StrainOptions = { age: 30, sex: 'male', restingHr: 60 };
const atHrr = (hrr: number, o: StrainOptions = MALE) => {
  const max = 208 - 0.7 * o.age;
  return (o.restingHr as number) + hrr * (Math.round(max) - (o.restingHr as number));
};
/** One reading a minute at a steady share of heart-rate reserve. */
const steady = (minutes: number, hrr: number, o?: StrainOptions): HeartRateSample[] =>
  Array.from({ length: minutes }, (_, i) => ({ timestamp: 1_765_200_000 + i * 60, bpm: atHrr(hrr, o) }));

describe('TRIMP floor and ramp', () => {
  it('counts no load from sitting at a desk', () => {
    const desk = calculateDailyStrain(steady(360, 0.27), MALE);
    expect(desk.rawTrimp).toBe(0);
    expect(desk.strainPct).toBe(0);
  });

  it('gives moderate effort its full Banister weight', () => {
    const walk = calculateDailyStrain(steady(60, 0.45), MALE);
    expect(walk.rawTrimp).toBeCloseTo(41, 0);
    expect(walk.strainPct).toBe(47);
  });

  it('rises smoothly between the floor and moderate effort', () => {
    const at = (h: number) => calculateDailyStrain(steady(600, h), MALE).rawTrimp;
    expect(at(0.3)).toBe(0);
    expect(at(0.31)).toBeGreaterThan(0);
    expect(at(0.35)).toBeGreaterThan(at(0.31));
    expect(at(0.4)).toBeGreaterThan(at(0.35));
    // No step at 40 % HRR.
    expect(at(0.401) / at(0.399)).toBeLessThan(1.04);
  });

  it('leaves a run as it was: the ramp only touches effort below half of the reserve', () => {
    const run = calculateDailyStrain(steady(60, 0.75), MALE);
    // 60 * 0.75 * 0.64 * e^(1.92 * 0.75)
    expect(run.rawTrimp).toBeCloseTo(121.6, 0);
  });
});

describe('cardio minutes on the WHO scale', () => {
  it('counts moderate minutes once and vigorous minutes twice', () => {
    expect(whoCardioMinutes(calculateDailyStrain(steady(60, 0.75), MALE))).toBe(120);
    expect(whoCardioMinutes(calculateDailyStrain(steady(60, 0.45), MALE))).toBe(60);
    expect(whoCardioMinutes(calculateDailyStrain(steady(60, 0.38), MALE))).toBe(0);
    const mix = [...steady(30, 0.5), ...steady(20, 0.8).map((s) => ({ ...s, timestamp: s.timestamp + 1800 }))];
    const { moderateMin, vigorousMin } = calculateDailyStrain(mix, MALE);
    expect(moderateMin).toBe(30);
    expect(whoCardioMinutes({ moderateMin, vigorousMin })).toBe(70);
  });

  it('follows the person: the same walk is moderate at 70 and light at 25', () => {
    const walk = Array.from({ length: 40 }, (_, i) => ({ timestamp: 1_765_200_000 + i * 60, bpm: 105 }));
    const older = calculateDailyStrain(walk, { age: 70, sex: 'female', restingHr: 62 });
    const younger = calculateDailyStrain(walk, { age: 25, sex: 'female', restingHr: 62 });
    expect(whoCardioMinutes(older)).toBe(40);
    expect(whoCardioMinutes(younger)).toBe(0);
  });

  it('is 0 with no heart rate', () => {
    expect(whoCardioMinutes(calculateDailyStrain([], MALE))).toBe(0);
  });
});
