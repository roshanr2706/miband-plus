import type { HeartRateSample, ParsedSyncBatch, SleepSession } from '@miband-pulse/core';
import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fillSleepRestHrSqlite, InMemoryHealthStore } from '../native/sqliteStore.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const ts = (date: string, h: number, m = 0) =>
  Math.floor(Date.parse(`${date}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;
const WAKE_DATE = '2026-12-12';
const START = ts(WAKE_DATE, -1);
const END = ts(WAKE_DATE, 7);

function nightHr(): HeartRateSample[] {
  return Array.from({ length: 8 * 60 }, (_, i) => ({
    timestamp: START + i * 60,
    bpm: i >= 240 && i < 270 ? 51 + (i % 3) : 60 + (i % 7),
  }));
}

const night: SleepSession = {
  startTime: START,
  endTime: END,
  durationMin: 450,
  deepMin: 90,
  lightMin: 250,
  remMin: 90,
  awakeMin: 20,
  efficiency: 94,
  stages: [],
  avgHrvMs: null,
  minHrvMs: null,
  maxHrvMs: null,
  hrvAnalysisTimeSec: null,
  avgHr: 62,
  inBedStart: START,
  inBedEnd: END,
  tzIn15Min: 32,
  tzOffsetMin: 480,
};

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

describe('sleep resting HR on mobile', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('InMemoryHealthStore fills restHr once the night has heart rate', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date((END + 1800) * 1000));
    const store = new InMemoryHealthStore();
    await store.upsertBatch(batch({ sleep: [night] }), TZ);
    expect((await store.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE))[0].restHr).toBeNull();
    await store.upsertBatch(batch({ heartRate: nightHr() }), TZ);
    expect((await store.getSleepSessionsByDateRange(WAKE_DATE, WAKE_DATE))[0].restHr).toBe(52);
  });

  it('fillSleepRestHrSqlite reads with query() and writes with one executeSet()', async () => {
    const hr = nightHr();
    const executeSet = vi.fn(async () => ({ changes: { changes: 1 } }));
    const execute = vi.fn();
    const query = vi.fn(async (sql: string, values: number[]) => {
      if (/FROM sleep_sessions WHERE rest_hr IS NULL/.test(sql)) {
        return { values: [{ start_ts: START, end_ts: END }] };
      }
      if (/FROM heart_rate_samples/.test(sql)) {
        const [from, to] = values;
        return {
          values: hr
            .filter((s) => s.timestamp >= from && s.timestamp < to)
            .map((s) => ({ ts: s.timestamp, bpm: s.bpm })),
        };
      }
      return { values: [] };
    });
    const db = { query, execute, executeSet } as unknown as SQLiteDBConnection;

    await expect(fillSleepRestHrSqlite(db, END + 600)).resolves.toBe(1);
    expect(execute).not.toHaveBeenCalled();
    expect(executeSet).toHaveBeenCalledTimes(1);
    expect(executeSet).toHaveBeenCalledWith(
      [{ statement: 'UPDATE sleep_sessions SET rest_hr = ? WHERE start_ts = ?', values: [52, START] }],
      true,
    );
  });
});
