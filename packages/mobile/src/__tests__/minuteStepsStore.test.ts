import type { ParsedSyncBatch } from '@miband-pulse/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const at = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

function batch(partial: Partial<ParsedSyncBatch>): ParsedSyncBatch {
  return {
    heartRate: [],
    restingHr: [],
    sleep: [],
    spo2: [],
    steps: [],
    calories: [],
    workouts: [],
    ...partial,
  };
}

describe('InMemoryHealthStore minute steps', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores, keeps non-zero minutes, prunes with the sample window and clears', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T12:00:00+08:00'));
    const store = new InMemoryHealthStore();

    await store.upsertBatch(
      batch({
        minuteSteps: [
          { timestamp: at('2026-06-01', 9, 5), steps: 30 }, // older than the sample window
          { timestamp: at('2026-12-12', 9, 2), steps: 100 },
          { timestamp: at('2026-12-12', 9, 1), steps: 50 },
        ],
      }),
      TZ,
    );
    // A later 0 for the same minute must not erase it.
    await store.upsertBatch(batch({ minuteSteps: [{ timestamp: at('2026-12-12', 9, 1), steps: 0 }] }), TZ);
    // Batches without minute steps still work.
    await store.upsertBatch(batch({}), TZ);

    const expected = new Map([
      [
        '2026-12-12',
        [
          { ts: at('2026-12-12', 9, 1), steps: 50 },
          { ts: at('2026-12-12', 9, 2), steps: 100 },
        ],
      ],
    ]);
    expect(await store.getMinuteStepsByDateRange('2026-12-12', '2026-12-12')).toEqual(expected);

    await store.pruneOldData(TZ);
    expect(await store.getMinuteStepsByDateRange('2026-01-01', '2026-12-31')).toEqual(expected);

    await store.clearHealthMetrics();
    expect((await store.getMinuteStepsByDateRange('2026-01-01', '2026-12-31')).size).toBe(0);
  });

  it('stores, counts, prunes and clears active minutes and stand hours', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T12:00:00+08:00'));
    const store = new InMemoryHealthStore();
    await store.upsertBatch(
      batch({
        activeMinutes: [
          { timestamp: at('2026-12-12', 9, 1) },
          { timestamp: at('2026-12-12', 9, 0) },
          { timestamp: at('2024-01-01', 9, 0) }, // beyond daily retention
        ],
        standHours: [
          { startTime: at('2026-12-12', 9), endTime: at('2026-12-12', 9, 10) },
          { startTime: at('2026-12-12', 10), endTime: at('2026-12-12', 10, 5) },
        ],
      }),
      TZ,
    );
    expect(await store.getActiveMinutesByDateRange('2026-12-12', '2026-12-12')).toEqual(
      new Map([['2026-12-12', [at('2026-12-12', 9, 0), at('2026-12-12', 9, 1)]]]),
    );
    expect(await store.getStandHoursByDateRange('2026-12-12', '2026-12-12')).toEqual(
      new Map([['2026-12-12', 2]]),
    );
    await store.pruneOldData(TZ);
    expect([...(await store.getActiveMinutesByDateRange('2020-01-01', '2026-12-31')).keys()]).toEqual([
      '2026-12-12',
    ]);
    await store.clearHealthMetrics();
    expect((await store.getStandHoursByDateRange('2020-01-01', '2026-12-31')).size).toBe(0);
  });
});
