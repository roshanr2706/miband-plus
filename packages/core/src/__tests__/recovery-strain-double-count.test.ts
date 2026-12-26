import { describe, expect, it } from 'vitest';
import {
  buildDailyOverview,
  buildTrends,
  calculateRecoverySleepScore,
  calculateSleepAnalysis,
  DEFAULT_USER_PROFILE,
  type HeartRateSample,
  type PulseDataReader,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.

function shiftIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function sleepRow(date: string, durationMin: number): StoredSleepRow {
  const end = Math.floor(Date.parse(`${date}T07:00:00Z`) / 1000);
  const start = end - durationMin * 60;
  return {
    date,
    startTime: start,
    endTime: end,
    durationMin,
    deepMin: Math.round(durationMin * 0.2),
    lightMin: Math.round(durationMin * 0.57),
    remMin: Math.round(durationMin * 0.23),
    awakeMin: 8,
    efficiency: 94,
    stages: [],
    avgHrvMs: 58,
    minHrvMs: 48,
    maxHrvMs: 70,
    hrvAnalysisTimeSec: start + 3600,
    avgHr: 55,
    inBedStartTs: start - 600,
    inBedEndTs: end + 300,
    breathRate: 14.5,
    breathQuality: 90,
    tzOffsetMin: 0,
  };
}

/** A day of daytime HR at 70 bpm, plus `hardMin` minutes at `hardBpm` in the evening. */
function dayHr(date: string, hardMin: number, hardBpm: number): HeartRateSample[] {
  const wake = Math.floor(Date.parse(`${date}T07:00:00Z`) / 1000);
  const out: HeartRateSample[] = [];
  for (let t = wake + 300; t < wake + 15 * 3600; t += 300) out.push({ timestamp: t, bpm: 70 });
  const start = wake + 9 * 3600 + 30;
  for (let m = 0; m < hardMin; m++) out.push({ timestamp: start + m * 60, bpm: hardBpm });
  return out.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * 30 days of steady history ending on `target`. The night before `target` (the sleep row dated
 * `target`) is a solid 7 h 20 min, close to the 7.5 h base need. Only yesterday's daytime HR
 * differs between scenarios.
 */
function reader(target: string, yesterdayMin: number, yesterdayBpm: number): PulseDataReader {
  const sleepRows: StoredSleepRow[] = [];
  const rhr = new Map<string, number>();
  const hr = new Map<string, HeartRateSample[]>();
  for (let off = -30; off <= 0; off++) {
    const d = shiftIso(target, off);
    sleepRows.push(sleepRow(d, off === 0 ? 440 : 455));
    rhr.set(d, 55);
    hr.set(d, off === -1 ? dayHr(d, yesterdayMin, yesterdayBpm) : dayHr(d, 0, 0));
  }
  const pick = <T>(m: Map<string, T>, s: string, e: string) =>
    new Map([...m].filter(([k]) => k >= s && k <= e));
  return {
    getHeartRateByDateRange: (s, e) => pick(hr, s, e),
    getRestingHrRange: (s, e) => pick(rhr, s, e),
    getSleepSessionsByDateRange: (s, e) => sleepRows.filter((r) => r.date >= s && r.date <= e),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
    getUserProfile: () => DEFAULT_USER_PROFILE,
  };
}

describe('calculateRecoverySleepScore', () => {
  const night = [sleepRow('2026-06-15', 450)];

  it('reuses the displayed score when yesterday strain added no sleep need', () => {
    const displayed = calculateSleepAnalysis(night, 450, 30, 0);
    expect(calculateRecoverySleepScore(night, 450, 30, displayed)).toBe(displayed.score);
  });

  it('scores the night without the strain bonus but keeps sleep debt', () => {
    const displayed = calculateSleepAnalysis(night, 450, 60, 95);
    const expected = calculateSleepAnalysis(night, 450, 60, 0);
    expect(displayed.sleepNeedMin).toBeGreaterThan(expected.sleepNeedMin);
    expect(calculateRecoverySleepScore(night, 450, 60, displayed)).toBe(expected.score);
    // Debt still counts: the score is not the debt-free score when the night falls short.
    const noDebt = calculateSleepAnalysis(night, 450, 0, 0);
    expect(expected.sleepNeedMin).toBeGreaterThan(noDebt.sleepNeedMin);
  });

  it('keeps the consistency part after a hard day', () => {
    // An irregular sleeper must not get a better sleep input because they trained hard.
    const afterEasy = calculateSleepAnalysis(night, 450, 0, 30, 25);
    const afterHard = calculateSleepAnalysis(night, 450, 0, 70, 25);
    expect(afterHard.sleepNeedMin).toBeGreaterThan(afterEasy.sleepNeedMin);
    expect(calculateRecoverySleepScore(night, 450, 0, afterHard, 25)).toBe(afterEasy.score);
  });

  it('returns null when there is no sleep to score', () => {
    const displayed = calculateSleepAnalysis([], 450, 0, 90);
    expect(calculateRecoverySleepScore([], 450, 0, displayed)).toBeNull();
  });
});

describe('Recovery uses the consistency part for an irregular sleeper', () => {
  const target = '2026-06-15';
  /** The steady history with every other night two hours later. */
  const irregular = (min: number, bpm: number): PulseDataReader => {
    const r = reader(target, min, bpm);
    return {
      ...r,
      getSleepSessionsByDateRange: (s, e) =>
        r.getSleepSessionsByDateRange(s, e).map((row) => {
          const late = Number(row.date.slice(-2)) % 2 === 0 ? 7200 : 0;
          return { ...row, startTime: row.startTime + late, endTime: row.endTime + late };
        }),
    };
  };

  it('gives the same sleep component after a hard and an easy day', () => {
    const hard = buildDailyOverview(irregular(150, 178), target, 'UTC');
    const easy = buildDailyOverview(irregular(20, 112), target, 'UTC');
    expect(hard.sleep.sleepNeedMin).toBeGreaterThan(easy.sleep.sleepNeedMin);
    expect(easy.recovery.sleepComponent).toBe(easy.sleep.score);
    expect(hard.recovery.sleepComponent).toBe(easy.recovery.sleepComponent);
    const trend = buildTrends(irregular(150, 178), 7, target, 'default', 'UTC').points.at(-1)!;
    expect(trend.recoveryScore).toBe(hard.recovery.score);
  });
});

describe('Recovery does not count yesterday strain twice', () => {
  const target = '2026-06-15';
  const tz = 'UTC';
  const yesterday = shiftIso(target, -1);

  it('gives the same recovery after a 90% and a 10% strain day, with different sleep need', () => {
    const hardReader = reader(target, 150, 178);
    const easyReader = reader(target, 20, 104);
    const hardYesterday = buildDailyOverview(hardReader, yesterday, tz).strain.strainPct;
    const easyYesterday = buildDailyOverview(easyReader, yesterday, tz).strain.strainPct;
    expect(hardYesterday).toBeGreaterThanOrEqual(85);
    expect(easyYesterday).toBeLessThanOrEqual(15);

    const afterHard = buildDailyOverview(hardReader, target, tz);
    const afterEasy = buildDailyOverview(easyReader, target, tz);

    // The Sleep card still asks for more sleep after the hard day...
    expect(afterHard.sleep.sleepNeedMin).toBeGreaterThan(afterEasy.sleep.sleepNeedMin);
    // ...but the same full night gives the same Recovery.
    expect(afterHard.recovery.score).not.toBeNull();
    expect(afterHard.recovery.score).toBe(afterEasy.recovery.score);
    expect(afterHard.recovery.sleepComponent).toBe(afterEasy.recovery.sleepComponent);
  });

  it('keeps Trends recovery identical to Today for each date', () => {
    const r = reader(target, 150, 178);
    const trends = buildTrends(r, 7, target, 'default', tz);
    for (const p of trends.points) {
      const today = buildDailyOverview(r, p.date, tz);
      expect({ date: p.date, recovery: p.recoveryScore, sleep: p.sleepScore }).toEqual({
        date: p.date,
        recovery: today.recovery.score,
        sleep: today.sleep.score,
      });
    }
  });
});
