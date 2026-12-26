import { describe, expect, it } from 'vitest';
import {
  buildDateList,
  calculateShortBursts,
  calculateWalkingHrTrend,
  checkLongRun,
  shiftIsoDate,
} from '../index.js';

const T0 = 1_796_990_400;
const at = (m: number) => T0 + m * 60;

describe('short hard bursts', () => {
  const base = { maxHr: 190, restingHr: 60, exclude: [] };
  const steps = (ms: number[], n: number) => ms.map((m) => ({ ts: at(m), steps: n }));
  const hr = (ms: number[], bpm: number) => ms.map((m) => ({ timestamp: at(m), bpm }));

  it('counts vigorous minutes that follow movement', () => {
    const r = calculateShortBursts({ ...base, minuteSteps: steps([10, 11], 90), hrSamples: hr([11, 12], 145) });
    expect(r).toEqual({ count: 1, minutes: 2 });
  });

  it('ignores a high heart rate without steps', () => {
    const r = calculateShortBursts({ ...base, minuteSteps: steps([100], 90), hrSamples: hr([11, 12], 160) });
    expect(r).toEqual({ count: 0, minutes: 0 });
  });

  it('counts running steps even when heart rate has not caught up', () => {
    const r = calculateShortBursts({ ...base, minuteSteps: steps([5, 20], 160), hrSamples: [] });
    expect(r).toEqual({ count: 2, minutes: 2 });
  });

  it('leaves out exercise and efforts of ten minutes or more', () => {
    const long = Array.from({ length: 10 }, (_, i) => i);
    const input = { ...base, minuteSteps: steps(long, 160), hrSamples: [] };
    expect(calculateShortBursts(input)?.count).toBe(0);
    const short = { ...base, minuteSteps: steps([3, 4], 160), hrSamples: [] };
    const exclude = [{ startTime: at(0), endTime: at(10) }];
    expect(calculateShortBursts({ ...short, exclude })?.count).toBe(0);
  });

  it('is unknown without per-minute steps', () => {
    expect(calculateShortBursts({ ...base, minuteSteps: [], hrSamples: hr([1], 170) })).toBeNull();
    expect(calculateShortBursts({ ...base, minuteSteps: undefined, hrSamples: [] })).toBeNull();
  });
});

describe('walking heart rate', () => {
  const dates = buildDateList('2026-12-28', 35);
  const build = (bpmFor: (day: number, minute: number) => number, cadence = 110, length = 8) => {
    const hr = new Map(dates.map((d, i) => [d, Array.from({ length }, (_, m) => ({ timestamp: T0 + i * 86400 + m * 60, bpm: bpmFor(i, m) }))]));
    const st = new Map(dates.map((d, i) => [d, Array.from({ length }, (_, m) => ({ ts: T0 + i * 86400 + m * 60, steps: cadence }))]));
    return calculateWalkingHrTrend(dates, hr, st);
  };

  it('shows a falling heart rate week by week', () => {
    const r = build((day) => 110 - Math.floor(day / 7) * 2);
    expect(r?.weeks.map((w) => w.bpm)).toEqual([110, 108, 106, 104, 102]);
    expect(r?.weeks.at(-1)?.weekEnd).toBe('2026-12-28');
    expect(r).toMatchObject({ cadence: 110, changeBpm: -6 });
  });

  it('leaves out the first two minutes of each walk', () => {
    expect(build((_, m) => (m < 2 ? 70 : 105))?.weeks.every((w) => w.bpm === 105)).toBe(true);
  });

  it('ignores running, very short walks and missing data', () => {
    expect(build(() => 150, 165)).toBeNull();
    expect(build(() => 100, 110, 3)).toBeNull();
    expect(calculateWalkingHrTrend(dates, new Map(), undefined)).toBeNull();
  });
});

describe('long run check', () => {
  const run = (daysAgo: number, km: number | null, sportKey = 'outdoor_running') => ({
    date: shiftIsoDate('2026-12-28', -daysAgo),
    startTime: T0 - daysAgo * 86400,
    sportKey,
    category: '',
    distanceM: km == null ? null : km * 1000,
  });

  it('warns about a run more than 10 % beyond the longest of the 30 days before', () => {
    const r = checkLongRun([run(20, 8), run(9, 5), run(1, 10)], '2026-12-28');
    expect(r?.over).toEqual({ date: '2026-12-27', distanceM: 10000, percent: 25 });
    expect(r?.limitM).toBe(11000);
    expect(checkLongRun([run(20, 8), run(1, 8.8)], '2026-12-28')?.over).toBeNull();
  });

  it('forgets runs older than 30 days, and warnings after a week', () => {
    expect(checkLongRun([run(40, 20), run(10, 5), run(1, 5.2)], '2026-12-28')).toMatchObject({ longestM: 5200, over: null });
    expect(checkLongRun([run(20, 5), run(8, 10)], '2026-12-28')?.over).toBeNull();
    expect(checkLongRun([run(40, 20)], '2026-12-28')).toBeNull();
  });

  it('looks only at runs with a distance, up to the date', () => {
    expect(checkLongRun([run(3, 30, 'outdoor_cycling'), run(2, null)], '2026-12-28')).toBeNull();
    expect(checkLongRun([run(3, 5), run(-2, 50)], '2026-12-28')?.longestM).toBe(5000);
    expect(checkLongRun([run(1, 5)], '2026-12-28')?.over).toBeNull();
  });
});
