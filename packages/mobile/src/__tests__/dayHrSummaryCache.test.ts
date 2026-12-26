import { DatabaseSync } from 'node:sqlite';
import type { SQLiteConnection } from '@capacitor-community/sqlite';
import { type HeartRateSample, type ParsedSyncBatch, shiftIsoDate } from '@miband-pulse/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapacitorSqliteHealthStore } from '../native/sqliteStore.js';

// Synthetic fixtures only.
const TZ = 'Asia/Taipei';
const START = '2026-10-01';
const LAST = '2026-10-10';

const at = (date: string, minute: number) =>
  Date.parse(`${date}T12:00:00+08:00`) / 1000 + minute * 60;
const hour = (date: string, bpm: number): HeartRateSample[] =>
  Array.from({ length: 60 }, (_, i) => ({ timestamp: at(date, i), bpm: bpm + (i % 5) }));

const batch = (heartRate: HeartRateSample[]): ParsedSyncBatch => ({
  heartRate,
  restingHr: [],
  sleep: [],
  spo2: [],
  steps: [],
  calories: [],
  workouts: [],
});

/** The phone store on a real SQLite, with the dates of every summary query it runs. */
async function phoneStore() {
  const db = new DatabaseSync(':memory:');
  const asked: string[][] = [];
  const hooks: { duringSummary?: () => Promise<unknown> } = {};
  const conn = {
    isDBOpen: async () => ({ result: true }),
    open: async () => {},
    execute: async (sql: string) => db.exec(sql),
    query: async (sql: string, values: string[] = []) => {
      const rows = db.prepare(sql).all(...values);
      if (sql.includes('worn_sec')) {
        asked.push(values);
        await hooks.duringSummary?.();
      }
      return { values: rows };
    },
    run: async (sql: string, values: string[] = []) => db.prepare(sql).run(...values),
    executeSet: async (set: Array<{ statement: string; values: string[] }>) => {
      for (const s of set) db.prepare(s.statement).run(...s.values);
    },
  };
  const store = new CapacitorSqliteHealthStore({
    checkConnectionsConsistency: async () => ({ result: false }),
    isConnection: async () => ({ result: false }),
    createConnection: async () => conn,
    retrieveConnection: async () => conn,
  } as unknown as SQLiteConnection);
  const samples = Array.from({ length: 10 }, (_, i) => shiftIsoDate(START, i))
    .filter((date) => date !== '2026-10-04')
    .flatMap((date) => hour(date, 70));
  await store.upsertBatch(batch(samples), TZ);
  return { store, asked, hooks };
}

describe('heart-rate summaries kept in memory on the phone', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads each day once, also a day without heart rate, and gives the same answer', async () => {
    const { store, asked } = await phoneStore();
    const first = await store.getDayHrSummaryByDateRange(START, '2026-10-08');
    expect(first.map((d) => d.date)).not.toContain('2026-10-04');
    expect(first).toHaveLength(7);
    expect(await store.getDayHrSummaryByDateRange(START, '2026-10-08')).toEqual(first);
    expect(await store.getDayHrSummaryByDateRange('2026-10-03', LAST)).toHaveLength(7);
    expect(asked).toEqual([
      [START, '2026-10-08'],
      ['2026-10-09', LAST],
    ]);
  });

  it('reads a day again after new readings, whether or not it had any', async () => {
    const { store, asked } = await phoneStore();
    const before = await store.getDayHrSummaryByDateRange(START, LAST);
    await store.upsertBatch(batch(hour(LAST, 120)), TZ);
    const after = await store.getDayHrSummaryByDateRange(START, LAST);
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
    expect(after.at(-1)).not.toEqual(before.at(-1));
    expect(asked[1]).toEqual(['2026-10-08', LAST]);

    await store.upsertBatch(batch(hour('2026-10-04', 90)), TZ);
    const filled = await store.getDayHrSummaryByDateRange(START, LAST);
    expect(filled.map((d) => d.date)).toContain('2026-10-04');
  });

  it('follows a reading that moves to another date with the time zone', async () => {
    const { store } = await phoneStore();
    await store.getDayHrSummaryByDateRange(START, LAST);
    await store.upsertBatch(batch(hour(LAST, 70)), 'Pacific/Pago_Pago');
    const fresh = await store.getDayHrSummaryByDateRange(START, LAST);
    expect(fresh.map((d) => d.date)).not.toContain(LAST);
    expect(fresh.find((d) => d.date === '2026-10-09')?.minutesByBpm).not.toEqual(
      fresh.find((d) => d.date === '2026-10-08')?.minutesByBpm,
    );
  });

  it('does not keep what it read while a sync was writing', async () => {
    const { store, hooks } = await phoneStore();
    hooks.duringSummary = async () => {
      hooks.duringSummary = undefined;
      await store.upsertBatch(batch(hour('2026-10-04', 90)), TZ);
    };
    await store.getDayHrSummaryByDateRange(START, LAST);
    const next = await store.getDayHrSummaryByDateRange(START, LAST);
    expect(next.map((d) => d.date)).toContain('2026-10-04');
  });

  it('forgets everything when the data is cleared or old data is removed', async () => {
    const { store } = await phoneStore();
    await store.getDayHrSummaryByDateRange(START, LAST);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-06-01T00:00:00Z'));
    await store.pruneOldData(TZ);
    expect(await store.getDayHrSummaryByDateRange(START, LAST)).toEqual([]);

    await store.upsertBatch(batch(hour(LAST, 70)), TZ);
    expect(await store.getDayHrSummaryByDateRange(START, LAST)).toHaveLength(1);
    await store.clearHealthMetrics();
    expect(await store.getDayHrSummaryByDateRange(START, LAST)).toEqual([]);
  });
});
