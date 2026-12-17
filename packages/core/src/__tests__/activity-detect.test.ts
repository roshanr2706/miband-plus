import { describe, expect, it } from 'vitest';
import {
  type ActivityLabel,
  applyActivityLabels,
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  DEFAULT_USER_PROFILE,
  deriveAutonomicStressSamples,
  detectActivities,
  type HeartRateSample,
  parseActivityLabelPayload,
  type PulseDataReader,
} from '../index.js';

// Synthetic fixtures only. Age 34 → max HR 184; resting HR 55 → 50% of reserve = 119.5 bpm.
const TZ = 'Asia/Taipei';
const DAY = '2026-12-12';
const PREV = '2026-12-11';
const at = (h: number, m = 0, date = DAY) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;
const hrMinutes = (start: number, minutes: number, bpm: (i: number) => number): HeartRateSample[] =>
  Array.from({ length: minutes }, (_, i) => ({ timestamp: start + i * 60, bpm: bpm(i) }));
const base = { restingHrBpm: 55, age: 34, sex: 'male' as const };

describe('detectActivities', () => {
  it('finds a 20-minute stretch at or above 50% of heart rate reserve, bridging a 2-minute dip', () => {
    const hr = [
      ...hrMinutes(at(9), 60, () => 70),
      ...hrMinutes(at(10), 20, (i) => (i === 8 || i === 9 ? 105 : 130)),
      ...hrMinutes(at(10, 20), 40, () => 72),
    ];
    const found = detectActivities({ ...base, hrSamples: hr });
    expect(found).toHaveLength(1);
    expect(found[0].startTime).toBe(at(10));
    expect(found[0].endTime).toBe(at(10, 20));
    expect(found[0].durationMin).toBe(20);
    expect(found[0].avgBpm).toBeGreaterThan(120);
    expect(found[0].strainIndex).toBeGreaterThan(0);
    expect(found[0].zones.zone1).toBeGreaterThan(15); // 130 bpm = 58% of reserve
  });

  it('splits on a dip of 3 minutes or more, and ignores stretches under 10 minutes', () => {
    const hr = [
      ...hrMinutes(at(10), 12, () => 130),
      ...hrMinutes(at(10, 12), 3, () => 100), // 3-minute dip: splits
      ...hrMinutes(at(10, 15), 8, () => 130), // 8 minutes: too short
    ];
    const found = detectActivities({ ...base, hrSamples: hr });
    expect(found.map((a) => [a.startTime, a.durationMin])).toEqual([[at(10), 12]]);
  });

  it('skips sleep and logged workouts, and finds nothing in sparse heart rate', () => {
    const hr = hrMinutes(at(6), 30, () => 130);
    expect(
      detectActivities({ ...base, hrSamples: hr, sleepIntervals: [{ startTime: at(5), endTime: at(7) }] }),
    ).toEqual([]);
    expect(
      detectActivities({ ...base, hrSamples: hr, workouts: [{ startTime: at(6), endTime: at(6, 30) }] }),
    ).toEqual([]);
    // One reading every 10 minutes: never 10 minutes without a 3-minute gap.
    const sparse = Array.from({ length: 6 }, (_, i) => ({ timestamp: at(6, i * 10), bpm: 140 }));
    expect(detectActivities({ ...base, hrSamples: sparse })).toEqual([]);
    // No usable resting HR: nothing.
    expect(detectActivities({ ...base, restingHrBpm: null, hrSamples: hr })).toEqual([]);
  });

  it('guesses the type from minute steps, else hourly steps', () => {
    const hr = hrMinutes(at(10), 20, () => 135);
    const minuteSteps = (perMin: number) =>
      Array.from({ length: 20 }, (_, i) => ({ ts: at(10, i), steps: perMin }));
    const guess = (extra: object) => detectActivities({ ...base, hrSamples: hr, ...extra })[0];
    expect(guess({ minuteSteps: minuteSteps(160) }).guess).toBe('running');
    expect(guess({ minuteSteps: minuteSteps(110) }).guess).toBe('walking');
    expect(guess({ minuteSteps: minuteSteps(5) }).guess).toBe('cardio');
    const walk = guess({ minuteSteps: minuteSteps(110) });
    expect([walk.steps, walk.stepsPerMin, walk.kind, walk.confirmed]).toEqual([2200, 110, 'walking', false]);
    // Hourly only: 6,600 steps in the hour, 20 of its minutes → 2,200 steps.
    const hourly = guess({ hourlySteps: [{ ts: at(10), steps: 6600 }] });
    expect([hourly.steps, hourly.guess]).toEqual([2200, 'walking']);
    expect(guess({}).steps).toBeNull();
  });

  it('reports how many minutes the band itself rated as active', () => {
    const hr = hrMinutes(at(10), 20, () => 135);
    const active = Array.from({ length: 15 }, (_, i) => at(10, i));
    const a = detectActivities({ ...base, hrSamples: hr, activeMinuteTs: active })[0];
    expect([a.bandActiveMinutes, a.bandConfirmed]).toEqual([15, true]);
    const b = detectActivities({ ...base, hrSamples: hr, activeMinuteTs: [] })[0];
    expect([b.bandActiveMinutes, b.bandConfirmed]).toEqual([0, false]);
    const c = detectActivities({ ...base, hrSamples: hr })[0];
    expect([c.bandActiveMinutes, c.bandConfirmed]).toEqual([null, null]);
  });
});

describe('activity labels', () => {
  const found = detectActivities({
    ...base,
    hrSamples: [...hrMinutes(at(10), 20, () => 135), ...hrMinutes(at(15), 30, () => 135)],
  });
  const label = (start: number, end: number, extra: Partial<ActivityLabel>): ActivityLabel => ({
    startTime: start,
    endTime: end,
    date: DAY,
    kind: null,
    dismissed: false,
    ...extra,
  });

  it('applies a label to the activity it mostly overlaps, even if the span shifted slightly', () => {
    const out = applyActivityLabels(found, [
      label(at(10, 2), at(10, 22), { kind: 'cycling' }),
      label(at(15), at(15, 30), { dismissed: true }),
    ]);
    expect(out).toHaveLength(1);
    expect([out[0].startTime, out[0].kind, out[0].confirmed]).toEqual([at(10), 'cycling', true]);
    // Confirm without a type keeps the guess.
    const confirmed = applyActivityLabels(found, [label(at(10), at(10, 20), {})]);
    expect([confirmed[0].kind, confirmed[0].confirmed]).toEqual([found[0].kind, true]);
    const noted = applyActivityLabels(found, [label(at(10), at(10, 20), { effort: 8, note: 'felt strong' })]);
    expect([noted[0].effort, noted[0].note]).toEqual([8, 'felt strong']);
    // A label touching only a sliver does not apply.
    expect(applyActivityLabels(found, [label(at(10, 15), at(10, 40), { dismissed: true })])).toHaveLength(2);
  });

  it('validates the label payload and dates it in the time zone', () => {
    expect(parseActivityLabelPayload({ startTime: at(0, 30), endTime: at(1), kind: 'running' }, TZ)).toEqual({
      startTime: at(0, 30),
      endTime: at(1),
      date: DAY,
      kind: 'running',
      dismissed: false,
      effort: null,
      note: null,
    });
    expect(parseActivityLabelPayload({ startTime: at(1), endTime: at(1, 20), dismissed: true }, TZ)?.dismissed).toBe(true);
    const rated = parseActivityLabelPayload(
      { startTime: at(1), endTime: at(1, 20), kind: 'cycling', effort: 7, note: '  hill repeats  ' },
      TZ,
    );
    expect([rated?.effort, rated?.note]).toEqual([7, 'hill repeats']);
    expect(
      parseActivityLabelPayload({ startTime: at(1), endTime: at(1, 20), note: 'x'.repeat(900) }, TZ)?.note,
    ).toHaveLength(500);
    expect(parseActivityLabelPayload({ startTime: at(1), endTime: at(1, 20), note: '   ' }, TZ)?.note).toBeNull();
    for (const bad of [
      null,
      'x',
      { startTime: at(1), endTime: at(1) },
      { startTime: at(1), endTime: at(1) + 2 * 86400 },
      { startTime: at(1), endTime: at(2), kind: 'swimming' },
      { startTime: at(1), endTime: at(2), dismissed: 'yes' },
      { startTime: at(1), endTime: at(2), effort: 0 },
      { startTime: at(1), endTime: at(2), effort: 11 },
      { startTime: at(1), endTime: at(2), effort: 6.5 },
      { startTime: at(1), endTime: at(2), note: 42 },
      { startTime: 1.5, endTime: at(2) },
    ]) {
      expect(parseActivityLabelPayload(bad, TZ)).toBeNull();
    }
  });
});

describe('detected activities on Today, Trends and stress', () => {
  // A calm day with an unlogged 20-minute ride (high HR, few steps) at 14:00.
  const dayHr = [
    ...hrMinutes(at(8), 360, () => 75),
    ...hrMinutes(at(14), 20, () => 135),
    ...hrMinutes(at(14, 20), 45, () => 98), // still raised after the ride
    ...hrMinutes(at(15, 5), 295, (i) => 78 + (i % 3)),
  ];
  const prevHr = hrMinutes(at(8, 0, PREV), 720, () => 74);
  const hourlySteps = Array.from({ length: 12 }, (_, i) => ({ ts: at(8 + i), steps: 300 }));
  const profile = { ...DEFAULT_USER_PROFILE, age: 34, sex: 'male' as const, stressSource: 'autonomic' as const };

  const makeReader = (labels: ActivityLabel[]): PulseDataReader => {
    const hrBy = new Map([
      [PREV, prevHr],
      [DAY, dayHr],
    ]);
    const pick = <T>(m: Map<string, T>, s: string, e: string) =>
      new Map([...m].filter(([d]) => d >= s && d <= e));
    return {
      getUserProfile: () => profile,
      getSleepSessionsByDateRange: () => [],
      getRestingHrRange: (s, e) =>
        pick(new Map(Array.from({ length: 70 }, (_, i) => [new Date(Date.parse(`${DAY}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10), 55])), s, e),
      getHeartRateByDateRange: (s, e) => pick(hrBy, s, e),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map([[DAY, 3600]]),
      getHourlyStepsByDateRange: (s, e) => pick(new Map([[DAY, hourlySteps]]), s, e),
      getActivityLabelsByDateRange: (s, e) => labels.filter((l) => l.date >= s && l.date <= e),
      getCaloriesByDateRange: () => new Map(),
      getWorkoutsByDateRange: () => [],
    };
  };
  const toAsync = (r: PulseDataReader): AsyncPulseDataReader => ({
    getUserProfile: async () => r.getUserProfile(),
    getSleepSessionsByDateRange: async (s, e) => r.getSleepSessionsByDateRange(s, e),
    getRestingHrRange: async (s, e) => r.getRestingHrRange(s, e),
    getHeartRateByDateRange: async (s, e) => r.getHeartRateByDateRange(s, e),
    getSpO2ByDateRange: async (s, e) => r.getSpO2ByDateRange(s, e),
    getSpO2SamplesByTimestampRange: async (s, e) => r.getSpO2SamplesByTimestampRange(s, e),
    getStepsByDateRange: async (s, e) => r.getStepsByDateRange(s, e),
    getHourlyStepsByDateRange: async (s, e) => r.getHourlyStepsByDateRange!(s, e),
    getActivityLabelsByDateRange: async (s, e) => r.getActivityLabelsByDateRange!(s, e),
    getCaloriesByDateRange: async (s, e) => r.getCaloriesByDateRange(s, e),
    getWorkoutsByDateRange: async (s, e) => r.getWorkoutsByDateRange(s, e),
  });

  it('lists the activity identically on Today and Trends (sync and async)', async () => {
    const reader = makeReader([]);
    const today = buildDailyOverview(reader, DAY, TZ);
    expect(today.detectedActivities).toHaveLength(1);
    const a = today.detectedActivities![0];
    expect([a.date, a.startTime, a.endTime, a.guess]).toEqual([DAY, at(14), at(14, 20), 'cardio']);
    expect(await buildDailyOverviewAsync(toAsync(reader), DAY, TZ)).toEqual(today);

    const trends = buildTrends(reader, 7, DAY, undefined, TZ);
    expect(await buildTrendsAsync(toAsync(reader), 7, DAY, undefined, TZ)).toEqual(trends);
    expect(trends.detectedActivities).toEqual(today.detectedActivities);
    const point = trends.points[trends.points.length - 1];
    expect(point.stressAvg).toBe(today.stress.avg);
    expect(point.highStressMin).toBe(today.stress.highStressMin);
  });

  it('applies stored choices on both screens', () => {
    const retyped = makeReader([
      { startTime: at(14), endTime: at(14, 20), date: DAY, kind: 'cycling', dismissed: false },
    ]);
    const t1 = buildDailyOverview(retyped, DAY, TZ).detectedActivities![0];
    expect([t1.kind, t1.confirmed]).toEqual(['cycling', true]);
    expect(buildTrends(retyped, 7, DAY, undefined, TZ).detectedActivities![0].kind).toBe('cycling');

    const dismissed = makeReader([
      { startTime: at(14), endTime: at(14, 20), date: DAY, kind: null, dismissed: true },
    ]);
    expect(buildDailyOverview(dismissed, DAY, TZ).detectedActivities).toEqual([]);
    expect(buildTrends(dismissed, 7, DAY, undefined, TZ).detectedActivities).toEqual([]);
  });

  it('stress skips the activity and the 45 minutes after it, like a logged workout', () => {
    const today = buildDailyOverview(makeReader([]), DAY, TZ);
    expect(today.stressSeries.length).toBeGreaterThan(0);
    const inside = today.stressSeries.filter((p) => p.ts >= at(13, 58) && p.ts < at(15, 5));
    expect(inside).toEqual([]);
    // Without the detector, the stress model's own check only skips 15 minutes after a hard effort,
    // so the 14:45–15:00 bin would be scored.
    const raw = deriveAutonomicStressSamples({
      hrSamples: dayHr,
      baselineRhrBpm: 55,
      age: 34,
      hourlySteps,
    }).samples;
    expect(raw.some((s) => s.timestamp >= at(14, 45) && s.timestamp < at(15))).toBe(true);
  });
});
