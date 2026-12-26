import { describe, expect, it } from 'vitest';
import { buildDailyOverview, buildDailySummary, DEFAULT_USER_PROFILE, type PulseDataReader } from '../index.js';

// Synthetic inputs with only the fields the rules read.
function input(over: {
  recovery?: Record<string, unknown>;
  sleep?: Record<string, unknown>;
  targetStrain?: Record<string, unknown>;
  healthMonitor?: Record<string, unknown>;
} = {}) {
  return {
    recovery: { score: 78, zone: 'green', calibrating: false, hrvDeltaPct: 2, rhrDeltaBpm: 0, ...over.recovery },
    sleep: { hasOvernight: true, score: 80, debtMin: 20, ...over.sleep },
    targetStrain: { minPct: 45, maxPct: 65, currentPct: 10, progressStatus: 'below', ...over.targetStrain },
    healthMonitor: { recommendRest: false, ...over.healthMonitor },
  } as unknown as Parameters<typeof buildDailySummary>[0];
}

describe('buildDailySummary', () => {
  it('headlines recovery and advises the strain target', () => {
    expect(buildDailySummary(input())).toEqual({
      headline: { code: 'recovery_green', values: { score: 78 } },
      reasons: [],
      advice: { code: 'advice_train', values: { min: 45, max: 65 } },
    });
  });

  it('gives at most two reasons, strongest first', () => {
    const s = buildDailySummary(
      input({
        recovery: { score: 31, zone: 'red', hrvDeltaPct: -24, hrvZScore: -1.7, rhrDeltaBpm: 4.6, rhrZScore: 1.5 },
        sleep: { debtMin: 95 },
      }),
    );
    expect(s.headline?.code).toBe('recovery_red');
    // weights: HRV 1.7, sleep 1.58, RHR 1.5
    expect(s.reasons).toEqual([
      { code: 'hrv_low', values: { pct: 24 } },
      { code: 'sleep_short', values: { debtMin: 95 } },
    ]);
    expect(s.advice).toEqual({ code: 'advice_easy', values: { max: 65 } });
  });

  it('leads with the hours awake when recovery is carried through a night without sleep', () => {
    const awake = (awakeHours: number) =>
      buildDailySummary(
        input({
          recovery: { score: 45, zone: 'yellow', carried: { fromDate: '2026-06-14', awakeHours } },
          sleep: { hasOvernight: false, score: null },
        }),
      ).reasons;
    expect(awake(29.2)).toEqual([{ code: 'awake_long', values: { hours: 29 } }]);
    expect(awake(17.5)).toEqual([]);
  });

  it('ignores changes within the person’s normal range and mentions good sleep', () => {
    // Big numbers for a steady person, ordinary for this one.
    const s = buildDailySummary(
      input({
        recovery: { hrvDeltaPct: -22, hrvZScore: -0.9, rhrDeltaBpm: 4.5, rhrZScore: 0.95 },
        sleep: { score: 90, debtMin: 10 },
      }),
    );
    expect(s.reasons).toEqual([{ code: 'sleep_good', values: { score: 90 } }]);
    const up = buildDailySummary(input({ recovery: { hrvDeltaPct: 12, hrvZScore: 1.4, rhrDeltaBpm: -2.6, rhrZScore: -1.04 } }));
    expect(up.reasons).toEqual([
      { code: 'hrv_high', values: { pct: 12 } },
      { code: 'rhr_low', values: { bpm: 3 } },
    ]);
  });

  it('says rest when the health monitor recommends it, and done when the target is met', () => {
    expect(buildDailySummary(input({ healthMonitor: { recommendRest: true } })).advice?.code).toBe('advice_rest');
    expect(
      buildDailySummary(input({ targetStrain: { currentPct: 50, progressStatus: 'in_zone' } })).advice,
    ).toEqual({ code: 'advice_done', values: { strain: 50 } });
  });

  it('gives reasons and advice before Recovery is ready, without a headline, and flags calibration', () => {
    const early = buildDailySummary(
      input({ sleep: { hasOvernight: false }, recovery: { score: null, zone: 'pending', rhrDeltaBpm: 5, rhrZScore: 2 } }),
    );
    expect(early.headline).toBeNull();
    expect(early.reasons).toEqual([{ code: 'rhr_high', values: { bpm: 5 } }]);
    expect(early.advice).not.toBeNull();
    expect(buildDailySummary(input({ recovery: { calibrating: true, zone: 'calibrating' } })).headline?.code).toBe('calibrating');
  });

  it('says why there is no score while the usual levels are being learned', () => {
    const s = buildDailySummary(input({ recovery: { score: null, zone: 'calibrating', calibrating: true } }));
    expect(s.headline).toEqual({ code: 'learning', values: {} });
  });
});

describe('summary on Today', () => {
  it('is part of the daily overview', () => {
    const reader: PulseDataReader = {
      getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
      getSleepSessionsByDateRange: () => [],
      getRestingHrRange: () => new Map(),
      getHeartRateByDateRange: () => new Map(),
      getSpO2ByDateRange: () => new Map(),
      getSpO2SamplesByTimestampRange: () => [],
      getStepsByDateRange: () => new Map(),
      getCaloriesByDateRange: () => new Map(),
      getWorkoutsByDateRange: () => [],
    };
    const o = buildDailyOverview(reader, '2026-12-12', 'Asia/Taipei');
    expect(o.summary).toEqual(buildDailySummary(o));
    expect(o.summary?.headline).toBeNull();
  });
});
