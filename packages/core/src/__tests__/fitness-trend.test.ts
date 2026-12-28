import { describe, expect, it } from 'vitest';
import {
  buildDailyOverview,
  buildFitnessTrend,
  buildTrends,
  type CardioFitnessResult,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  shiftIsoDate,
  type StoredWorkoutRow,
} from '../index.js';

const END = '2026-12-12';
const TZ = 'UTC';
const at = (date: string, h: number) => Date.parse(`${date}T00:00:00Z`) / 1000 + h * 3600;

/** 30 minutes over `distanceM` at `avgHr`, `ago` days before the end. */
const run = (ago: number, distanceM: number, avgHr = 150, category = 'running'): StoredWorkoutRow =>
  ({
    date: shiftIsoDate(END, -ago),
    startTime: at(shiftIsoDate(END, -ago), 8),
    endTime: at(shiftIsoDate(END, -ago), 8.5),
    sportKey: category === 'running' ? 'outdoor_running' : 'outdoor_walking',
    category,
    durationSec: 1800,
    distanceM,
    avgHr,
    maxHr: avgHr + 10,
    calories: 300,
    zonesSec: { warmup: 0, fatBurn: 0, aerobic: 1800, anaerobic: 0, extreme: 0 },
  }) as unknown as StoredWorkoutRow;

function reader(workouts: StoredWorkoutRow[], age = 35): PulseDataReader {
  const rhr = new Map(Array.from({ length: 200 }, (_, i) => [shiftIsoDate(END, -i), 52 + Math.floor(i / 10)] as const));
  return {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE, age, sex: 'male', heightCm: 175, weightKg: 70 }),
    getSleepSessionsByDateRange: () => [],
    getRestingHrRange: (s, e) => new Map([...rhr].filter(([d]) => d >= s && d <= e)),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: (s, e) => workouts.filter((w) => w.date >= s && w.date <= e),
  };
}
const trend = (workouts: StoredWorkoutRow[], days = 60, age?: number) => {
  const t = buildTrends(reader(workouts, age), days, END, 'default', TZ);
  return { trend: t.fitnessTrend, card: t.cardioFitness };
};

describe('fitness trend', () => {
  const improving = [50, 40, 30, 20, 10, 3].map((ago, i) => run(ago, 5000 + i * 200));

  it('shows on each day what the fitness card showed then, and ends on today’s number', () => {
    const { trend: t, card } = trend(improving);
    expect(t?.points.map((p) => p.date)).toEqual(improving.map((w) => w.date));
    expect(t?.points.at(-1)?.vo2Max).toBe(card.vo2Max);
    for (const p of t?.points.slice(0, -1) ?? []) {
      expect(p.vo2Max).toBe(buildDailyOverview(reader(improving), p.date, TZ).cardioFitness.vo2Max);
    }
    expect(t?.vo2Change).toBeGreaterThan(0);
  });

  it('counts heartbeats per km, falling as runs get faster at the same heart rate', () => {
    const { trend: t } = trend(improving);
    expect(t?.points[0].beatsPerKm).toBe(900); // 150 bpm × 30 min over 5 km
    expect(t?.beatsChange).toBeLessThan(0);
    expect(trend(improving.slice(1)).trend?.beatsChange).toBeNull();
  });

  it('adds up two runs on one day', () => {
    const twice = { ...run(3, 3000), startTime: at(shiftIsoDate(END, -3), 18), endTime: at(shiftIsoDate(END, -3), 18.5) };
    const { trend: t } = trend([run(20, 5000), run(3, 6000), twice]);
    expect(t?.points).toHaveLength(2);
    expect(t?.points[1].beatsPerKm).toBe(1000); // 9000 beats over 9 km
  });

  it('never mixes walks and runs, and has no efficiency for walks', () => {
    const walks = [40, 30, 20].map((ago) => run(ago, 2900, 115, 'walking'));
    expect(trend([...walks, run(10, 5000), run(5, 5000)]).trend?.points).toHaveLength(2);
    const { trend: t } = trend(walks);
    expect(t?.points).toHaveLength(3);
    expect(t?.points.every((p) => p.beatsPerKm === null)).toBe(true);
  });

  it('needs two days in the range and a fitness number that can be trusted', () => {
    expect(trend([run(3, 5000)]).trend).toBeNull();
    expect(trend(improving, 7).trend).toBeNull();
    expect(trend([]).trend).toBeNull();
    expect(trend([30, 20, 10].map((ago) => run(ago, 2900, 115, 'walking')), 60, 24).trend).toBeNull();
    expect(buildFitnessTrend([], { vo2Max: null } as CardioFitnessResult, () => ({}) as CardioFitnessResult)).toBeNull();
  });
});
