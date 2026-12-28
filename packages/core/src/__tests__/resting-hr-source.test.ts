import { describe, expect, it } from 'vitest';
import { resolveRestingHrReading } from '../analytics/dashboardHelpers.js';
import {
  buildDailyOverview,
  buildTrends,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const end = '2026-12-12';
const at = (date: string, h: number) => Date.parse(`${date}T00:00:00+08:00`) / 1000 + h * 3600;

interface Night {
  band?: number;
  steady?: number;
  avg?: number;
  hrv?: number;
}

function reader(nights: Record<string, Night>): PulseDataReader {
  const rows: StoredSleepRow[] = Object.entries(nights).map(([d, n]) => ({
    date: d,
    startTime: at(d, -1),
    endTime: at(d, 7),
    durationMin: 460,
    deepMin: 95,
    lightMin: 260,
    remMin: 105,
    awakeMin: 20,
    efficiency: 95,
    stages: [],
    avgHrvMs: n.hrv ?? null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: n.avg ?? null,
    restHr: n.steady ?? null,
    tzOffsetMin: 480,
  }));
  return {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getRestingHrRange: (s, e) =>
      new Map(
        Object.entries(nights)
          .filter(([d, n]) => n.band != null && d >= s && d <= e)
          .map(([d, n]) => [d, n.band!]),
      ),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  };
}

/** `days` nights up to `end`; `night(daysAgo)` gives each one. */
const history = (days: number, night: (daysAgo: number) => Night) =>
  Object.fromEntries(
    Array.from({ length: days }, (_, i) => [shiftIsoDate(end, -i), night(i)] as const),
  );

const wobble = (i: number) => (i % 3) - 1;
const bandNight = (i: number): Night => ({ band: 55 + wobble(i), avg: 64 + wobble(i) });

describe('resting HR is compared with nights from the same source', () => {
  it('names the source of each night', () => {
    const [row] = reader({ [end]: { steady: 55, avg: 64 } }).getSleepSessionsByDateRange(end, end);
    expect(resolveRestingHrReading(end, new Map([[end, 53]]), [row])).toEqual({
      bpm: 53,
      source: 'band',
    });
    expect(resolveRestingHrReading(end, new Map(), [row])).toEqual({ bpm: 55, source: 'steady' });
    expect(resolveRestingHrReading(end, new Map(), [{ ...row, restHr: 0 }])).toEqual({
      bpm: 64,
      source: 'average',
    });
    expect(resolveRestingHrReading(end, new Map(), [])).toBeNull();
  });

  it('does not read one night without the band value as a jump in resting HR', () => {
    for (const hrv of [undefined, 50]) {
      const with_ = (n: Night): Night => ({ ...n, hrv });
      const usual = buildDailyOverview(reader(history(70, (i) => with_(bandNight(i)))), end, TZ);
      const missing = buildDailyOverview(
        reader(history(70, (i) => with_(i === 0 ? { avg: 64 } : bandNight(i)))),
        end,
        TZ,
      );
      expect(missing.restingHrBpm).toBe(64);
      expect(['normal', 'calibrating']).toContain(missing.healthMonitor.status);
      expect(missing.healthMonitor.flaggedCount).toBe(0);
      // The average is compared with the other nights' averages.
      expect(Math.abs(missing.recovery.rhrDeltaBpm!)).toBeLessThanOrEqual(1);
      expect(Math.abs(missing.recovery.score! - usual.recovery.score!)).toBeLessThanOrEqual(4);
      expect(missing.recovery.zone).toBe(usual.recovery.zone);
      expect(missing.recovery.calibrating).toBe(false);
    }
  });

  it('starts a new baseline after a lasting change and uses it from 7 nights', () => {
    const changed = (nights: number, tonight: number) =>
      buildDailyOverview(
        reader(
          history(70, (i) =>
            i === 0 ? { steady: tonight } : i <= nights ? { steady: 58 + wobble(i) } : { band: 50 },
          ),
        ),
        end,
        TZ,
      );
    expect(changed(5, 58).healthMonitor.signals[0].severity).toBe('no_data');
    expect(changed(10, 58).recovery.rhrBaseline).toMatchObject({ count: 10, mean: 58 });
    expect(changed(10, 58).healthMonitor.signals[0].severity).toBe('normal');
    expect(changed(10, 66).healthMonitor.signals[0].severity).toBe('alert');
  });

  it('gives the same score and baseline on Today and in Trends', () => {
    const db = reader(
      history(100, (i) => (i % 9 === 0 ? { avg: 64 } : i > 40 ? { steady: 57, avg: 63 } : bandNight(i))),
    );
    const trends = buildTrends(db, 60, end, undefined, TZ);
    for (let i = 0; i < 60; i += 7) {
      const date = shiftIsoDate(end, -i);
      const today = buildDailyOverview(db, date, TZ);
      expect(trends.points.find((p) => p.date === date)!.recoveryScore).toBe(today.recovery.score);
    }
    const today = buildDailyOverview(db, end, TZ);
    // Recovery falls back to sleeping HR here; the chart shows resting HR, so its baseline does too.
    expect(today.recovery.rhrBaseline?.mean).toBe(63.8);
    expect(trends.rhrBaselineMean).toBe(64);
    expect(trends.cardioFitness.restingHrUsed).toBe(today.cardioFitness.restingHrUsed);
  });
});
