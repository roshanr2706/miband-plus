import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  capSQLiteSet,
  SQLiteConnection,
  SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import {
  ActivityLabel,
  AsyncPulseDataReader,
  buildLegacyDropIndexStatements,
  buildMetricUpsertSpecs,
  buildPackedHrSql,
  createEmptySyncResult,
  DAY_HR_SUMMARY_SQL,
  DayHrSummary,
  DEFAULT_USER_PROFILE,
  EMPTY_SYNC_STATUS,
  encodeCaloriesParams,
  encodeHeartRateParams,
  encodeActiveMinuteParams,
  encodeMinuteStepsParams,
  encodeStandHourParams,
  encodeRestingHrParams,
  encodeSleepParams,
  encodeSpO2Params,
  encodeStepsParams,
  encodeStressParams,
  encodeWorkoutParams,
  formatDateInTz,
  formatDateWithTzOffset,
  HeartRateSample,
  isActivityKind,
  mapDayHrSummaryRow,
  mapSleepRow,
  mapWorkoutRow,
  mergeSleepRowInMemory,
  mergeWorkoutRowInMemory,
  normalizeUserProfilePatch,
  ParsedSyncBatch,
  RawDayHrSummaryRow,
  RawPackedHrRow,
  RawSleepSqlRow,
  RawWorkoutSqlRow,
  type RecoveryTuningDbRow,
  recoveryTuningFromDb,
  type RecoveryTuningRow,
  SCHEMA_VERSION,
  shiftIsoDate,
  ACTIVITY_LABEL_COLUMN_ADDITIONS,
  SLEEP_COLUMN_ADDITIONS,
  SpO2Sample,
  STANDALONE_SQLITE_SCHEMA_STATEMENTS,
  StoredSleepRow,
  StoredWorkoutRow,
  type StrengthSession,
  type StrengthSessionDbRow,
  strengthSessionFromDb,
  storedUserProfile,
  StressSample,
  SyncResult,
  SyncStatusInfo,
  UpsertSpec,
  UserProfileSettings,
  WORKOUT_COLUMN_ADDITIONS,
  resolveSleepRestHrForStorage,
  summarizeDayHr,
  unpackHrRows,
} from '@miband-pulse/core';
import type { BackupTables, BackupValue } from './backup.js';
import { DayHrSummaryCache } from './dayHrSummaryCache.js';

const DB_NAME = 'miband_pulse';
const PACKED_HR_SQL = buildPackedHrSql({ multiUser: false });
const TARGET_SCHEMA_VERSION = SCHEMA_VERSION;
/** Keep 180d of dense HR/SpO2/Stress samples: 90D Trends plus the 85 days of load behind its first day. */
const SAMPLE_RETENTION_DAYS = 180;
/**
 * Keep 460d of lightweight daily/summary tables (sleep, RHR, workouts, hourly steps/calories): the
 * year of workouts behind the observed max HR, for the first day of 90D Trends too.
 */
const DAILY_RETENTION_DAYS = 460;
/** Max SQLite bind parameters per multi-row INSERT statement (SQLite limit is 999). */
const MAX_SQL_VARS = 850;
const STATEMENTS_PER_TX = 8;

const STANDALONE_UPSERTS = buildMetricUpsertSpecs(false);
/** Every table with user data, read from the schema so a new one is never left out of a backup. */
const DATA_TABLES = STANDALONE_SQLITE_SCHEMA_STATEMENTS.map(
  (s) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(s)?.[1],
).filter((name): name is string => name != null && name !== 'kv_store');
/** Rows read per query for a backup, so a table with months of heart rate is not held twice. */
const DUMP_PAGE_ROWS = 20_000;
const LEGACY_DROP_INDEXES = buildLegacyDropIndexStatements({ multiUser: false });

function groupStepRowsByDate(
  rows: Array<{ date: string; ts: number; steps: number }>,
): Map<string, Array<{ ts: number; steps: number }>> {
  const map = new Map<string, Array<{ ts: number; steps: number }>>();
  for (const r of rows) {
    let arr = map.get(r.date);
    if (!arr) {
      arr = [];
      map.set(r.date, arr);
    }
    arr.push({ ts: Number(r.ts), steps: Number(r.steps) });
  }
  return map;
}

/**
 * Fills `sleep_sessions.rest_hr` for sessions without one, from the stored heart rate inside each
 * session (see `resolveSleepRestHrForStorage`). Rows whose heart rate may still be syncing stay
 * NULL and are retried after the next sync. Row-returning statements go through `query()` only.
 */
export async function fillSleepRestHrSqlite(db: SQLiteDBConnection, nowSec: number): Promise<number> {
  const pendingRes = await db.query(
    'SELECT start_ts, end_ts FROM sleep_sessions WHERE rest_hr IS NULL ORDER BY start_ts ASC',
    [],
  );
  const pending = (pendingRes.values ?? []) as Array<{ start_ts: number; end_ts: number }>;
  if (pending.length === 0) return 0;
  const updates: capSQLiteSet[] = [];
  for (const row of pending) {
    const startTs = Number(row.start_ts);
    const endTs = Number(row.end_ts);
    const hrRes = await db.query(
      'SELECT ts, bpm FROM heart_rate_samples WHERE ts >= ? AND ts < ? ORDER BY ts ASC',
      [startTs, endTs],
    );
    const hr = ((hrRes.values ?? []) as Array<{ ts: number; bpm: number }>).map((r) => ({
      timestamp: Number(r.ts),
      bpm: Number(r.bpm),
    }));
    const value = resolveSleepRestHrForStorage(hr, startTs, endTs, nowSec);
    if (value == null) continue;
    updates.push({
      statement: 'UPDATE sleep_sessions SET rest_hr = ? WHERE start_ts = ?',
      values: [value, startTs],
    });
  }
  if (updates.length > 0) await db.executeSet(updates, true);
  return updates.length;
}

export interface MobileHealthStore extends AsyncPulseDataReader {
  init(): Promise<void>;
  saveUserProfile(partial: Partial<UserProfileSettings>): Promise<UserProfileSettings>;
  getSyncStatus(): Promise<SyncStatusInfo>;
  saveSyncStatus(status: SyncStatusInfo): Promise<void>;
  getLastMiUserId(): Promise<string | null>;
  setLastMiUserId(userId: string | null): Promise<void>;
  getLatestHeartRateTimestamp(): Promise<number | null>;
  upsertBatch(
    batch: ParsedSyncBatch,
    timeZone: string,
    shouldCancel?: () => boolean,
  ): Promise<SyncResult>;
  pruneOldData(timeZone: string, retentionDays?: number): Promise<void>;
  clearHealthMetrics(): Promise<void>;
  /** Saves a choice for a detected activity, replacing labels that overlap it. */
  saveActivityLabel(label: ActivityLabel): Promise<void>;
  getActivityLabelsByDateRange(startDate: string, endDate: string): Promise<ActivityLabel[]>;
  getHabitLogByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Record<string, boolean>>>;
  /** Replaces the journal entry for `date` (every habit marked done or not). */
  saveHabitLog(date: string, entry: Record<string, boolean>): Promise<void>;
  getSleepRatingsByDateRange(startDate: string, endDate: string): Promise<Map<string, number>>;
  /** Saves how the user felt on `date`, replacing an earlier answer. */
  saveSleepRating(date: string, rating: number): Promise<void>;
  getRecoveryTuningByDateRange(startDate: string, endDate: string): Promise<RecoveryTuningRow[]>;
  saveRecoveryTuning(row: RecoveryTuningRow): Promise<void>;
  getStrengthSessionsByDateRange(startDate: string, endDate: string): Promise<StrengthSession[]>;
  /** Saves a session; `replaces` is the start time it had before an edit. */
  saveStrengthSession(session: StrengthSession, replaces: number | null): Promise<void>;
  deleteStrengthSession(startTime: number): Promise<void>;
}

/**
 * Streams parameterized multi-row upserts for a single table in bounded transactions,
 * avoiding full-batch SQL array materialization to minimize JS heap peaks during 60d backfills.
 */
async function streamTableUpserts<T>(
  db: SQLiteDBConnection,
  spec: Omit<UpsertSpec, 'singleRowSql'>,
  items: readonly T[],
  encodeRow: (item: T) => unknown[],
  shouldCancel?: () => boolean,
): Promise<boolean> {
  if (items.length === 0) return true;
  const rowsPerStmt = Math.max(1, Math.floor(MAX_SQL_VARS / spec.colsPerRow));
  const rowPlaceholder = `(${Array(spec.colsPerRow).fill('?').join(',')})`;
  const rowsPerTx = rowsPerStmt * STATEMENTS_PER_TX;

  for (let txStart = 0; txStart < items.length; txStart += rowsPerTx) {
    if (shouldCancel?.()) return false;
    const txEnd = Math.min(items.length, txStart + rowsPerTx);
    const txChunk: capSQLiteSet[] = [];
    for (let i = txStart; i < txEnd; i += rowsPerStmt) {
      const sliceEnd = Math.min(txEnd, i + rowsPerStmt);
      const count = sliceEnd - i;
      const placeholders = Array(count).fill(rowPlaceholder).join(',');
      const values: unknown[] = [];
      for (let j = i; j < sliceEnd; j++) {
        const encoded = encodeRow(items[j]);
        for (let k = 0; k < encoded.length; k++) values.push(encoded[k]);
      }
      txChunk.push({
        statement: `${spec.prefixSql} ${placeholders} ${spec.suffixSql}`,
        values,
      });
    }
    await db.executeSet(txChunk, true);
    // Yield between chunks so concurrent UI reads aren't starved during 60-day backfills
    if (txEnd < items.length) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  return true;
}

/**
 * On-device SQLite persistence store backed by `@capacitor-community/sqlite`.
 * Uses WAL mode and streaming multi-row parameterized upserts for fast, low-memory 60-day syncs.
 */
export class CapacitorSqliteHealthStore implements MobileHealthStore {
  private readonly sqlite: SQLiteConnection;
  private db: SQLiteDBConnection | null = null;
  private initPromise: Promise<void> | null = null;
  private readonly hrSummaries = new DayHrSummaryCache();

  constructor(sqlite: SQLiteConnection = new SQLiteConnection(CapacitorSQLite)) {
    this.sqlite = sqlite;
  }

  async init(): Promise<void> {
    if (this.db) return;
    if (!this.initPromise) {
      this.initPromise = this.openAndMigrate().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async openAndMigrate(): Promise<void> {
    const consistency = await this.sqlite.checkConnectionsConsistency();
    const isConn = (await this.sqlite.isConnection(DB_NAME, false)).result;

    // Hold connection in a local variable and assign `this.db` ONLY after open + schema succeed
    // so concurrent init() callers or retries after failure never observe an unopened DB.
    const conn =
      consistency.result && isConn
        ? await this.sqlite.retrieveConnection(DB_NAME, false)
        : await this.sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);

    const isOpen = (await conn.isDBOpen()).result;
    if (!isOpen) {
      await conn.open();
    }

    // Enable WAL mode, busy_timeout & NORMAL sync for non-blocking UI reads and faster batched writes.
    // On Android (`sqlcipher-android`), PRAGMAs that return a result row (`journal_mode`, `busy_timeout`)
    // throw if executed via `execSQL()` (`conn.execute()`), so they MUST use `conn.query()`.
    try {
      await conn.query('PRAGMA journal_mode = WAL;', []);
    } catch (err) {
      console.warn('[MiBand Pulse Mobile] Failed to enable WAL journal mode:', err);
    }
    try {
      await conn.query('PRAGMA busy_timeout = 5000;', []);
    } catch (err) {
      console.warn('[MiBand Pulse Mobile] Failed to set busy_timeout:', err);
    }
    try {
      await conn.execute('PRAGMA synchronous = NORMAL;', false);
    } catch (err) {
      console.warn('[MiBand Pulse Mobile] Failed to set synchronous = NORMAL:', err);
    }

    // Fast-path cold boot: skip DDL statements when schema_version is already current.
    let currentVer = 0;
    try {
      const verRes = await conn.query("SELECT value FROM kv_store WHERE key = 'schema_version'", []);
      currentVer = Number((verRes.values?.[0] as { value?: string } | undefined)?.value ?? 0);
    } catch {
      currentVer = 0;
    }

    if (!Number.isFinite(currentVer) || currentVer < TARGET_SCHEMA_VERSION) {
      let needsColumnMigration = Number.isFinite(currentVer) && currentVer > 0;
      if (!needsColumnMigration) {
        try {
          const existingRes = await conn.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sleep_sessions', 'workouts');",
            [],
          );
          const names = ((existingRes.values ?? []) as Array<{ name?: string }>)
            .map((r) => r.name)
            .filter((n): n is string => n === 'sleep_sessions' || n === 'workouts');
          needsColumnMigration = names.length > 0;
        } catch {
          needsColumnMigration = false;
        }
      }

      await conn.execute(STANDALONE_SQLITE_SCHEMA_STATEMENTS.join('\n'));

      if (needsColumnMigration) {
        // MUST inspect columns via `conn.query('PRAGMA table_info(...)')` (never `conn.execute()` on Android).
        const sleepInfoRes = await conn.query('PRAGMA table_info(sleep_sessions);', []);
        const existingSleepCols = new Set(
          ((sleepInfoRes.values ?? []) as Array<{ name?: string }>)
            .map((r) => r.name)
            .filter((n): n is string => typeof n === 'string'),
        );

        const workoutInfoRes = await conn.query('PRAGMA table_info(workouts);', []);
        const existingWorkoutCols = new Set(
          ((workoutInfoRes.values ?? []) as Array<{ name?: string }>)
            .map((r) => r.name)
            .filter((n): n is string => typeof n === 'string'),
        );

        const labelInfoRes = await conn.query('PRAGMA table_info(activity_labels);', []);
        const existingLabelCols = new Set(
          ((labelInfoRes.values ?? []) as Array<{ name?: string }>)
            .map((r) => r.name)
            .filter((n): n is string => typeof n === 'string'),
        );

        const alterStmts = [
          ...(existingSleepCols.size > 0
            ? SLEEP_COLUMN_ADDITIONS
                .filter(([col]) => !existingSleepCols.has(col))
                .map(([col, type]) => `ALTER TABLE sleep_sessions ADD COLUMN ${col} ${type};`)
            : []),
          ...(existingWorkoutCols.size > 0
            ? WORKOUT_COLUMN_ADDITIONS
                .filter(([col]) => !existingWorkoutCols.has(col))
                .map(([col, type]) => `ALTER TABLE workouts ADD COLUMN ${col} ${type};`)
            : []),
          ...(existingLabelCols.size > 0
            ? ACTIVITY_LABEL_COLUMN_ADDITIONS
                .filter(([col]) => !existingLabelCols.has(col))
                .map(([col, type]) => `ALTER TABLE activity_labels ADD COLUMN ${col} ${type};`)
            : []),
        ];
        if (alterStmts.length > 0) {
          await conn.execute(alterStmts.join('\n'));
        }
      }

      await conn.execute(LEGACY_DROP_INDEXES.join('\n'));
      await conn.run(
        `INSERT INTO kv_store (key, value, updated_at) VALUES ('schema_version', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [String(TARGET_SCHEMA_VERSION), Math.floor(Date.now() / 1000)],
      );
    }

    this.db = conn;
  }

  private async ensureDb(): Promise<SQLiteDBConnection> {
    await this.init();
    if (!this.db) {
      throw new Error('SQLite database failed to initialize.');
    }
    return this.db;
  }

  private async getKv(key: string): Promise<string | null> {
    const db = await this.ensureDb();
    const res = await db.query('SELECT value FROM kv_store WHERE key = ?', [key]);
    const row = (res.values?.[0] as { value?: string } | undefined) ?? undefined;
    return typeof row?.value === 'string' ? row.value : null;
  }

  private async setKv(key: string, value: string): Promise<void> {
    const db = await this.ensureDb();
    await db.run(
      `INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, Math.floor(Date.now() / 1000)],
    );
  }

  async getUserProfile(): Promise<UserProfileSettings> {
    const raw = await this.getKv('user_profile');
    if (!raw) return { ...DEFAULT_USER_PROFILE };
    try {
      const parsed = JSON.parse(raw) as Partial<UserProfileSettings>;
      return normalizeUserProfilePatch(DEFAULT_USER_PROFILE, parsed);
    } catch {
      return { ...DEFAULT_USER_PROFILE };
    }
  }

  async saveUserProfile(partial: Partial<UserProfileSettings>): Promise<UserProfileSettings> {
    const current = await this.getUserProfile();
    const merged = normalizeUserProfilePatch(current, partial);
    await this.setKv('user_profile', JSON.stringify(storedUserProfile(merged)));
    return merged;
  }

  async getSyncStatus(): Promise<SyncStatusInfo> {
    const raw = await this.getKv('sync_status');
    if (!raw) return { ...EMPTY_SYNC_STATUS };
    try {
      return { ...EMPTY_SYNC_STATUS, ...(JSON.parse(raw) as Partial<SyncStatusInfo>) };
    } catch {
      return { ...EMPTY_SYNC_STATUS };
    }
  }

  async saveSyncStatus(status: SyncStatusInfo): Promise<void> {
    await this.setKv('sync_status', JSON.stringify(status));
  }

  async getLastMiUserId(): Promise<string | null> {
    const val = await this.getKv('last_mi_user_id');
    return val && val.trim() ? val.trim() : null;
  }

  async setLastMiUserId(userId: string | null): Promise<void> {
    if (!userId || !userId.trim()) {
      const db = await this.ensureDb();
      await db.run('DELETE FROM kv_store WHERE key = ?', ['last_mi_user_id']);
      return;
    }
    await this.setKv('last_mi_user_id', userId.trim());
  }

  async getLatestHeartRateTimestamp(): Promise<number | null> {
    const db = await this.ensureDb();
    const res = await db.query('SELECT MAX(ts) as maxTs FROM heart_rate_samples', []);
    const val = (res.values?.[0] as { maxTs?: number | null } | undefined)?.maxTs;
    return typeof val === 'number' && Number.isFinite(val) ? val : null;
  }

  async upsertBatch(
    batch: ParsedSyncBatch,
    timeZone: string,
    shouldCancel?: () => boolean,
  ): Promise<SyncResult> {
    const db = await this.ensureDb();
    if (shouldCancel?.()) {
      return createEmptySyncResult();
    }

    const ok =
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.heartRate,
        batch.heartRate,
        (s) => encodeHeartRateParams(s, timeZone),
        shouldCancel,
      ).finally(() => this.hrSummaries.written(batch.heartRate, timeZone))) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.restingHr,
        batch.restingHr,
        (s) => encodeRestingHrParams(s),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.sleep,
        batch.sleep,
        (s) => encodeSleepParams(s, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.spo2,
        batch.spo2,
        (s) => encodeSpO2Params(s, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.stress,
        batch.stress ?? [],
        (s) => encodeStressParams(s, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.steps,
        batch.steps,
        (r) => encodeStepsParams(r, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.minuteSteps,
        batch.minuteSteps ?? [],
        (r) => encodeMinuteStepsParams(r, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.activeMinutes,
        batch.activeMinutes ?? [],
        (r) => encodeActiveMinuteParams(r, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.standHours,
        batch.standHours ?? [],
        (r) => encodeStandHourParams(r, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.calories,
        batch.calories,
        (r) => encodeCaloriesParams(r, timeZone),
        shouldCancel,
      )) &&
      (await streamTableUpserts(
        db,
        STANDALONE_UPSERTS.workouts,
        batch.workouts,
        (w) => encodeWorkoutParams(w, timeZone),
        shouldCancel,
      ));

    if (!ok) {
      return createEmptySyncResult();
    }
    await fillSleepRestHrSqlite(db, Math.floor(Date.now() / 1000));

    return {
      heartRate: batch.heartRate.length,
      restingHr: batch.restingHr.length,
      sleep: batch.sleep.length,
      spo2: batch.spo2.length,
      steps: batch.steps.length,
      calories: batch.calories.length,
      workouts: batch.workouts.length,
      stress: batch.stress?.length ?? 0,
      hrvSessionsFound: batch.sleep.filter((s) => s.avgHrvMs != null).length,
    };
  }

  async pruneOldData(timeZone: string, retentionDays = SAMPLE_RETENTION_DAYS): Promise<void> {
    const db = await this.ensureDb();
    const today = formatDateInTz(Math.floor(Date.now() / 1000), timeZone);
    const sampleCutoff = shiftIsoDate(today, -Math.max(120, retentionDays));
    const dailyCutoff = shiftIsoDate(today, -Math.max(DAILY_RETENTION_DAYS, retentionDays));
    const statements: capSQLiteSet[] = [
      { statement: 'DELETE FROM heart_rate_samples WHERE date < ?', values: [sampleCutoff] },
      { statement: 'DELETE FROM spo2_samples WHERE date < ?', values: [sampleCutoff] },
      { statement: 'DELETE FROM stress_samples WHERE date < ?', values: [sampleCutoff] },
      { statement: 'DELETE FROM steps_minute WHERE date < ?', values: [sampleCutoff] },
      { statement: 'DELETE FROM resting_hr_daily WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM sleep_sessions WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM steps_hourly WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM active_minutes WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM stand_hours WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM activity_labels WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM calories_hourly WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM workouts WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM habit_log WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM sleep_rating WHERE date < ?', values: [dailyCutoff] },
      { statement: 'DELETE FROM recovery_tuning WHERE date < ?', values: [dailyCutoff] },
    ];
    await db.executeSet(statements, true);
    this.hrSummaries.removedBefore(sampleCutoff);
  }

  async clearHealthMetrics(): Promise<void> {
    const db = await this.ensureDb();
    const statements: capSQLiteSet[] = [
      { statement: 'DELETE FROM heart_rate_samples', values: [] },
      { statement: 'DELETE FROM resting_hr_daily', values: [] },
      { statement: 'DELETE FROM sleep_sessions', values: [] },
      { statement: 'DELETE FROM spo2_samples', values: [] },
      { statement: 'DELETE FROM stress_samples', values: [] },
      { statement: 'DELETE FROM steps_hourly', values: [] },
      { statement: 'DELETE FROM steps_minute', values: [] },
      { statement: 'DELETE FROM active_minutes', values: [] },
      { statement: 'DELETE FROM stand_hours', values: [] },
      { statement: 'DELETE FROM activity_labels', values: [] },
      { statement: 'DELETE FROM calories_hourly', values: [] },
      { statement: 'DELETE FROM workouts', values: [] },
      { statement: 'DELETE FROM habit_log', values: [] },
      { statement: 'DELETE FROM sleep_rating', values: [] },
      { statement: 'DELETE FROM recovery_tuning', values: [] },
      { statement: 'DELETE FROM strength_sessions', values: [] },
      {
        statement: `INSERT INTO kv_store (key, value, updated_at) VALUES ('sync_status', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        values: [JSON.stringify({ ...EMPTY_SYNC_STATUS }), Math.floor(Date.now() / 1000)],
      },
    ];
    await db.executeSet(statements, true);
    this.hrSummaries.removedBefore();
  }

  /** Every table with user data, as plain values. */
  async dumpTables(): Promise<BackupTables> {
    const db = await this.ensureDb();
    const tables: BackupTables = {};
    for (const table of DATA_TABLES) {
      const columns = await this.columnsOf(table);
      const rows: BackupValue[][] = [];
      for (let after = 0; ; ) {
        const res = await db.query(
          `SELECT rowid AS _row, ${columns.join(', ')} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ${DUMP_PAGE_ROWS}`,
          [after],
        );
        const page = (res.values ?? []) as Array<Record<string, BackupValue>>;
        for (const r of page) rows.push(columns.map((c) => r[c] ?? null));
        if (page.length < DUMP_PAGE_ROWS) break;
        after = Number(page[page.length - 1]._row);
      }
      tables[table] = { columns, rows };
    }
    return tables;
  }

  /**
   * Adds rows from `dumpTables` whose key is not stored yet; existing rows are kept as they are.
   * Tables and columns this version does not know are skipped. Returns the number of rows added.
   */
  async restoreTables(tables: BackupTables): Promise<number> {
    const db = await this.ensureDb();
    const count = async (table: string) => {
      const res = await db.query(`SELECT COUNT(*) AS n FROM ${table}`, []);
      return Number((res.values?.[0] as { n?: number } | undefined)?.n ?? 0);
    };
    let added = 0;
    for (const table of DATA_TABLES) {
      const dump = tables[table];
      if (!dump || dump.rows.length === 0) continue;
      const known = new Set(await this.columnsOf(table));
      const used = dump.columns.map((c, i) => ({ c, i })).filter(({ c }) => known.has(c));
      if (used.length === 0) continue;
      const before = await count(table);
      await streamTableUpserts(
        db,
        {
          colsPerRow: used.length,
          prefixSql: `INSERT OR IGNORE INTO ${table} (${used.map(({ c }) => c).join(', ')}) VALUES`,
          suffixSql: '',
        },
        dump.rows,
        (row) => used.map(({ i }) => row[i]),
      );
      added += (await count(table)) - before;
    }
    this.hrSummaries.removedBefore();
    return added;
  }

  private async columnsOf(table: string): Promise<string[]> {
    const db = await this.ensureDb();
    const res = await db.query(`PRAGMA table_info(${table});`, []);
    return ((res.values ?? []) as Array<{ name?: string }>)
      .map((r) => r.name)
      .filter((n): n is string => typeof n === 'string');
  }

  async getHeartRateByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, HeartRateSample[]>> {
    const db = await this.ensureDb();
    const res = await db.query(PACKED_HR_SQL, [startDate, endDate]);
    return unpackHrRows((res.values ?? []) as RawPackedHrRow[]);
  }

  async getDayHrSummaryByDateRange(startDate: string, endDate: string): Promise<DayHrSummary[]> {
    const db = await this.ensureDb();
    return this.hrSummaries.get(startDate, endDate, async (from, to) => {
      const res = await db.query(DAY_HR_SUMMARY_SQL, [from, to]);
      return ((res.values ?? []) as RawDayHrSummaryRow[]).map(mapDayHrSummaryRow);
    });
  }

  async getRestingHrRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, bpm FROM resting_hr_daily WHERE date >= ? AND date <= ?',
      [startDate, endDate],
    );
    const map = new Map<string, number>();
    for (const r of (res.values ?? []) as Array<{ date: string; bpm: number }>) {
      map.set(r.date, r.bpm);
    }
    return map;
  }

  async getSleepSessionsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<StoredSleepRow[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      `SELECT start_ts, end_ts, date, duration_min, deep_min, light_min, rem_min, awake_min,
              efficiency, stages_json, avg_hrv, min_hrv, max_hrv, hrv_ts, avg_hr,
              in_bed_start_ts, in_bed_end_ts, breath_rate, breath_quality, tz_offset_min, rest_hr
       FROM sleep_sessions WHERE date >= ? AND date <= ? ORDER BY date ASC, start_ts ASC`,
      [startDate, endDate],
    );
    return ((res.values ?? []) as RawSleepSqlRow[]).map(mapSleepRow);
  }

  async getSpO2ByDateRange(startDate: string, endDate: string): Promise<Map<string, number[]>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, value FROM spo2_samples WHERE date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      [startDate, endDate],
    );
    const map = new Map<string, number[]>();
    for (const r of (res.values ?? []) as Array<{ date: string; value: number }>) {
      let arr = map.get(r.date);
      if (!arr) {
        arr = [];
        map.set(r.date, arr);
      }
      arr.push(r.value);
    }
    return map;
  }

  async getSpO2SamplesByTimestampRange(startTs: number, endTs: number): Promise<number[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT value FROM spo2_samples WHERE ts >= ? AND ts <= ? ORDER BY ts ASC',
      [Math.floor(startTs), Math.floor(endTs)],
    );
    return ((res.values ?? []) as Array<{ value: number }>).map((r) => r.value);
  }

  async getSpO2SamplesWithTimestampsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<SpO2Sample[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT ts, value FROM spo2_samples WHERE date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      [startDate, endDate],
    );
    const samples = ((res.values ?? []) as Array<{ ts: number; value: number }>).map((r) => ({
      timestamp: r.ts,
      value: r.value,
    }));
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].timestamp < samples[i - 1].timestamp) {
        samples.sort((a, b) => a.timestamp - b.timestamp);
        break;
      }
    }
    return samples;
  }

  async getStressByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, StressSample[]>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT ts, date, value, source FROM stress_samples WHERE date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      [startDate, endDate],
    );
    const map = new Map<string, StressSample[]>();
    for (const r of (res.values ?? []) as Array<{
      ts: number;
      date: string;
      value: number;
      source: string;
    }>) {
      let arr = map.get(r.date);
      if (!arr) {
        arr = [];
        map.set(r.date, arr);
      }
      arr.push({ timestamp: r.ts, value: r.value, source: r.source });
    }
    return map;
  }

  async getStepsByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, SUM(steps) as total FROM steps_hourly WHERE date >= ? AND date <= ? GROUP BY date',
      [startDate, endDate],
    );
    const map = new Map<string, number>();
    for (const r of (res.values ?? []) as Array<{ date: string; total: number }>) {
      map.set(r.date, Number(r.total ?? 0));
    }
    return map;
  }

  async getHourlyStepsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Array<{ ts: number; steps: number }>>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, ts, steps FROM steps_hourly WHERE date >= ? AND date <= ? AND steps > 0 ORDER BY date ASC, ts ASC',
      [startDate, endDate],
    );
    return groupStepRowsByDate((res.values ?? []) as Array<{ date: string; ts: number; steps: number }>);
  }

  /** Xiaomi-rated active minutes keyed by date (`ts` = minute start, sorted). */
  async getActiveMinutesByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, number[]>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, ts FROM active_minutes WHERE date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      [startDate, endDate],
    );
    const map = new Map<string, number[]>();
    for (const r of (res.values ?? []) as Array<{ date: string; ts: number }>) {
      const arr = map.get(r.date) ?? [];
      arr.push(Number(r.ts));
      map.set(r.date, arr);
    }
    return map;
  }

  async saveActivityLabel(label: ActivityLabel): Promise<void> {
    const db = await this.ensureDb();
    await db.executeSet(
      [
        {
          statement: 'DELETE FROM activity_labels WHERE start_ts < ? AND end_ts > ?',
          values: [label.endTime, label.startTime],
        },
        {
          statement:
            'INSERT OR REPLACE INTO activity_labels (start_ts, end_ts, date, kind, dismissed, effort, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
          values: [
            label.startTime,
            label.endTime,
            label.date,
            label.kind,
            label.dismissed ? 1 : 0,
            label.effort ?? null,
            label.note ?? null,
          ],
        },
      ],
      true,
    );
  }

  async getActivityLabelsByDateRange(startDate: string, endDate: string): Promise<ActivityLabel[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT start_ts, end_ts, date, kind, dismissed, effort, note FROM activity_labels WHERE date >= ? AND date <= ? ORDER BY start_ts ASC',
      [startDate, endDate],
    );
    return (
      (res.values ?? []) as Array<{
        start_ts: number;
        end_ts: number;
        date: string;
        kind: string | null;
        dismissed: number;
        effort?: number | null;
        note?: string | null;
      }>
    ).map((r) => ({
      startTime: Number(r.start_ts),
      endTime: Number(r.end_ts),
      date: r.date,
      kind: isActivityKind(r.kind) ? r.kind : null,
      dismissed: Number(r.dismissed) === 1,
      effort: r.effort == null ? null : Number(r.effort),
      note: r.note ?? null,
    }));
  }

  /** Number of hours with standing and movement per date. */
  async getStandHoursByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, COUNT(*) AS n FROM stand_hours WHERE date >= ? AND date <= ? GROUP BY date',
      [startDate, endDate],
    );
    return new Map(
      ((res.values ?? []) as Array<{ date: string; n: number }>).map((r) => [r.date, Number(r.n)]),
    );
  }

  /** Per-minute steps keyed by date, `ts` = minute start, sorted, only minutes with steps. */
  async getMinuteStepsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Array<{ ts: number; steps: number }>>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, ts, steps FROM steps_minute WHERE date >= ? AND date <= ? AND steps > 0 ORDER BY date ASC, ts ASC',
      [startDate, endDate],
    );
    return groupStepRowsByDate((res.values ?? []) as Array<{ date: string; ts: number; steps: number }>);
  }

  async getHabitLogByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Record<string, boolean>>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, habit_id, done FROM habit_log WHERE date >= ? AND date <= ? ORDER BY date ASC',
      [startDate, endDate],
    );
    const map = new Map<string, Record<string, boolean>>();
    for (const r of (res.values ?? []) as Array<{ date: string; habit_id: string; done: number }>) {
      let entry = map.get(r.date);
      if (!entry) {
        entry = {};
        map.set(r.date, entry);
      }
      entry[r.habit_id] = Number(r.done) === 1;
    }
    return map;
  }

  async saveHabitLog(date: string, entry: Record<string, boolean>): Promise<void> {
    const db = await this.ensureDb();
    const statements: capSQLiteSet[] = [
      { statement: 'DELETE FROM habit_log WHERE date = ?', values: [date] },
      ...Object.entries(entry).map(([id, done]) => ({
        statement: 'INSERT INTO habit_log (date, habit_id, done) VALUES (?, ?, ?)',
        values: [date, id, done ? 1 : 0],
      })),
    ];
    await db.executeSet(statements, true);
  }

  async getSleepRatingsByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, rating FROM sleep_rating WHERE date >= ? AND date <= ? ORDER BY date ASC',
      [startDate, endDate],
    );
    return new Map(
      ((res.values ?? []) as Array<{ date: string; rating: number }>).map((r) => [
        r.date,
        Number(r.rating),
      ]),
    );
  }

  async saveSleepRating(date: string, rating: number): Promise<void> {
    const db = await this.ensureDb();
    await db.executeSet(
      [
        {
          statement: `INSERT INTO sleep_rating (date, rating) VALUES (?, ?)
           ON CONFLICT(date) DO UPDATE SET rating = excluded.rating`,
          values: [date, rating],
        },
      ],
      true,
    );
  }

  async getRecoveryTuningByDateRange(startDate: string, endDate: string): Promise<RecoveryTuningRow[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      `SELECT date, score_offset, loss_scale, active, reset FROM recovery_tuning
       WHERE date >= ? AND date <= ? ORDER BY date ASC`,
      [startDate, endDate],
    );
    return ((res.values ?? []) as RecoveryTuningDbRow[]).map(recoveryTuningFromDb);
  }

  async saveRecoveryTuning(row: RecoveryTuningRow): Promise<void> {
    const db = await this.ensureDb();
    await db.executeSet(
      [
        {
          statement: `INSERT INTO recovery_tuning (date, score_offset, loss_scale, active, reset)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(date) DO UPDATE SET score_offset = excluded.score_offset,
             loss_scale = excluded.loss_scale, active = excluded.active, reset = excluded.reset`,
          values: [row.date, row.offset, row.lossScale, row.active ? 1 : 0, row.reset ? 1 : 0],
        },
      ],
      true,
    );
  }

  async getStrengthSessionsByDateRange(startDate: string, endDate: string): Promise<StrengthSession[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      `SELECT start_ts, end_ts, date, effort, exercises_json FROM strength_sessions
       WHERE date >= ? AND date <= ? ORDER BY start_ts ASC`,
      [startDate, endDate],
    );
    return ((res.values ?? []) as StrengthSessionDbRow[]).map(strengthSessionFromDb);
  }

  async saveStrengthSession(session: StrengthSession, replaces: number | null): Promise<void> {
    const db = await this.ensureDb();
    const s = session;
    await db.executeSet(
      [
        {
          statement: 'DELETE FROM strength_sessions WHERE start_ts IN (?, ?)',
          values: [s.startTime, replaces ?? s.startTime],
        },
        {
          statement: `INSERT INTO strength_sessions (start_ts, end_ts, date, effort, exercises_json)
           VALUES (?, ?, ?, ?, ?)`,
          values: [s.startTime, s.endTime, s.date, s.effort, JSON.stringify(s.exercises)],
        },
      ],
      true,
    );
  }

  async deleteStrengthSession(startTime: number): Promise<void> {
    const db = await this.ensureDb();
    await db.executeSet(
      [{ statement: 'DELETE FROM strength_sessions WHERE start_ts = ?', values: [startTime] }],
      true,
    );
  }

  async getCaloriesByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const db = await this.ensureDb();
    const res = await db.query(
      'SELECT date, SUM(calories) as total FROM calories_hourly WHERE date >= ? AND date <= ? GROUP BY date',
      [startDate, endDate],
    );
    const map = new Map<string, number>();
    for (const r of (res.values ?? []) as Array<{ date: string; total: number }>) {
      map.set(r.date, Number(r.total ?? 0));
    }
    return map;
  }

  async getWorkoutsByDateRange(startDate: string, endDate: string): Promise<StoredWorkoutRow[]> {
    const db = await this.ensureDb();
    const res = await db.query(
      `SELECT start_ts, end_ts, date, sport_key, category, sport_type,
              duration_sec, distance_m, calories, avg_hr, max_hr, min_hr,
              avg_pace, max_speed, steps, avg_cadence, zones_json,
              elevation_gain_m, elevation_loss_m, aerobic_effect, anaerobic_effect,
              recovery_time_hours, avg_stride_cm, avg_ground_contact_ms, tz_offset_min
       FROM workouts WHERE date >= ? AND date <= ? ORDER BY date DESC, start_ts DESC`,
      [startDate, endDate],
    );
    return ((res.values ?? []) as RawWorkoutSqlRow[]).map(mapWorkoutRow);
  }
}

/**
 * Lightweight in-memory store used for non-native browser preview and automated tests.
 * Uses the exact same conflict-merge semantics as SQLite via `@miband-pulse/core`.
 */
export class InMemoryHealthStore implements MobileHealthStore {
  private profile: UserProfileSettings = { ...DEFAULT_USER_PROFILE };
  private syncStatus: SyncStatusInfo = { ...EMPTY_SYNC_STATUS };
  private lastMiUserId: string | null = null;
  private readonly hr = new Map<number, { date: string; sample: HeartRateSample }>();
  private readonly rhr = new Map<string, { ts: number; bpm: number }>();
  private readonly sleep = new Map<number, StoredSleepRow>();
  private readonly spo2 = new Map<number, { date: string; value: number }>();
  private readonly stress = new Map<number, { date: string; sample: StressSample }>();
  private readonly steps = new Map<number, { date: string; steps: number }>();
  private readonly minuteSteps = new Map<number, { date: string; steps: number }>();
  private readonly activeMinutes = new Map<number, string>();
  private readonly standHours = new Map<number, { date: string; endTime: number }>();
  private activityLabels: ActivityLabel[] = [];
  private readonly calories = new Map<number, { date: string; calories: number }>();
  private readonly habitLog = new Map<string, Record<string, boolean>>();
  private readonly sleepRatings = new Map<string, number>();
  private readonly strength = new Map<number, StrengthSession>();
  private readonly tunings = new Map<string, RecoveryTuningRow>();
  private readonly workouts = new Map<string, StoredWorkoutRow>();

  async init(): Promise<void> {}

  async getUserProfile(): Promise<UserProfileSettings> {
    return { ...this.profile };
  }

  async saveUserProfile(partial: Partial<UserProfileSettings>): Promise<UserProfileSettings> {
    this.profile = normalizeUserProfilePatch(this.profile, partial);
    return { ...this.profile };
  }

  async getSyncStatus(): Promise<SyncStatusInfo> {
    return { ...this.syncStatus };
  }

  async saveSyncStatus(status: SyncStatusInfo): Promise<void> {
    this.syncStatus = { ...status };
  }

  async getLastMiUserId(): Promise<string | null> {
    return this.lastMiUserId;
  }

  async setLastMiUserId(userId: string | null): Promise<void> {
    this.lastMiUserId = userId;
  }

  async getLatestHeartRateTimestamp(): Promise<number | null> {
    let maxTs: number | null = null;
    for (const ts of this.hr.keys()) {
      if (maxTs == null || ts > maxTs) maxTs = ts;
    }
    return maxTs;
  }

  async upsertBatch(
    batch: ParsedSyncBatch,
    timeZone: string,
    shouldCancel?: () => boolean,
  ): Promise<SyncResult> {
    if (shouldCancel?.()) {
      return createEmptySyncResult();
    }
    for (const s of batch.heartRate) {
      this.hr.set(s.timestamp, {
        date: formatDateWithTzOffset(s.timestamp, s.tzOffsetMin, timeZone),
        sample: { ...s },
      });
    }
    for (const s of batch.restingHr) {
      this.rhr.set(s.date, { ts: s.timestamp, bpm: s.bpm });
    }
    for (const s of batch.sleep) {
      this.sleep.set(s.startTime, mergeSleepRowInMemory(this.sleep.get(s.startTime), s, timeZone));
    }
    for (const s of batch.spo2) {
      this.spo2.set(s.timestamp, {
        date: formatDateWithTzOffset(s.timestamp, s.tzOffsetMin, timeZone),
        value: s.value,
      });
    }
    for (const s of batch.stress ?? []) {
      this.stress.set(s.timestamp, {
        date: formatDateWithTzOffset(s.timestamp, s.tzOffsetMin, timeZone),
        sample: { ...s },
      });
    }
    for (const r of batch.steps) {
      const prev = this.steps.get(r.timestamp)?.steps ?? 0;
      this.steps.set(r.timestamp, {
        date: formatDateWithTzOffset(r.timestamp, r.tzOffsetMin, timeZone),
        steps: r.steps > 0 ? r.steps : prev,
      });
    }
    for (const r of batch.activeMinutes ?? []) {
      this.activeMinutes.set(
        r.timestamp,
        formatDateWithTzOffset(r.timestamp, r.tzOffsetMin, timeZone),
      );
    }
    for (const r of batch.standHours ?? []) {
      this.standHours.set(r.startTime, {
        date: formatDateWithTzOffset(r.startTime, r.tzOffsetMin, timeZone),
        endTime: r.endTime,
      });
    }
    for (const r of batch.minuteSteps ?? []) {
      const prev = this.minuteSteps.get(r.timestamp)?.steps ?? 0;
      this.minuteSteps.set(r.timestamp, {
        date: formatDateWithTzOffset(r.timestamp, r.tzOffsetMin, timeZone),
        steps: r.steps > 0 ? r.steps : prev,
      });
    }
    for (const r of batch.calories) {
      const prev = this.calories.get(r.timestamp)?.calories ?? 0;
      this.calories.set(r.timestamp, {
        date: formatDateWithTzOffset(r.timestamp, r.tzOffsetMin, timeZone),
        calories: r.calories > 0 ? r.calories : prev,
      });
    }
    for (const w of batch.workouts) {
      const key = `${w.startTime}:${w.sportKey}`;
      this.workouts.set(key, mergeWorkoutRowInMemory(this.workouts.get(key), w, timeZone));
    }
    this.fillSleepRestHr(Math.floor(Date.now() / 1000));

    return {
      heartRate: batch.heartRate.length,
      restingHr: batch.restingHr.length,
      sleep: batch.sleep.length,
      spo2: batch.spo2.length,
      steps: batch.steps.length,
      calories: batch.calories.length,
      workouts: batch.workouts.length,
      stress: batch.stress?.length ?? 0,
      hrvSessionsFound: batch.sleep.filter((s) => s.avgHrvMs != null).length,
    };
  }

  /** In-memory counterpart of `fillSleepRestHrSqlite`. */
  private fillSleepRestHr(nowSec: number): void {
    for (const row of this.sleep.values()) {
      if (row.restHr != null) continue;
      const hr = [...this.hr.entries()]
        .filter(([ts]) => ts >= row.startTime && ts < row.endTime)
        .sort(([a], [b]) => a - b)
        .map(([, v]) => v.sample);
      const value = resolveSleepRestHrForStorage(hr, row.startTime, row.endTime, nowSec);
      if (value != null) row.restHr = value;
    }
  }

  async pruneOldData(timeZone: string, retentionDays = SAMPLE_RETENTION_DAYS): Promise<void> {
    const today = formatDateInTz(Math.floor(Date.now() / 1000), timeZone);
    const sampleCutoff = shiftIsoDate(today, -Math.max(120, retentionDays));
    const dailyCutoff = shiftIsoDate(today, -Math.max(DAILY_RETENTION_DAYS, retentionDays));
    for (const [k, v] of this.hr.entries()) if (v.date < sampleCutoff) this.hr.delete(k);
    for (const [k, v] of this.spo2.entries()) if (v.date < sampleCutoff) this.spo2.delete(k);
    for (const [k, v] of this.stress.entries()) if (v.date < sampleCutoff) this.stress.delete(k);
    for (const [k, v] of this.minuteSteps.entries()) {
      if (v.date < sampleCutoff) this.minuteSteps.delete(k);
    }
    for (const [k] of this.rhr.entries()) if (k < dailyCutoff) this.rhr.delete(k);
    for (const [k, v] of this.sleep.entries()) if (v.date < dailyCutoff) this.sleep.delete(k);
    for (const [k, v] of this.steps.entries()) if (v.date < dailyCutoff) this.steps.delete(k);
    for (const [k, d] of this.activeMinutes.entries()) if (d < dailyCutoff) this.activeMinutes.delete(k);
    for (const [k, v] of this.standHours.entries()) if (v.date < dailyCutoff) this.standHours.delete(k);
    this.activityLabels = this.activityLabels.filter((l) => l.date >= dailyCutoff);
    for (const [k, v] of this.calories.entries()) if (v.date < dailyCutoff) this.calories.delete(k);
    for (const [k, v] of this.workouts.entries()) if (v.date < dailyCutoff) this.workouts.delete(k);
    for (const k of this.habitLog.keys()) if (k < dailyCutoff) this.habitLog.delete(k);
    for (const k of this.sleepRatings.keys()) if (k < dailyCutoff) this.sleepRatings.delete(k);
    for (const k of this.tunings.keys()) if (k < dailyCutoff) this.tunings.delete(k);
  }

  async clearHealthMetrics(): Promise<void> {
    this.hr.clear();
    this.rhr.clear();
    this.sleep.clear();
    this.spo2.clear();
    this.stress.clear();
    this.steps.clear();
    this.minuteSteps.clear();
    this.activeMinutes.clear();
    this.standHours.clear();
    this.activityLabels = [];
    this.calories.clear();
    this.workouts.clear();
    this.habitLog.clear();
    this.sleepRatings.clear();
    this.tunings.clear();
    this.strength.clear();
    this.syncStatus = { ...EMPTY_SYNC_STATUS };
  }

  async getHeartRateByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, HeartRateSample[]>> {
    const map = new Map<string, HeartRateSample[]>();
    const rows = [...this.hr.values()]
      .filter((r) => r.date >= startDate && r.date <= endDate)
      .sort((a, b) => a.sample.timestamp - b.sample.timestamp);
    for (const r of rows) {
      let arr = map.get(r.date);
      if (!arr) {
        arr = [];
        map.set(r.date, arr);
      }
      arr.push(r.sample);
    }
    return map;
  }

  async getDayHrSummaryByDateRange(startDate: string, endDate: string): Promise<DayHrSummary[]> {
    return [...(await this.getHeartRateByDateRange(startDate, endDate))]
      .map(([date, samples]) => summarizeDayHr(date, samples))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async getRestingHrRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const [d, v] of this.rhr.entries()) {
      if (d >= startDate && d <= endDate) map.set(d, v.bpm);
    }
    return map;
  }

  async getSleepSessionsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<StoredSleepRow[]> {
    return [...this.sleep.values()]
      .filter((s) => s.date >= startDate && s.date <= endDate)
      .sort((a, b) => a.startTime - b.startTime);
  }

  async getSpO2ByDateRange(startDate: string, endDate: string): Promise<Map<string, number[]>> {
    const map = new Map<string, number[]>();
    const rows = [...this.spo2.entries()]
      .filter(([, v]) => v.date >= startDate && v.date <= endDate)
      .sort(([a], [b]) => a - b);
    for (const [, v] of rows) {
      let arr = map.get(v.date);
      if (!arr) {
        arr = [];
        map.set(v.date, arr);
      }
      arr.push(v.value);
    }
    return map;
  }

  async getSpO2SamplesByTimestampRange(startTs: number, endTs: number): Promise<number[]> {
    return [...this.spo2.entries()]
      .filter(([ts]) => ts >= Math.floor(startTs) && ts <= Math.floor(endTs))
      .sort(([a], [b]) => a - b)
      .map(([, v]) => v.value);
  }

  async getSpO2SamplesWithTimestampsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<SpO2Sample[]> {
    return [...this.spo2.entries()]
      .filter(([, v]) => v.date >= startDate && v.date <= endDate)
      .sort(([a], [b]) => a - b)
      .map(([ts, v]) => ({ timestamp: ts, value: v.value }));
  }

  async getStressByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, StressSample[]>> {
    const map = new Map<string, StressSample[]>();
    const rows = [...this.stress.values()]
      .filter((r) => r.date >= startDate && r.date <= endDate)
      .sort((a, b) => a.sample.timestamp - b.sample.timestamp);
    for (const r of rows) {
      let arr = map.get(r.date);
      if (!arr) {
        arr = [];
        map.set(r.date, arr);
      }
      arr.push(r.sample);
    }
    return map;
  }

  async getStepsByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const v of this.steps.values()) {
      if (v.date >= startDate && v.date <= endDate) {
        map.set(v.date, (map.get(v.date) ?? 0) + v.steps);
      }
    }
    return map;
  }

  async getHourlyStepsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Array<{ ts: number; steps: number }>>> {
    const map = new Map<string, Array<{ ts: number; steps: number }>>();
    const entries = [...this.steps.entries()]
      .filter(([, v]) => v.date >= startDate && v.date <= endDate && v.steps > 0)
      .sort(([a], [b]) => a - b);
    for (const [ts, v] of entries) {
      let arr = map.get(v.date);
      if (!arr) {
        arr = [];
        map.set(v.date, arr);
      }
      arr.push({ ts, steps: v.steps });
    }
    return map;
  }

  async getActiveMinutesByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, number[]>> {
    const map = new Map<string, number[]>();
    for (const [ts, date] of [...this.activeMinutes.entries()].sort(([a], [b]) => a - b)) {
      if (date < startDate || date > endDate) continue;
      const arr = map.get(date) ?? [];
      arr.push(ts);
      map.set(date, arr);
    }
    return map;
  }

  async getHabitLogByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Record<string, boolean>>> {
    const map = new Map<string, Record<string, boolean>>();
    for (const [d, e] of [...this.habitLog.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (d >= startDate && d <= endDate) map.set(d, { ...e });
    }
    return map;
  }

  async saveActivityLabel(label: ActivityLabel): Promise<void> {
    this.activityLabels = this.activityLabels
      .filter((l) => !(l.startTime < label.endTime && l.endTime > label.startTime))
      .concat({ ...label })
      .sort((a, b) => a.startTime - b.startTime);
  }

  async getActivityLabelsByDateRange(startDate: string, endDate: string): Promise<ActivityLabel[]> {
    return this.activityLabels
      .filter((l) => l.date >= startDate && l.date <= endDate)
      .map((l) => ({ ...l }));
  }

  async getStandHoursByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const v of this.standHours.values()) {
      if (v.date >= startDate && v.date <= endDate) map.set(v.date, (map.get(v.date) ?? 0) + 1);
    }
    return map;
  }

  async getMinuteStepsByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Map<string, Array<{ ts: number; steps: number }>>> {
    return groupStepRowsByDate(
      [...this.minuteSteps.entries()]
        .filter(([, v]) => v.date >= startDate && v.date <= endDate && v.steps > 0)
        .sort(([a], [b]) => a - b)
        .map(([ts, v]) => ({ date: v.date, ts, steps: v.steps })),
    );
  }

  async saveHabitLog(date: string, entry: Record<string, boolean>): Promise<void> {
    this.habitLog.set(date, { ...entry });
  }

  async getSleepRatingsByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    return new Map(
      [...this.sleepRatings.entries()]
        .filter(([d]) => d >= startDate && d <= endDate)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  }

  async saveSleepRating(date: string, rating: number): Promise<void> {
    this.sleepRatings.set(date, rating);
  }

  async getRecoveryTuningByDateRange(startDate: string, endDate: string): Promise<RecoveryTuningRow[]> {
    return [...this.tunings.values()]
      .filter((r) => r.date >= startDate && r.date <= endDate)
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async saveRecoveryTuning(row: RecoveryTuningRow): Promise<void> {
    this.tunings.set(row.date, row);
  }

  async getStrengthSessionsByDateRange(startDate: string, endDate: string): Promise<StrengthSession[]> {
    return [...this.strength.values()]
      .filter((s) => s.date >= startDate && s.date <= endDate)
      .sort((a, b) => a.startTime - b.startTime);
  }

  async saveStrengthSession(session: StrengthSession, replaces: number | null): Promise<void> {
    if (replaces != null) this.strength.delete(replaces);
    this.strength.set(session.startTime, session);
  }

  async deleteStrengthSession(startTime: number): Promise<void> {
    this.strength.delete(startTime);
  }

  async getCaloriesByDateRange(startDate: string, endDate: string): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const v of this.calories.values()) {
      if (v.date >= startDate && v.date <= endDate) {
        map.set(v.date, (map.get(v.date) ?? 0) + v.calories);
      }
    }
    return map;
  }

  async getWorkoutsByDateRange(startDate: string, endDate: string): Promise<StoredWorkoutRow[]> {
    return [...this.workouts.values()]
      .filter((w) => w.date >= startDate && w.date <= endDate)
      .sort((a, b) => b.startTime - a.startTime);
  }
}

export function createDefaultHealthStore(): MobileHealthStore {
  return Capacitor.isNativePlatform()
    ? new CapacitorSqliteHealthStore()
    : new InMemoryHealthStore();
}
