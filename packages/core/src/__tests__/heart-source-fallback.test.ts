import { describe, expect, it } from 'vitest';
import {
  buildDailyOverview,
  buildTrends,
  calculateRecovery,
  DEFAULT_USER_PROFILE,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const end = '2026-12-12';
const at = (date: string, h: number) => Date.parse(`${date}T00:00:00+08:00`) / 1000 + h * 3600;

/** One night: the band's own resting HR, the lowest steady HR, the average asleep, HRV, breathing. */
interface Night {
  band?: number;
  steady?: number;
  avg?: number;
  hrv?: number;
  breath?: number;
}

function reader(night: (daysAgo: number) => Night, days = 100): PulseDataReader {
  const nights = Array.from({ length: days }, (_, i) => [shiftIsoDate(end, -i), night(i)] as const);
  const rows = nights.map(
    ([d, n]): StoredSleepRow => ({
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
      breathRate: n.breath ?? null,
      tzOffsetMin: 480,
    }),
  );
  const inRange = (d: string, s: string, e: string) => d >= s && d <= e;
  return {
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => inRange(r.date, s, e)),
    getRestingHrRange: (s, e) =>
      new Map(
        nights.flatMap(([d, n]) => (n.band != null && inRange(d, s, e) ? [[d, n.band] as const] : [])),
      ),
    getHeartRateByDateRange: () => new Map(),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
  };
}

const wobble = (i: number) => (i % 3) - 1;
const usual = (i: number): Night => ({
  band: 54 + wobble(i),
  steady: 58 + wobble(i),
  avg: 63 + wobble(i),
  hrv: 50 + 2 * wobble(i),
  breath: 15 + 0.2 * wobble(i),
});
/** A band without HRV or a resting HR of its own. */
const plain = (i: number, avg = 63): Night => ({
  steady: 58 + wobble(i),
  avg: avg + wobble(i),
  breath: 15 + 0.2 * wobble(i),
});
const today = (night: (daysAgo: number) => Night, date = end) => buildDailyOverview(reader(night), date, TZ);
const rhrSignal = (o: ReturnType<typeof today>) => o.healthMonitor.signals.find((s) => s.key === 'rhr')!;

describe('a night whose resting HR has no nights of its own kind to compare with', () => {
  it('compares average sleeping HR with average, so a feverish night is not green', () => {
    for (const steady of [undefined, 72]) {
      const o = today((i) => (i === 0 ? { steady, avg: 80, breath: 18 } : usual(i)));
      expect(o.recovery.rhrDeltaBpm).toBeCloseTo(17, 0);
      expect(o.recovery.rhrBpm).toBe(80);
      expect(o.recovery.zone).not.toBe('green');
      expect(o.recovery.score!).toBeLessThan(50);
      expect(rhrSignal(o).severity).toBe('alert');
      expect(o.healthMonitor.status).toBe('alert');
      expect(o.targetStrain.maxPct).toBeLessThanOrEqual(25);
      // The day still shows the night's own resting HR.
      expect(o.restingHrBpm).toBe(steady ?? 80);
    }
  });

  it('leaves an ordinary night like that ordinary', () => {
    const o = today((i) => (i === 0 ? { avg: 64 } : usual(i)));
    expect(o.recovery.score!).toBeGreaterThan(65);
    expect(o.recovery.score!).toBeLessThan(90);
    expect(o.recovery.calibrating).toBe(false);
    expect(o.healthMonitor.status).toBe('normal');
  });

  it('keeps watching through the first week with a band that has no HRV', () => {
    for (let n = 1; n <= 9; n++) {
      const calm = today((i) => (i < n ? plain(i) : usual(i)));
      expect(calm.recovery.rhrComponent).not.toBeNull();
      expect(calm.healthMonitor.status).toBe('normal');
      const sick = today((i) =>
        i === 0 ? { steady: 68, avg: 73, breath: 18 } : i < n ? plain(i) : usual(i),
      );
      expect(sick.recovery.zone).not.toBe('green');
      expect(sick.recovery.score!).toBeLessThan(calm.recovery.score! - 25);
      expect(rhrSignal(sick).severity).toBe('alert');
      expect(sick.healthMonitor.status).toBe('alert');
    }
  });

  it('does the same for someone who never had HRV', () => {
    const noHrv = (i: number): Night => ({ ...usual(i), hrv: undefined, band: undefined });
    const o = today((i) => (i === 0 ? { avg: 78, breath: 15 } : noHrv(i)));
    expect(o.recovery.mode).toBe('no_hrv');
    expect(rhrSignal(o).severity).toBe('alert');
    expect(o.healthMonitor.status).toBe('watch');
    expect(o.recovery.zone).not.toBe('green');
  });

  it('gives no score when the heart reading cannot be compared with anything', () => {
    const noAverage = (i: number): Night => ({ band: 54 + wobble(i), hrv: 50 + wobble(i) });
    const o = today((i) => (i === 0 ? { steady: 72 } : noAverage(i)));
    expect([o.recovery.score, o.recovery.zone, o.recovery.calibrating]).toEqual([null, 'calibrating', true]);
    // From the 8th night with the new band there is something to compare with.
    const later = today((i) => (i < 8 ? { steady: 58 + wobble(i) } : noAverage(i)));
    expect(later.recovery.score).not.toBeNull();
  });

  it('is the same in Trends', () => {
    const db = reader((i) =>
      i === 3 ? { steady: 72, avg: 80, breath: 18 } : i < 12 ? plain(i) : i % 11 === 0 ? { avg: 64 } : usual(i),
    );
    const trends = buildTrends(db, 60, end, undefined, TZ);
    for (let i = 0; i < 40; i++) {
      const date = shiftIsoDate(end, -i);
      const day = buildDailyOverview(db, date, TZ);
      expect(trends.points.find((p) => p.date === date)!.recoveryScore).toBe(day.recovery.score);
    }
  });
});

describe('calculateRecovery with a heart reading it cannot judge', () => {
  const night = { hrvMs: null, restingHrBpm: 70, sleepScore: 95, baselineRhrValues: [58, 58] };
  const hrvNights = Array.from({ length: 30 }, (_, i) => 50 + wobble(i));

  it('does not let the sleep score stand in for it', () => {
    const r = calculateRecovery({ ...night, baselineHrvValues: hrvNights });
    expect([r.score, r.zone, r.calibrating, r.rhrBpm]).toEqual([null, 'calibrating', true, null]);
    expect(calculateRecovery({ ...night, restingHrBpm: null, baselineHrvValues: hrvNights }).score).toBe(95);
  });
});
