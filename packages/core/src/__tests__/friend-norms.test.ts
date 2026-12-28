import { describe, expect, it } from 'vitest';
import {
  calculateCardioFitness,
  estimateFriendMedianVo2,
  keytelKcalPerMin,
  type WorkoutRecord,
} from '../index.js';
import { fitnessAgeFor, friendVo2 } from '../analytics/friendNorms.js';

const SEXES = ['male', 'female', 'other'] as const;

function run(speedMPerMin: number, avgHr: number): WorkoutRecord {
  return {
    startTime: 1796030688,
    endTime: 1796032488,
    sportKey: 'outdoor_running',
    category: 'running',
    sportType: 1,
    durationSec: 1800,
    distanceM: speedMPerMin * 30,
    calories: 300,
    avgHr,
    maxHr: avgHr + 10,
    minHr: 100,
    avgPaceSecPerKm: 60000 / speedMPerMin,
    maxSpeedKmh: null,
    steps: null,
    avgCadence: null,
    zonesSec: { warmup: 0, fatBurn: 0, aerobic: 0, anaerobic: 0, extreme: 0 },
  };
}

describe('FRIEND 2022 reference values', () => {
  it('returns the table at each decade midpoint and straight lines between them', () => {
    expect(friendVo2(44.5, 'male', 50)).toBeCloseTo(35.3, 6);
    expect(friendVo2(54.5, 'female', 80)).toBeCloseTo(28.4, 6);
    expect(friendVo2(39.5, 'male', 50)).toBeCloseTo((39.7 + 35.3) / 2, 6);
    expect(friendVo2(64.5, 'other', 20)).toBeCloseTo((18.5 + 15.4) / 2, 6);
  });

  it('continues the first slope down to age 20, then stays flat at both ends', () => {
    expect(friendVo2(20, 'male', 50)).toBeCloseTo(46.5 + 0.68 * 4.5, 6);
    expect(friendVo2(12, 'male', 50)).toBe(friendVo2(20, 'male', 50));
    expect(friendVo2(100, 'female', 50)).toBeCloseTo(15.4, 6);
    expect(Number.isFinite(friendVo2(Number.NaN, 'other', 50))).toBe(true);
  });

  it('falls with age and keeps the percentiles in order for everyone', () => {
    for (const sex of SEXES) {
      for (let age = 10; age <= 100; age++) {
        const p = ([20, 40, 50, 60, 80] as const).map((q) => friendVo2(age, sex, q));
        for (let i = 1; i < p.length; i++) expect(p[i]).toBeGreaterThan(p[i - 1]);
        expect(friendVo2(age + 1, sex, 50)).toBeLessThanOrEqual(p[2]);
      }
    }
  });

  it('finds the age whose median equals the VO2 max', () => {
    expect(fitnessAgeFor(40, 45, 'male')).toBe(34);
    expect(fitnessAgeFor(30, 35, 'female')).toBe(32);
    expect(fitnessAgeFor(30, 45, 'male')).toBe(53);
    expect(fitnessAgeFor(26, 55, 'female')).toBe(43);
    expect(fitnessAgeFor(70, 45, 'male')).toBe(20);
    expect(fitnessAgeFor(10, 45, 'male')).toBe(85);
  });

  it('gives anyone at the median of their own age their own age', () => {
    for (const sex of SEXES) {
      for (const age of [12, 16, 19, 20, 24, 30, 47, 65, 80, 84, 90, 100]) {
        expect(fitnessAgeFor(friendVo2(age, sex, 50), age, sex), `${sex} ${age}`).toBe(age);
      }
    }
  });

  it('does not jump for people under 20, and never makes them younger than they are', () => {
    // The reference starts at 20: a little under it is a little older, not five years.
    expect(fitnessAgeFor(friendVo2(15, 'female', 50) - 0.5, 15, 'female')).toBe(16);
    expect(fitnessAgeFor(70, 15, 'female')).toBe(15);
  });
});

describe('cardio fitness against the reference', () => {
  const base = { sex: 'male' as const, restingHrBaseline: 52, workouts: [] };

  it('uses the 20th, 40th, 60th and 80th percentiles for the rating bands', () => {
    const r = calculateCardioFitness({ ...base, age: 45 });
    const at = (q: 20 | 40 | 50 | 60 | 80) => Math.round(friendVo2(45, 'male', q) * 10) / 10;
    expect(r.normRange).toEqual({
      normMid: at(50),
      fairMin: at(20),
      goodMin: at(40),
      excellentMin: at(60),
      superiorMin: at(80),
    });
  });

  it('has the same median behind calories and fitness', () => {
    expect(estimateFriendMedianVo2(45, 'female')).toBe(friendVo2(45, 'female', 50));
    for (const sex of SEXES) {
      for (const age of [10, 30, 70, 110, Number.NaN]) {
        expect(keytelKcalPerMin(130, 70, age || 30, sex, null)).toBeGreaterThan(2);
      }
    }
  });

  it('gives a rating and a finite fitness age for every age and sex with a run', () => {
    for (const sex of SEXES) {
      for (const age of [10, 15, 21, 45, 67, 85, 110, Number.NaN]) {
        const r = calculateCardioFitness({ age, sex, restingHrBaseline: 55, workouts: [run(130, 135)] });
        expect(r.method, `${sex} ${age}`).toBe('running_calibrated');
        expect(Number.isFinite(r.fitnessAge)).toBe(true);
        expect(r.rating).not.toBeNull();
      }
    }
  });

  it('can still rate an 85 year old walker below superior', () => {
    // 5 km/h at a high heart rate: the walk test gives a low value, which must not be lifted to 20.
    const slowWalk: WorkoutRecord = {
      ...run(84, 118),
      sportKey: 'outdoor_walking',
      category: 'outdoor_walking',
      sportType: 3,
    };
    const r = calculateCardioFitness({ age: 82, sex: 'female', weightKg: 62, restingHrBaseline: 66, workouts: [slowWalk] });
    expect(r.method).toBe('walking_calibrated');
    expect(r.vo2Max).toBeLessThan(20);
    expect(r.rating).toBe('poor');
  });
});
