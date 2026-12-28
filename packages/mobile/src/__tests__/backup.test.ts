import { DatabaseSync } from 'node:sqlite';
import type { SQLiteConnection } from '@capacitor-community/sqlite';
import type { MiHttpTransport, ParsedSyncBatch } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { buildBackup, restoreBackup } from '../native/backup.js';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { CapacitorSqliteHealthStore, InMemoryHealthStore } from '../native/sqliteStore.js';

// Synthetic fixtures only. The store runs on a real SQLite database here.
const TZ = 'Asia/Taipei';
const DAY = '2026-12-12';
const at = (h: number, m = 0) => Math.floor(Date.parse(`${DAY}T00:00:00+08:00`) / 1000) + h * 3600 + m * 60;

function phone() {
  const db = new DatabaseSync(':memory:');
  const conn = {
    isDBOpen: async () => ({ result: true }),
    execute: async (sql: string) => db.exec(sql),
    query: async (sql: string, values: never[] = []) => ({ values: db.prepare(sql).all(...values) }),
    run: async (sql: string, values: never[] = []) => db.prepare(sql).run(...values),
    executeSet: async (set: Array<{ statement: string; values: never[] }>) => {
      for (const s of set) db.prepare(s.statement).run(...s.values);
    },
  };
  const store = new CapacitorSqliteHealthStore({
    checkConnectionsConsistency: async () => ({ result: false }),
    isConnection: async () => ({ result: false }),
    createConnection: async () => conn,
  } as unknown as SQLiteConnection);
  return { db, store };
}

const batch = (partial: Partial<ParsedSyncBatch>): ParsedSyncBatch => ({
  heartRate: [], restingHr: [], sleep: [], spo2: [], steps: [], calories: [], workouts: [], ...partial,
});
const lift = (startTime: number, effort: number) => ({
  startTime,
  endTime: startTime + 3600,
  date: DAY,
  effort,
  exercises: [{ id: 'squat', label: null, muscle: null, sets: [{ reps: 5, kg: 80 }] }],
});

async function filled() {
  const p = phone();
  await p.store.saveUserProfile({ age: 41, weightKg: 81 });
  await p.store.upsertBatch(
    batch({ heartRate: Array.from({ length: 21_000 }, (_, i) => ({ timestamp: at(0) - i * 60, bpm: 60 + (i % 50) })) }),
    TZ,
  );
  await p.store.saveHabitLog(DAY, { alcohol: true, late_meal: false });
  await p.store.saveSleepRating(DAY, 4);
  await p.store.saveStrengthSession(lift(at(18), 8), null);
  await p.store.saveActivityLabel({ startTime: at(12), endTime: at(13), date: DAY, kind: 'cycling', dismissed: false, effort: 5, note: 'Fähre – 雨' });
  await p.store.saveRecoveryTuning({ date: DAY, offset: 3, lossScale: 1.1, active: true, reset: false });
  return p;
}

describe('backup', () => {
  it('brings everything back on a new phone', async () => {
    const old = await filled();
    const fresh = phone();
    const added = await restoreBackup(fresh.store, await buildBackup(old.store));
    expect(added).toBe(21_000 + 2 + 1 + 1 + 1 + 1);
    expect(await fresh.store.dumpTables()).toEqual(await old.store.dumpTables());
    expect(await fresh.store.getUserProfile()).toEqual(await old.store.getUserProfile());
    // A second time there is nothing left to add.
    expect(await restoreBackup(fresh.store, await buildBackup(old.store))).toBe(0);
  });

  it('keeps what is already on the phone', async () => {
    const old = await filled();
    const { store } = phone();
    await store.saveSleepRating(DAY, 1);
    await store.saveStrengthSession(lift(at(20), 6), null);
    await restoreBackup(store, await buildBackup(old.store));
    expect((await store.getSleepRatingsByDateRange(DAY, DAY)).get(DAY)).toBe(1);
    expect((await store.getStrengthSessionsByDateRange(DAY, DAY)).map((s) => s.effort)).toEqual([8, 6]);
  });

  it('never holds the Xiaomi account and refuses another person’s backup', async () => {
    const old = await filled();
    await old.store.setLastMiUserId('1234567890');
    const file = await buildBackup(old.store);
    const text = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
    expect(text).not.toContain('1234567890');
    const other = phone();
    await other.store.setLastMiUserId('999');
    await expect(restoreBackup(other.store, file)).rejects.toThrow('backup_account');
    expect((await other.store.getStrengthSessionsByDateRange(DAY, DAY)).length).toBe(0);
    await other.store.setLastMiUserId('1234567890');
    expect(await restoreBackup(other.store, file)).toBeGreaterThan(0);
  });

  it('rejects files that are not a backup without changing anything', async () => {
    const { store } = phone();
    const good = { app: 'miband-plus', version: 1, profile: {}, tables: {} };
    const bad: Array<[unknown, string]> = [
      ['hello', 'backup_invalid'],
      [{ ...good, app: 'x' }, 'backup_invalid'],
      [{ ...good, version: 2 }, 'backup_newer'],
      [{ ...good, tables: { sleep_rating: { columns: ['date', 'rating'], rows: [['2026-12-12']] } } }, 'backup_invalid'],
      [{ ...good, tables: { sleep_rating: { columns: ['date'], rows: [[{}]] } } }, 'backup_invalid'],
    ];
    for (const [content, code] of bad) {
      await expect(restoreBackup(store, new Blob([JSON.stringify(content)]))).rejects.toThrow(code);
    }
    // Names from the file never reach the SQL.
    const odd = { ...good, tables: { 'x; DROP TABLE sleep_rating': { columns: ['a'], rows: [[1]] }, sleep_rating: { columns: ['date', 'rating', 'a) --'], rows: [[DAY, 3, 1]] } } };
    expect(await restoreBackup(store, new Blob([JSON.stringify(odd)]))).toBe(1);
  });

  it('is offered only where the database can be saved, and refreshes the screens', async () => {
    const make = (store: CapacitorSqliteHealthStore | InMemoryHealthStore) =>
      createMobileBackendAdapter({ store, credentials: new InMemoryCredentialStore(), transport: {} as MiHttpTransport, getTimeZone: () => TZ }).adapter;
    expect(make(new InMemoryHealthStore()).saveBackup).toBeUndefined();
    const adapter = make(phone().store);
    let updates = 0;
    adapter.subscribeDataUpdated?.(() => updates++);
    await adapter.restoreBackup?.(await buildBackup((await filled()).store));
    expect(updates).toBe(1);
  });
});
