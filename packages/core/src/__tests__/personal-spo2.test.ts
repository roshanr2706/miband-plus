import { describe, expect, it } from 'vitest';
import { planDailyQueryWindow, planTrendsQueryWindow } from '../analytics/queryPlanner.js';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  calculateHealthMonitor,
  calculateRecovery,
  DEFAULT_USER_PROFILE,
  type HealthMonitorInput,
  type HealthMonitorResult,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
  usualOvernightSpo2,
} from '../index.js';

// Synthetic values only.
const rhr = [55, 56, 54, 55, 57, 55, 56, 54, 55, 56, 55, 54, 56, 55];
const nights = (value: number, n = 20) => Array.from({ length: n }, () => value);

function penalty(tonight: number, usual: number[]) {
  return calculateRecovery({
    hrvMs: null,
    restingHrBpm: 55,
    sleepScore: 80,
    spo2Avg: tonight,
    baselineHrvValues: [],
    baselineRhrValues: rhr,
    baselineSpo2Values: usual,
  }).spo2Penalty;
}

const monitorInput = (
  tonight: number,
  usual: number[],
  previousNight: HealthMonitorResult | null = null,
): HealthMonitorInput => ({
  hrvMs: null,
  restingHrBpm: 55,
  overnightSpo2Median: tonight,
  baselineHrvValues: [],
  baselineRhrValues: rhr,
  baselineSpo2Values: usual,
  previousNight,
});

function monitor(tonight: number, usual: number[]) {
  const r = calculateHealthMonitor(monitorInput(tonight, usual));
  return { ...r, signal: r.signals.find((s) => s.key === 'spo2')! };
}

describe('usual overnight SpO2', () => {
  it('is the median of at least 14 earlier nights', () => {
    expect(usualOvernightSpo2(nights(96, 13))).toBeNull();
    expect(usualOvernightSpo2([...nights(96, 13), 80])).toBe(96);
    expect(usualOvernightSpo2([...nights(96, 13), Number.NaN])).toBeNull();
  });
});

describe('a new steady SpO2 level', () => {
  const moved = (n: number, level = 91, before = 53) => [...nights(96, before), ...nights(level, n)];

  it('becomes the usual once 6 of the last 7 nights are on it, and not before', () => {
    expect(usualOvernightSpo2(moved(5))).toBe(96);
    expect(usualOvernightSpo2(moved(6))).toBe(91);
    // With as few as 7 nights before the last 7, and with the old level nearly gone.
    expect(usualOvernightSpo2(moved(7, 91, 7))).toBe(91);
    for (let n = 6; n <= 60; n++) expect(usualOvernightSpo2(moved(n, 91, 60 - n))).toBe(91);
  });

  it('is not flipped back by one odd night, whenever it comes', () => {
    for (let odd = 0; odd < 20; odd++) {
      const settled = nights(91, 20);
      settled[odd] = 96;
      for (let n = Math.max(7, odd + 1); n <= 20; n++) {
        expect(usualOvernightSpo2([...nights(96, 40), ...settled.slice(0, n)]), `${odd} of ${n}`).toBe(91);
      }
    }
    // Two odd nights in the week are no longer a steady level.
    expect(usualOvernightSpo2([...nights(96, 40), 91, 96, 91, 91, 96, 91, 91])).toBe(96);
  });

  it('needs 6 nights more than 2 points under the old usual', () => {
    expect(usualOvernightSpo2(moved(12, 94))).toBe(96);
    expect(usualOvernightSpo2([...moved(5), 94, 94])).toBe(96);
    expect(usualOvernightSpo2([...nights(96, 53), 91, 92, 93, 91, 90, 91, 92])).toBe(91);
  });

  it('never takes a level under 90 as usual early', () => {
    expect(usualOvernightSpo2(moved(12, 89))).toBe(96);
    expect(usualOvernightSpo2(moved(12, 90))).toBe(90);
  });

  it('goes back up two nights after coming home', () => {
    expect(usualOvernightSpo2([...moved(10, 91, 49), 96])).toBe(91);
    expect(usualOvernightSpo2([...moved(10, 91, 49), 96, 96])).toBe(96);
    // Nothing is taken off meanwhile: a night above the usual is no drop.
    expect(penalty(96, [...moved(10, 91, 49), 96])).toBe(0);
  });

  it('stops taking points off and advising rest, but still sees a further drop', () => {
    expect(penalty(91, moved(5))).toBe(15);
    expect(penalty(91, moved(7))).toBe(0);
    expect(penalty(88, moved(7))).toBe(5);
    const night6 = monitor(91, moved(5));
    expect(calculateHealthMonitor(monitorInput(91, moved(5), night6)).recommendRest).toBe(true);
    expect(calculateHealthMonitor(monitorInput(91, moved(6), night6))).toMatchObject({
      status: 'normal',
      recommendRest: false,
    });
    expect(monitor(88, moved(7)).signal.severity).toBe('alert');
  });
});

describe('SpO2 in recovery', () => {
  it('leaves a steady 92 % alone and still sees a drop from it', () => {
    expect(penalty(92, nights(92))).toBe(0);
    expect(penalty(93.2, nights(93.2))).toBe(0);
    expect(penalty(89, nights(92))).toBe(5);
    expect(penalty(80, nights(92))).toBe(15);
  });

  it('keeps the size of a real drop for someone who usually sits at 96', () => {
    expect(penalty(93, nights(96))).toBe(5);
    expect(penalty(94, nights(98))).toBe(0);
  });

  it('only counts readings under 90 until 14 nights are known', () => {
    expect(penalty(92, [])).toBe(0);
    expect(penalty(92, nights(96, 13))).toBe(0);
    expect(penalty(88, [])).toBe(10);
  });
});

describe('SpO2 in the health monitor', () => {
  it('says nothing about a steady 93.2 or 92 night after night', () => {
    for (const usual of [93.2, 92]) {
      const r = monitor(usual, nights(usual));
      expect(r.status).toBe('normal');
      expect(r.recommendRest).toBe(false);
      expect(r.signal.severity).toBe('normal');
      expect(r.signal.baselineMean).toBe(usual);
    }
  });

  it('grades a drop against the person', () => {
    expect(monitor(93.4, nights(96)).signal.severity).toBe('alert');
    expect(monitor(94, nights(96)).signal.severity).toBe('elevated');
    expect(monitor(94.5, nights(96)).signal.severity).toBe('normal');
    expect(monitor(95, nights(98)).signal.severity).toBe('normal');
  });

  it('does not judge 92 before the usual is known', () => {
    expect(monitor(92, nights(96, 13)).signal.severity).toBe('no_data');
    expect(monitor(92, []).status).toBe('normal');
  });

  it('never calls a median under 90 normal, but does not advise rest for it every day', () => {
    for (const usual of [nights(87), []]) {
      const r = monitor(87, usual);
      expect(r.signal.severity).toBe('elevated');
      expect(r.status).toBe('watch');
      expect(r.reasonCodes).toEqual(['spo2_under_90']);
      expect(r.recommendRest).toBe(false);
    }
  });

  it('does not let a steady level under 90 count as the second sign beside resting HR', () => {
    const r = calculateHealthMonitor({
      hrvMs: null,
      restingHrBpm: 64,
      overnightSpo2Median: 88,
      baselineHrvValues: [],
      baselineRhrValues: rhr,
      baselineSpo2Values: nights(88),
    });
    expect(r.status).toBe('watch');
    expect(r.reasonCodes).toEqual(['rhr_spike', 'spo2_under_90']);
  });
});

describe('usual SpO2 on Today and in Trends', () => {
  const TZ = 'Asia/Taipei';
  const end = '2026-12-12';
  const at = (date: string, h: number) => Date.parse(`${date}T00:00:00+08:00`) / 1000 + h * 3600;

  /** Nights at `usual` % for `days` days up to `end`, with some nights changed. */
  function reader(usual: number, days: number, changed: Record<string, number>, batched: boolean) {
    const dates = Array.from({ length: days }, (_, i) => shiftIsoDate(end, i - days + 1));
    const samples = dates.flatMap((d) =>
      [1, 2, 3, 4].map((h) => ({ date: d, timestamp: at(d, h), value: changed[d] ?? usual })),
    );
    // Daytime readings run higher and must not feed the overnight level.
    const daytime = dates.flatMap((d) =>
      [10, 12, 14, 16, 18, 20].map((h) => ({ date: d, timestamp: at(d, h), value: 99 })),
    );
    const all = [...samples, ...daytime].sort((a, b) => a.timestamp - b.timestamp);
    const rows: StoredSleepRow[] = dates.map((d) => ({
      date: d,
      startTime: at(d, -1),
      endTime: at(d, 7),
      durationMin: 460,
      deepMin: 90,
      lightMin: 270,
      remMin: 100,
      awakeMin: 20,
      efficiency: 95,
      stages: [],
      avgHrvMs: null,
      minHrvMs: null,
      maxHrvMs: null,
      hrvAnalysisTimeSec: null,
      avgHr: 58,
      tzOffsetMin: 480,
    }));
    const db: PulseDataReader = {
      getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
      getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
      getRestingHrRange: () => new Map(),
      getHeartRateByDateRange: () => new Map(),
      getSpO2ByDateRange: (s, e) => {
        const m = new Map<string, number[]>();
        for (const x of all) {
          if (x.date >= s && x.date <= e) m.set(x.date, [...(m.get(x.date) ?? []), x.value]);
        }
        return m;
      },
      getSpO2SamplesByTimestampRange: (s, e) =>
        all.filter((x) => x.timestamp >= s && x.timestamp <= e).map((x) => x.value),
      getStepsByDateRange: () => new Map(),
      getCaloriesByDateRange: () => new Map(),
      getWorkoutsByDateRange: () => [],
    };
    if (batched) {
      db.getSpO2SamplesWithTimestampsByDateRange = (s, e) =>
        all.filter((x) => x.date >= s && x.date <= e);
    }
    return db;
  }

  it.each([true, false])('gives the same penalty on both (batched reader: %s)', (batched) => {
    const early = shiftIsoDate(end, -30);
    const db = reader(95, 100, { [end]: 91, [early]: 90 }, batched);
    const trends = buildTrends(db, 60, end, undefined, TZ);
    for (const [date, points] of [
      [end, 10],
      [shiftIsoDate(end, -1), 0],
      [early, 15],
      [shiftIsoDate(end, -31), 0],
    ] as const) {
      const today = buildDailyOverview(db, date, TZ);
      expect(today.recovery.spo2Penalty).toBe(points);
      expect(trends.points.find((p) => p.date === date)!.recoveryScore).toBe(today.recovery.score);
    }
  });

  it.each([true, false])('is the same through the async builders (batched reader: %s)', async (batched) => {
    const db = reader(95, 100, { [end]: 91 }, batched);
    const asyncDb = Object.fromEntries(
      Object.entries(db).map(([k, fn]) => [k, async (...args: never[]) => (fn as (...a: never[]) => unknown)(...args)]),
    ) as unknown as AsyncPulseDataReader;
    expect(await buildDailyOverviewAsync(asyncDb, end, TZ)).toEqual(buildDailyOverview(db, end, TZ));
    expect(await buildTrendsAsync(asyncDb, 14, end, undefined, TZ)).toEqual(
      buildTrends(db, 14, end, undefined, TZ),
    );
  });

  it('does not let daytime readings set the usual level', () => {
    const day = buildDailyOverview(reader(92, 100, {}, false), end, TZ);
    expect(day.healthMonitor.signals.find((s) => s.key === 'spo2')!.baselineMean).toBe(92);
    expect(day.healthMonitor.status).toBe('normal');
  });

  it('loads the 60 nights before the oldest night a recovery can be carried from', () => {
    const daily = planDailyQueryWindow(end, TZ);
    expect(daily.spo2Dates[0]).toBe(shiftIsoDate(end, -63));
    expect(daily.spo2Dates[daily.spo2Dates.length - 1]).toBe(shiftIsoDate(end, -1));
    const trends = planTrendsQueryWindow(30, end, TZ);
    expect(trends.spo2Dates[0]).toBe(shiftIsoDate(trends.evalDates[0], -63));
  });
});
