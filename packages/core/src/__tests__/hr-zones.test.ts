import { describe, expect, it } from 'vitest';
import {
  calculateDailyStrain,
  calculateWorkoutZones,
  DEFAULT_USER_PROFILE,
  hrZoneBounds,
  hrZoneOf,
  normalizeUserProfilePatch,
} from '../index.js';

const START = 1_790_000_000 - (1_790_000_000 % 60);
const flat = (bpm: number, minutes: number, everySec = 60, start = START) =>
  Array.from({ length: (minutes * 60) / everySec }, (_, i) => ({ timestamp: start + i * everySec, bpm }));

describe('heart rate zones', () => {
  it('puts 125 bpm in Z1 by reserve and Z2 by max (upstream issue 60)', () => {
    expect(hrZoneOf(125, 180, 60, 'hrr')).toBe(1);
    expect(hrZoneOf(125, 180, 60, 'max')).toBe(2);
  });

  it('lists the lowest bpm of each zone, agreeing with hrZoneOf', () => {
    expect(hrZoneBounds(180, 60)).toEqual([120, 132, 144, 156, 168]);
    expect(hrZoneBounds(180, 60, 'max')).toEqual([90, 108, 126, 144, 162]);
    for (const method of ['hrr', 'max'] as const) {
      for (const [max, rest] of [[187, 53], [201, 71], [150, 125]]) {
        hrZoneBounds(max, rest, method).forEach((bpm, i) => {
          expect(hrZoneOf(bpm, max, rest, method)).toBeGreaterThan(i);
          expect(hrZoneOf(bpm - 1, max, rest, method)).toBeLessThanOrEqual(i);
        });
      }
    }
  });

  it('gives a workout the same zones as the day it is part of', () => {
    const samples = [...flat(125, 10), ...flat(150, 20, 60, START + 600)];
    const workout = { startTime: START, endTime: START + 1800, durationSec: 1800 };
    for (const method of ['hrr', 'max'] as const) {
      const own = calculateWorkoutZones(workout, samples, { maxHr: 180, restingHr: 60, method });
      const day = calculateDailyStrain(samples, {
        age: 40,
        sex: 'male',
        customMaxHr: 180,
        restingHr: 60,
        zoneMethod: method,
      });
      expect(own?.zonesSec.map((s) => s / 60)).toEqual(Object.values(day.zones));
      expect(own?.bounds).toEqual(day.zoneBounds);
    }
  });

  it('counts per-second readings and time below zone 1', () => {
    const samples = [...flat(100, 5, 1), ...flat(140, 5, 1, START + 300)];
    const workout = { startTime: START, endTime: START + 600, durationSec: 600 };
    expect(calculateWorkoutZones(workout, samples, { maxHr: 180, restingHr: 60 })).toMatchObject({
      belowSec: 300,
      zonesSec: [0, 300, 0, 0, 0],
    });
  });

  it('leaves sparse or partly missing readings to Xiaomi', () => {
    const workout = { startTime: START, endTime: START + 1800, durationSec: 1800 };
    const limits = { maxHr: 180, restingHr: 60 };
    expect(calculateWorkoutZones(workout, flat(140, 30, 300), limits)).toBeNull();
    expect(calculateWorkoutZones(workout, flat(140, 15), limits)).toBeNull();
    expect(calculateWorkoutZones(workout, [], limits)).toBeNull();
  });

  it('changes only the zones, never the strain, and is a saved setting', () => {
    const samples = flat(125, 10);
    const base = { age: 40, sex: 'male' as const, customMaxHr: 180, restingHr: 60 };
    const hrr = calculateDailyStrain(samples, base);
    const max = calculateDailyStrain(samples, { ...base, zoneMethod: 'max' });
    expect(max.rawTrimp).toBe(hrr.rawTrimp);
    expect([hrr.zones.zone1, max.zones.zone2]).toEqual([10, 10]);
    const saved = normalizeUserProfilePatch(DEFAULT_USER_PROFILE, { hrZoneMethod: 'max' });
    expect(saved.hrZoneMethod).toBe('max');
    expect(normalizeUserProfilePatch(saved, { hrZoneMethod: 'x' as never }).hrZoneMethod).toBe('max');
    expect('hrZoneMethod' in normalizeUserProfilePatch(DEFAULT_USER_PROFILE, {})).toBe(false);
  });
});
