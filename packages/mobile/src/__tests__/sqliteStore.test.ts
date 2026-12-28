import { describe, expect, it, vi } from 'vitest';
import type { SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import { CapacitorSqliteHealthStore } from '../native/sqliteStore';

/**
 * Simulates Android `sqlcipher-android` + `@capacitor-community/sqlite` strict execSQL behavior:
 *  - `execute()` splits statements strictly on `;\n` (NOT `; `), and throws the exact
 *    SQLCipher error if any row-returning statement (such as `PRAGMA journal_mode = WAL`
 *    or `SELECT`) is passed to `execute()` instead of `query()`.
 */
function createAndroidStrictMockSqlite(
  options: {
    failPragmas?: boolean;
    schemaVersion?: string;
    sleepColumns?: string[];
    workoutColumns?: string[];
  } = {},
) {
  const executed: string[] = [];
  const queried: string[] = [];
  const runCalls: Array<{ sql: string; values: unknown[] }> = [];

  const mockConn = {
    isDBOpen: vi.fn(async () => ({ result: false })),
    open: vi.fn(async () => undefined),
    execute: vi.fn(async (sql: string) => {
      // Mirrors UtilsSQLite.getStatementsArray(): splits ONLY on `;\n`
      const stmts = sql
        .split(';\n')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const stmt of stmts) {
        // Detect multiple statements joined on one line with `; ` (silently truncated on Android)
        if (/;\s+\S/.test(stmt)) {
          throw new Error(
            `Android UtilsSQLite splits only on ";\\n", not "; ": ${stmt.slice(0, 80)}`,
          );
        }
        // SQLCipher Android execSQL() throws on any row-returning PRAGMA or SELECT
        if (/^\s*(SELECT\b|PRAGMA\s+(journal_mode|table_info|user_version|foreign_keys\s*;))/i.test(stmt)) {
          throw new Error(
            'Execute: unknown error (code 0): Queries can be performed using SQLiteDatabase query or rawQuery methods only.',
          );
        }
        if (options.failPragmas && /^\s*PRAGMA\b/i.test(stmt)) {
          throw new Error('Simulated PRAGMA error');
        }
        executed.push(stmt);
      }
      return { changes: { changes: 0 } };
    }),
    query: vi.fn(async (sql: string) => {
      if (options.failPragmas && /^\s*PRAGMA\b/i.test(sql)) {
        throw new Error('Simulated PRAGMA query error');
      }
      queried.push(sql.trim());
      if (/SELECT value FROM kv_store WHERE key = 'schema_version'/i.test(sql)) {
        return { values: options.schemaVersion ? [{ value: options.schemaVersion }] : [] };
      }
      if (/PRAGMA table_info\(sleep_sessions\)/i.test(sql)) {
        const cols = options.sleepColumns ?? [
          'start_ts',
          'end_ts',
          'date',
          'in_bed_start_ts',
          'in_bed_end_ts',
          'duration_min',
          'breath_rate',
          'breath_quality',
          'tz_offset_min',
        ];
        return { values: cols.map((name) => ({ name })) };
      }
      if (/PRAGMA table_info\(workouts\)/i.test(sql)) {
        const cols = options.workoutColumns ?? [
          'start_ts',
          'end_ts',
          'date',
          'sport_key',
          'zones_json',
        ];
        return { values: cols.map((name) => ({ name })) };
      }
      return { values: [{ journal_mode: 'wal' }] };
    }),
    run: vi.fn(async (sql: string, values: unknown[] = []) => {
      runCalls.push({ sql: sql.trim(), values });
      return { changes: { changes: 1 } };
    }),
  } as unknown as SQLiteDBConnection;

  const mockSqlite = {
    checkConnectionsConsistency: vi.fn(async () => ({ result: false })),
    isConnection: vi.fn(async () => ({ result: false })),
    createConnection: vi.fn(async () => mockConn),
    retrieveConnection: vi.fn(async () => mockConn),
  } as unknown as SQLiteConnection;

  return { mockSqlite, mockConn, executed, queried, runCalls };
}

describe('CapacitorSqliteHealthStore Android SQLite contract', () => {
  it('enables WAL via conn.query() (never conn.execute()) and completes schema migration cleanly', async () => {
    const { mockSqlite, executed, queried, runCalls } = createAndroidStrictMockSqlite();
    const store = new CapacitorSqliteHealthStore(mockSqlite);

    await expect(store.init()).resolves.toBeUndefined();

    // Must run WAL & busy_timeout PRAGMAs via query() rather than execute()
    expect(queried.some((q) => /^PRAGMA journal_mode = WAL;?$/i.test(q))).toBe(true);
    expect(queried.some((q) => /^PRAGMA busy_timeout = 5000;?$/i.test(q))).toBe(true);
    expect(executed.some((s) => /PRAGMA\s+synchronous\s*=\s*NORMAL/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS heart_rate_samples/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS stress_samples/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE INDEX IF NOT EXISTS idx_hr_date_ts/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE INDEX IF NOT EXISTS idx_stress_date_ts/i.test(s))).toBe(true);
    expect(runCalls.some((r) => r.sql.includes("VALUES ('schema_version'"))).toBe(true);
  });

  it('skips DDL statements on cold boot when schema_version is already current', async () => {
    const { mockSqlite, executed, runCalls } = createAndroidStrictMockSqlite({ schemaVersion: '15' });
    const store = new CapacitorSqliteHealthStore(mockSqlite);

    await expect(store.init()).resolves.toBeUndefined();
    expect(executed.some((s) => /CREATE TABLE/i.test(s))).toBe(false);
    expect(runCalls).toHaveLength(0);
  });

  it('saves activity labels with one executeSet and reads them with query()', async () => {
    const { mockSqlite, mockConn } = createAndroidStrictMockSqlite({ schemaVersion: '15' });
    const sets: Array<Array<{ statement: string; values: unknown[] }>> = [];
    (mockConn as unknown as { executeSet: unknown }).executeSet = vi.fn(
      async (set: Array<{ statement: string; values: unknown[] }>) => {
        sets.push(set);
        return { changes: { changes: set.length } };
      },
    );
    const store = new CapacitorSqliteHealthStore(mockSqlite);
    await store.init();
    await store.saveActivityLabel({
      startTime: 1765500000,
      endTime: 1765501200,
      date: '2026-12-12',
      kind: 'walking',
      dismissed: false,
      effort: 4,
      note: 'easy loop',
    });
    expect(sets).toHaveLength(1);
    expect(sets[0].map((s) => s.statement.split(' ')[0])).toEqual(['DELETE', 'INSERT']);
    expect(sets[0][1].values).toEqual([
      1765500000,
      1765501200,
      '2026-12-12',
      'walking',
      0,
      4,
      'easy loop',
    ]);
    expect(mockConn.execute).not.toHaveBeenCalledWith(expect.stringMatching(/activity_labels/));

    (mockConn.query as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => ({
      values: [{ start_ts: 1765500000, end_ts: 1765501200, date: '2026-12-12', kind: 'bogus', dismissed: 1 }],
    }));
    expect(await store.getActivityLabelsByDateRange('2026-12-12', '2026-12-12')).toEqual([
      { startTime: 1765500000, endTime: 1765501200, date: '2026-12-12', kind: null, dismissed: true, effort: null, note: null },
    ]);
  });

  it('saves a sleep rating with one executeSet and reads it with query()', async () => {
    const { mockSqlite, mockConn } = createAndroidStrictMockSqlite({ schemaVersion: '15' });
    const executeSet = vi.fn(async () => ({ changes: { changes: 1 } }));
    (mockConn as unknown as { executeSet: unknown }).executeSet = executeSet;
    const store = new CapacitorSqliteHealthStore(mockSqlite);
    await store.saveSleepRating('2026-12-12', 4);
    expect(executeSet).toHaveBeenCalledTimes(1);
    expect(executeSet).toHaveBeenCalledWith(
      [{ statement: expect.stringMatching(/^INSERT INTO sleep_rating/), values: ['2026-12-12', 4] }],
      true,
    );

    (mockConn.query as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => ({
      values: [{ date: '2026-12-12', rating: 4 }],
    }));
    expect([...(await store.getSleepRatingsByDateRange('2026-12-12', '2026-12-12'))]).toEqual([
      ['2026-12-12', 4],
    ]);
  });

  it('stores a sleep goal only when the user chose one', async () => {
    const { mockSqlite, runCalls } = createAndroidStrictMockSqlite({ schemaVersion: '13' });
    const store = new CapacitorSqliteHealthStore(mockSqlite);
    const lastSaved = () =>
      JSON.parse(runCalls.filter((c) => c.values[0] === 'user_profile').at(-1)!.values[1] as string);
    expect((await store.saveUserProfile({ age: 15 })).baseSleepNeedMin).toBe(540);
    expect(lastSaved()).toMatchObject({ age: 15 });
    expect(lastSaved()).not.toHaveProperty('baseSleepNeedMin');
    await store.saveUserProfile({ baseSleepNeedMin: 510 });
    expect(lastSaved()).toMatchObject({ baseSleepNeedMin: 510 });
  });

  it('upgrades v3/v4 -> v6 via conn.query(PRAGMA table_info), newline-separated ALTER TABLE, and covering steps index', async () => {
    const { mockSqlite, executed, queried, runCalls } = createAndroidStrictMockSqlite({
      schemaVersion: '4',
      sleepColumns: [
        'start_ts',
        'end_ts',
        'date',
        'duration_min',
        'in_bed_start_ts',
        'in_bed_end_ts',
        'breath_rate',
        'breath_quality',
      ],
      workoutColumns: ['start_ts', 'end_ts', 'date', 'sport_key', 'zones_json'],
    });
    const store = new CapacitorSqliteHealthStore(mockSqlite);

    await expect(store.init()).resolves.toBeUndefined();

    // PRAGMA table_info for BOTH tables must use conn.query() (never conn.execute()) on Android SQLCipher
    expect(queried.some((q) => /PRAGMA table_info\(sleep_sessions\)/i.test(q))).toBe(true);
    expect(queried.some((q) => /PRAGMA table_info\(workouts\)/i.test(q))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE sleep_sessions ADD COLUMN tz_offset_min INTEGER/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE sleep_sessions ADD COLUMN rest_hr INTEGER/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN elevation_gain_m REAL/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN elevation_loss_m REAL/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN aerobic_effect REAL/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN anaerobic_effect REAL/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN recovery_time_hours INTEGER/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN avg_stride_cm INTEGER/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN avg_ground_contact_ms INTEGER/i.test(s))).toBe(true);
    expect(executed.some((s) => /ALTER TABLE workouts ADD COLUMN tz_offset_min INTEGER/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE INDEX IF NOT EXISTS idx_steps_date_ts_val ON steps_hourly\(date, ts, steps\)/i.test(s))).toBe(true);
    expect(executed.some((s) => /DROP INDEX IF EXISTS idx_steps_date_val/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS steps_minute/i.test(s))).toBe(true);
    expect(
      runCalls.some(
        (r) => r.sql.includes("VALUES ('schema_version'") && r.values.includes('15'),
      ),
    ).toBe(true);
  });

  it('upgrades a v6 database to v15 by creating steps_minute, active_minutes, stand_hours, activity_labels, habit_log, sleep_rating and strength_sessions', async () => {
    const { mockSqlite, executed, runCalls } = createAndroidStrictMockSqlite({ schemaVersion: '6' });
    const store = new CapacitorSqliteHealthStore(mockSqlite);

    await expect(store.init()).resolves.toBeUndefined();
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS steps_minute/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS active_minutes/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS stand_hours/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS habit_log/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS sleep_rating/i.test(s))).toBe(true);
    expect(executed.some((s) => /CREATE TABLE IF NOT EXISTS strength_sessions/i.test(s))).toBe(true);
    expect(
      executed.some((s) =>
        /CREATE INDEX IF NOT EXISTS idx_steps_minute_date_ts ON steps_minute\(date, ts\)/i.test(s),
      ),
    ).toBe(true);
    expect(
      runCalls.some(
        (r) => r.sql.includes("VALUES ('schema_version'") && r.values.includes('15'),
      ),
    ).toBe(true);
  });

  it('rejects init() and NEVER bumps schema_version when an upgrade PRAGMA/ALTER fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { mockSqlite, runCalls } = createAndroidStrictMockSqlite({
        schemaVersion: '4',
        failPragmas: true,
      });
      const store = new CapacitorSqliteHealthStore(mockSqlite);

      await expect(store.init()).rejects.toThrow(/Simulated PRAGMA query error/i);
      expect(runCalls.some((r) => r.sql.includes("VALUES ('schema_version'"))).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('treats PRAGMA failures on brand-new DBs as non-fatal warnings so fresh startup never bricks', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { mockSqlite } = createAndroidStrictMockSqlite({ failPragmas: true });
      const store = new CapacitorSqliteHealthStore(mockSqlite);

      await expect(store.init()).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(3);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
