import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  calculateHealthMonitor,
  DEFAULT_USER_PROFILE,
  evaluateBreathStatus,
  type HealthMonitorInput,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
} from '../index.js';

// Synthetic fixtures only.
const around = (mid: number, n: number, step: number) =>
  Array.from({ length: n }, (_, i) => mid + ((i % 3) - 1) * step);

const usual: HealthMonitorInput = {
  hrvMs: 60,
  restingHrBpm: 52,
  baselineHrvValues: around(60, 30, 3),
  baselineRhrValues: around(52, 30, 1),
};
const breathSignal = (r: ReturnType<typeof calculateHealthMonitor>) =>
  r.signals.find((s) => s.key === 'breath_rate')!;

describe('breathing rate against the person’s own usual', () => {
  const night = (breathRate: number, base: number[]) =>
    breathSignal(
      calculateHealthMonitor({ ...usual, breathRate, baselineBreathRateValues: base }),
    ).severity;

  it('leaves someone who always breathes at 21 alone, and still sees a rise', () => {
    const fast = around(21.1, 20, 0.3);
    expect(night(21.2, fast)).toBe('normal');
    expect(night(22.7, fast)).toBe('elevated');
    expect(night(23.4, fast)).toBe('alert');
    expect(evaluateBreathStatus(21.2, null, fast).breathStatus).toBe('normal');
    expect(evaluateBreathStatus(22.7, null, fast).breathStatus).toBe('watch');
    expect(evaluateBreathStatus(23.4, null, fast).breathStatus).toBe('elevated');
  });

  it('uses the general limits only until there are 7 nights', () => {
    for (const base of [[], around(21, 6, 0.3)]) {
      expect([19.9, 20, 21].map((v) => night(v, base))).toEqual(['normal', 'elevated', 'alert']);
      expect(evaluateBreathStatus(21, null, base)).toEqual({
        breathRateBaseline: null,
        breathStatus: 'elevated',
      });
      expect(evaluateBreathStatus(9.5, null, base).breathStatus).toBe('low');
    }
  });

  it('calls slow breathing low only when it is slower than usual', () => {
    expect(evaluateBreathStatus(9.6, null, around(9.7, 20, 0.2)).breathStatus).toBe('normal');
    expect(evaluateBreathStatus(9.6, null, around(14, 20, 0.2)).breathStatus).toBe('low');
  });
});

describe('a health alert needs two nights', () => {
  // Resting HR +5 and HRV down 24 %: both signals at alert, under the size that alerts at once.
  const off = { ...usual, restingHrBpm: 57, hrvMs: 45.6 };

  it('shows the first night as watch and the second as an alert', () => {
    const first = calculateHealthMonitor(off);
    expect(first.status).toBe('watch');
    expect(first.recommendRest).toBe(false);
    expect(first.reasonCodes).toContain('rhr_hrv_strain');

    const second = calculateHealthMonitor({ ...off, previousNight: first });
    expect(second.status).toBe('alert');
    expect(second.recommendRest).toBe(true);
    const calm = calculateHealthMonitor(usual);
    expect(calculateHealthMonitor({ ...off, previousNight: calm }).status).toBe('watch');
    expect(calculateHealthMonitor({ ...usual, previousNight: second }).status).toBe('normal');
  });

  it('alerts at once when resting HR is 7 bpm up and another signal is off', () => {
    expect(calculateHealthMonitor({ ...off, restingHrBpm: 59 }).status).toBe('alert');
    expect(calculateHealthMonitor({ ...usual, restingHrBpm: 62 }).status).toBe('watch');
  });

  it('does not count a steady night under 90 % SpO2 as the first of the two', () => {
    const low = { overnightSpo2Median: 88, baselineSpo2Values: Array(30).fill(88) };
    const steady = calculateHealthMonitor({ ...usual, ...low });
    expect(steady.reasonCodes).toEqual(['spo2_under_90']);
    expect(calculateHealthMonitor({ ...off, ...low, previousNight: steady }).status).toBe('watch');
  });
});

describe('the night before, on Today', () => {
  const TZ = 'Asia/Taipei';
  const end = '2026-12-12';
  const at = (date: string, h: number) => Date.parse(`${date}T00:00:00+08:00`) / 1000 + h * 3600;
  /** 70 nights of resting HR 52 and HRV 60; `off` lists how many days ago a night was off. */
  function reader(off: number[], missing: number[] = []): PulseDataReader {
    const rows: StoredSleepRow[] = [];
    const rhr = new Map<string, number>();
    for (let i = 0; i < 70; i++) {
      if (missing.includes(i)) continue;
      const date = shiftIsoDate(end, -i);
      const isOff = off.includes(i);
      rhr.set(date, isOff ? 58 : 51 + (i % 3));
      rows.push({
        date,
        startTime: at(date, -1),
        endTime: at(date, 7),
        durationMin: 460,
        deepMin: 95,
        lightMin: 260,
        remMin: 105,
        awakeMin: 20,
        efficiency: 95,
        stages: [],
        avgHrvMs: isOff ? 45 : 58 + (i % 3) * 2,
        minHrvMs: null,
        maxHrvMs: null,
        hrvAnalysisTimeSec: null,
        avgHr: 60,
        tzOffsetMin: 480,
      });
    }
    return {
      getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
      getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
      getRestingHrRange: (s, e) => new Map([...rhr].filter(([d]) => d >= s && d <= e)),
      getHeartRateByDateRange: () => new Map(),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map(),
      getCaloriesByDateRange: () => new Map(),
      getWorkoutsByDateRange: () => [],
    };
  }
  const status = (off: number[], missing?: number[]) =>
    buildDailyOverview(reader(off, missing), end, TZ).healthMonitor.status;

  it('looks back to the last recorded night, up to 3 days', async () => {
    expect(status([0])).toBe('watch');
    expect(status([0, 1])).toBe('alert');
    expect(status([0, 2])).toBe('watch');
    expect(status([0, 2], [1])).toBe('alert');
    expect(status([0, 4], [1, 2, 3])).toBe('watch');

    const db = reader([0, 1]);
    const asyncDb = new Proxy(db, {
      get: (t, k) => {
        const fn = t[k as keyof PulseDataReader] as ((...a: unknown[]) => unknown) | undefined;
        return typeof fn === 'function' ? async (...a: unknown[]) => fn(...a) : fn;
      },
    }) as unknown as AsyncPulseDataReader;
    expect(await buildDailyOverviewAsync(asyncDb, end, TZ)).toEqual(buildDailyOverview(db, end, TZ));
  });
});
