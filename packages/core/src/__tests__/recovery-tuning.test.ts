import { describe, expect, it } from 'vitest';
import {
  calculateRecovery,
  fitTuning,
  learnTuning,
  shiftIsoDate,
  TUNING_LOSS_SCALE_MIN,
  TUNING_MAX_OFFSET,
  type TuningRecord,
  tuningFor,
  tuningStart,
} from '../index.js';

const day = (i: number) => shiftIsoDate('2026-01-01', i);
/** Answers that follow the score (45 bad, 65 OK, 80 good), read `off` points above it. */
const records = (n: number, off: number, over: Partial<TuningRecord> = {}): TuningRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    date: day(i),
    feeling: 2 + (i % 3),
    base: [45, 65, 80][i % 3] - off,
    lossPoints: 0,
    hrSteady: true,
    ...over,
  }));

describe('learning from how the user feels', () => {
  it('raises a score that is steadily too harsh and lowers one that is too kind', () => {
    const up = learnTuning(day(40), records(40, 10), null);
    expect(up.active).toBe(true);
    expect(up.offset).toBeGreaterThan(4);
    const down = learnTuning(day(40), records(40, -10), null);
    expect(down.active).toBe(true);
    expect(down.offset).toBeLessThan(-4);
  });

  it('never raises on feeling alone: heart rate has to agree', () => {
    expect(fitTuning(records(40, 10, { hrSteady: false })).offset).toBe(0);
    expect(fitTuning(records(40, -10, { hrSteady: false })).offset).toBeLessThan(-4);
  });

  it('stays off with too few answers, answers that already match, or the same answer every day', () => {
    expect(learnTuning(day(20), records(20, 10), null).active).toBe(false);
    expect(learnTuning(day(40), records(40, 0), null).active).toBe(false);
    const always = records(40, 0).map((r) => ({ ...r, feeling: 5 }));
    expect(learnTuning(day(40), always, null).active).toBe(false);
  });

  it('learns a softer response to lost sleep, within its limits', () => {
    const softer = records(60, 0).map((r, i) => (i % 2 ? { ...r, base: r.base - 20, lossPoints: 40 } : r));
    const fit = fitTuning(softer);
    expect(fit.lossScale).toBeLessThan(0.85);
    expect(fit.lossScale).toBeGreaterThanOrEqual(TUNING_LOSS_SCALE_MIN);
    expect(fitTuning(records(90, 60)).offset).toBeLessThanOrEqual(TUNING_MAX_OFFSET);
  });

  it('uses only answers from before the day', () => {
    const all = records(60, 10);
    expect(learnTuning(day(30), all, null)).toEqual(learnTuning(day(30), all.slice(0, 30), null));
  });

  it('starts over after a reset', () => {
    const rows = [
      { date: day(30), offset: 5, lossScale: 1, active: true, reset: false },
      { date: day(40), offset: 0, lossScale: 1, active: false, reset: true },
    ];
    expect(tuningFor(rows, day(35))?.offset).toBe(5);
    expect(tuningFor(rows, day(45))?.active).toBe(false);
    expect(tuningStart(rows, day(45))).toBe(day(41));
  });
});

describe('a learned change in the recovery score', () => {
  const base = {
    hrvMs: null,
    restingHrBpm: 55,
    sleepScore: 80,
    spo2Avg: 97,
    baselineHrvValues: [],
    baselineRhrValues: Array.from({ length: 30 }, (_, i) => 54 + (i % 3)),
  };
  const tuning = { offset: 6, lossScale: 0.8 };

  it('adds the offset on a normal day', () => {
    const plain = calculateRecovery(base);
    const tuned = calculateRecovery({ ...base, tuning });
    expect(tuned.score! - plain.score!).toBe(6);
    expect(tuned.baseScore).toBe(plain.score);
  });

  it('holds a bonus back on short sleep or a raised resting heart rate', () => {
    const short = calculateRecovery({ ...base, sleepLossPenalty: 20, tuning });
    expect(short.tuningAdjustment).toBe(4); // only the softer response to lost sleep
    // A small loss takes its points out of the bonus instead of dropping it.
    const slight = calculateRecovery({ ...base, sleepLossPenalty: 2, tuning: { offset: 6, lossScale: 1 } });
    expect(slight.tuningAdjustment).toBe(4);
    expect(calculateRecovery({ ...base, restingHrBpm: 66, tuning }).tuningAdjustment).toBe(0);
    expect(
      calculateRecovery({ ...base, restingHrBpm: 66, tuning: { offset: -6, lossScale: 1 } }).tuningAdjustment,
    ).toBe(-6);
  });

  it('holds a bonus back on a raised sleeping heart rate, for a band without HRV', () => {
    const noHrv = { ...base, hrvMs: null, baselineHrvValues: [], baselineSleepHrValues: Array(20).fill(60) };
    const calm = calculateRecovery({ ...noHrv, sleepHrBpm: 60, tuning });
    const raised = calculateRecovery({ ...noHrv, sleepHrBpm: 68, tuning });
    expect(calm.sleepHrComponent).not.toBeNull();
    expect(calm.tuningAdjustment).toBe(Math.round(tuning.offset));
    expect(raised.tuningAdjustment).toBe(0);
  });
});
