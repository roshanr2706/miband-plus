import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  DEFAULT_USER_PROFILE,
  deriveAutonomicStressSamples,
  type HeartRateSample,
  parseMinuteStepsRecords,
  parseStepsRecords,
  type PulseDataReader,
  type RawFitnessEntry,
} from '../index.js';

// Synthetic fixtures only: one made-up day in a fixed UTC+8 zone.
const TZ = 'Asia/Taipei';
const DAY = '2026-12-12';
const dayStart = Math.floor(Date.parse(`${DAY}T00:00:00+08:00`) / 1000);
const at = (h: number, m = 0) => dayStart + h * 3600 + m * 60;

function stepEntry(t: number, steps: number, sid?: string): RawFitnessEntry {
  return { time: t, ...(sid ? { sid } : {}), value: JSON.stringify({ time: t, steps }) };
}

function hrMinutes(start: number, minutes: number, bpm: (i: number) => number): HeartRateSample[] {
  return Array.from({ length: minutes }, (_, i) => ({ timestamp: start + i * 60, bpm: bpm(i) }));
}

describe('parseMinuteStepsRecords', () => {
  it('keeps each minute, and the minutes of an hour add up to the hourly total', () => {
    const entries = [
      stepEntry(at(9, 5), 40),
      stepEntry(at(9, 6), 55),
      stepEntry(at(9, 6), 55), // duplicate entry for the same minute
      stepEntry(at(9, 30), 12),
      stepEntry(at(10, 1), 80),
    ];
    const minutes = parseMinuteStepsRecords(entries, TZ);
    expect(minutes.map((m) => [m.timestamp, m.steps])).toEqual([
      [at(9, 5), 40],
      [at(9, 6), 55],
      [at(9, 30), 12],
      [at(10, 1), 80],
    ]);

    const hourly = parseStepsRecords(entries, TZ);
    for (const h of hourly) {
      const sum = minutes
        .filter((m) => m.timestamp >= h.timestamp && m.timestamp < h.timestamp + 3600)
        .reduce((a, m) => a + m.steps, 0);
      expect(sum).toBe(h.steps);
    }
  });

  it('uses the same stream per hour as the hourly totals (band over phone, never both)', () => {
    const band = 'xiaomi.watch.demo';
    const entries = [
      // 09:00 hour: band and phone both counted the same walk; the band wins.
      stepEntry(at(9, 10), 100, band),
      stepEntry(at(9, 11), 90, band),
      stepEntry(at(9, 10), 120, 'hlth.gen_phone'),
      stepEntry(at(9, 12), 60, 'hlth.gen_phone'),
      // 10:00 hour: band off the wrist, only the phone has steps.
      stepEntry(at(10, 20), 0, band),
      stepEntry(at(10, 20), 70, 'hlth.gen_phone'),
    ];
    const minutes = parseMinuteStepsRecords(entries, TZ);
    expect(minutes.map((m) => [m.timestamp, m.steps])).toEqual([
      [at(9, 10), 100],
      [at(9, 11), 90],
      [at(10, 20), 70],
    ]);
    const hourly = parseStepsRecords(entries, TZ);
    expect(hourly.map((h) => h.steps)).toEqual([190, 70]);
  });

  it('floors timestamps to the minute and drops minutes without steps', () => {
    const minutes = parseMinuteStepsRecords(
      [stepEntry(at(9, 5) + 17, 30), stepEntry(at(9, 5) + 42, 5), stepEntry(at(9, 7), 0)],
      TZ,
    );
    expect(minutes.map((m) => [m.timestamp, m.steps])).toEqual([[at(9, 5), 35]]);
  });
});

describe('stress walking check with minute steps', () => {
  // 10:00-11:00: a 12-minute brisk walk at the start of the hour, then 45 minutes seated at
  // a raised heart rate. All 1,400 steps of the hour fall inside the walk.
  const hrSamples: HeartRateSample[] = [
    ...hrMinutes(at(9), 60, () => 60),
    ...hrMinutes(at(10), 60, (i) => (i < 12 ? 100 : 90 + (i % 4))),
    ...hrMinutes(at(11), 60, () => 60),
  ];
  const hourlySteps = [
    { ts: at(9), steps: 100 },
    { ts: at(10), steps: 1400 },
    { ts: at(11), steps: 60 },
  ];
  const walkMinutes = Array.from({ length: 12 }, (_, i) => ({
    ts: at(10, i),
    steps: i < 8 ? 120 : 110,
  })); // 8 * 120 + 4 * 110 = 1400
  const quietMinutes = [
    ...Array.from({ length: 10 }, (_, i) => ({ ts: at(9, i * 6), steps: 10 })),
    ...Array.from({ length: 6 }, (_, i) => ({ ts: at(11, i * 10), steps: 10 })),
  ];
  const base = { hrSamples, baselineRhrBpm: 55, age: 34, hourlySteps };
  const avgIn = (samples: Array<{ timestamp: number; value: number }>, from: number, to: number) => {
    const inRange = samples.filter((s) => s.timestamp >= from && s.timestamp < to);
    return inRange.reduce((a, s) => a + s.value, 0) / inRange.length;
  };

  it('stops a short walk from hiding seated stress in the rest of the hour', () => {
    const hourlyOnly = deriveAutonomicStressSamples(base);
    const withMinutes = deriveAutonomicStressSamples({
      ...base,
      minuteSteps: [...quietMinutes, ...walkMinutes],
    });

    const seatedBefore = avgIn(hourlyOnly.samples, at(10, 15), at(11));
    const seatedAfter = avgIn(withMinutes.samples, at(10, 15), at(11));
    expect(seatedAfter).toBeGreaterThan(seatedBefore + 3);

    // The walking quarter-hour (sample stamped at its midpoint, 10:07:30) used to be scored as
    // stress; it is now recognised as exercise and left out.
    const walkBinMid = at(10) + 450;
    expect(hourlyOnly.samples.find((s) => s.timestamp === walkBinMid)?.value).toBeGreaterThan(50);
    expect(withMinutes.samples.some((s) => s.timestamp === walkBinMid)).toBe(false);
  });

  it('gives the same result as hourly steps when steps are spread evenly over the hour', () => {
    const even = Array.from({ length: 60 }, (_, i) => ({ ts: at(10, i), steps: 20 }));
    const evenHourly = [{ ts: at(10), steps: 1200 }];
    const a = deriveAutonomicStressSamples({ ...base, hourlySteps: evenHourly });
    const b = deriveAutonomicStressSamples({ ...base, hourlySteps: evenHourly, minuteSteps: even });
    expect(b).toEqual(a);
  });

  it('falls back to the hourly total when minute steps cover too little of the hour', () => {
    // Only 500 of the hour's 1,400 steps are known per minute (e.g. an hour synced before this
    // change): the hour is treated exactly as before.
    const partial = walkMinutes.slice(0, 4).map((m) => ({ ...m, steps: 125 }));
    const hourlyOnly = deriveAutonomicStressSamples(base);
    const withPartial = deriveAutonomicStressSamples({ ...base, minuteSteps: partial });
    expect(withPartial).toEqual(hourlyOnly);
  });

  it('changes nothing when no minute steps are given', () => {
    expect(deriveAutonomicStressSamples({ ...base, minuteSteps: [] })).toEqual(
      deriveAutonomicStressSamples(base),
    );
  });
});

describe('minute steps parity', () => {
  it('Today and Trends (sync and async) give the same stress with minute steps', async () => {
    const hrSamples: HeartRateSample[] = [
      ...hrMinutes(at(9), 60, () => 62),
      ...hrMinutes(at(10), 60, (i) => (i < 12 ? 100 : 90 + (i % 4))),
      ...hrMinutes(at(11), 60, () => 64),
    ];
    const hourlySteps = [
      { ts: at(9), steps: 80 },
      { ts: at(10), steps: 1400 },
      { ts: at(11), steps: 60 },
    ];
    const minuteSteps = [
      ...Array.from({ length: 8 }, (_, i) => ({ ts: at(9, i * 7), steps: 10 })),
      ...Array.from({ length: 12 }, (_, i) => ({ ts: at(10, i), steps: i < 8 ? 120 : 110 })),
      ...Array.from({ length: 6 }, (_, i) => ({ ts: at(11, i * 10), steps: 10 })),
    ];
    const inRange = <T>(s: string, e: string, v: T) =>
      DAY >= s && DAY <= e ? new Map([[DAY, v]]) : new Map<string, T>();
    const profile = { ...DEFAULT_USER_PROFILE, age: 34, stressSource: 'autonomic' as const };

    const makeReader = (withMinutes: boolean): PulseDataReader => ({
      getUserProfile: () => profile,
      getSleepSessionsByDateRange: () => [],
      getRestingHrRange: () => new Map([[DAY, 55]]),
      getHeartRateByDateRange: (s, e) => inRange(s, e, hrSamples),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map([[DAY, 1540]]),
      getHourlyStepsByDateRange: (s, e) => inRange(s, e, hourlySteps),
      ...(withMinutes
        ? { getMinuteStepsByDateRange: (s: string, e: string) => inRange(s, e, minuteSteps) }
        : {}),
      getCaloriesByDateRange: () => new Map([[DAY, 200]]),
      getWorkoutsByDateRange: () => [],
    });
    const toAsync = (r: PulseDataReader): AsyncPulseDataReader => ({
      getUserProfile: async () => r.getUserProfile(),
      getSleepSessionsByDateRange: async (s, e) => r.getSleepSessionsByDateRange(s, e),
      getRestingHrRange: async (s, e) => r.getRestingHrRange(s, e),
      getHeartRateByDateRange: async (s, e) => r.getHeartRateByDateRange(s, e),
      getSpO2ByDateRange: async (s, e) => r.getSpO2ByDateRange(s, e),
      getSpO2SamplesByTimestampRange: async (s, e) => r.getSpO2SamplesByTimestampRange(s, e),
      getStepsByDateRange: async (s, e) => r.getStepsByDateRange(s, e),
      getHourlyStepsByDateRange: async (s, e) => r.getHourlyStepsByDateRange!(s, e),
      ...(r.getMinuteStepsByDateRange
        ? {
            getMinuteStepsByDateRange: async (s: string, e: string) =>
              r.getMinuteStepsByDateRange!(s, e),
          }
        : {}),
      getCaloriesByDateRange: async (s, e) => r.getCaloriesByDateRange(s, e),
      getWorkoutsByDateRange: async (s, e) => r.getWorkoutsByDateRange(s, e),
    });

    const reader = makeReader(true);
    const today = buildDailyOverview(reader, DAY, TZ);
    expect(await buildDailyOverviewAsync(toAsync(reader), DAY, TZ)).toEqual(today);
    const trends = buildTrends(reader, 7, DAY, undefined, TZ);
    expect(await buildTrendsAsync(toAsync(reader), 7, DAY, undefined, TZ)).toEqual(trends);
    const point = trends.points[trends.points.length - 1];
    expect(point.stressAvg).toBe(today.stress.avg);
    expect(point.highStressMin).toBe(today.stress.highStressMin);

    // And the minute steps really are used: the same day without them scores differently.
    const todayHourlyOnly = buildDailyOverview(makeReader(false), DAY, TZ);
    expect(today.stress.avg).not.toBeNull();
    expect(todayHourlyOnly.stressSeries).not.toEqual(today.stressSeries);
  });
});
