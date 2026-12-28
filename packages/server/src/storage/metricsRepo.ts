import { DatabaseSync } from 'node:sqlite';
import {
  type ActiveMinuteRecord,
  type ActivityLabel,
  isActivityKind,
  buildMetricUpsertSpecs,
  buildPackedHrSql,
  type CaloriesRecord,
  type DayHrSummary,
  DEFAULT_USER_ID,
  encodeActiveMinuteParams,
  encodeCaloriesParams,
  encodeHeartRateParams,
  encodeMinuteStepsParams,
  encodeRestingHrParams,
  encodeSleepParams,
  encodeSpO2Params,
  encodeStandHourParams,
  encodeStepsParams,
  encodeStressParams,
  encodeWorkoutParams,
  type HeartRateSample,
  mapSleepRow,
  mapWorkoutRow,
  resolveSleepRestHrForStorage,
  type MiCredentials,
  type MinuteStepsRecord,
  type RawPackedHrRow,
  type RawSleepSqlRow,
  type RawWorkoutSqlRow,
  type RestingHrSample,
  type SleepSession,
  type SpO2Sample,
  type StandHourRecord,
  type StepsRecord,
  type StoredSleepRow,
  type StoredWorkoutRow,
  type StressSample,
  summarizeDayHr,
  type SyncStatusInfo,
  unpackHrRows,
  type WorkoutRecord,
  type RecoveryTuningDbRow,
  recoveryTuningFromDb,
  type RecoveryTuningRow,
  type StrengthSession,
  type StrengthSessionDbRow,
  strengthSessionFromDb,
} from '@miband-pulse/core';
import type { CredentialsRepository } from './credentialsRepo.js';
import type { KvRepository } from './kvRepo.js';

const SERVER_UPSERTS = buildMetricUpsertSpecs(true);
const PACKED_HR_SQL = buildPackedHrSql({ multiUser: true });

const METRIC_TABLES = [
  'heart_rate_samples',
  'resting_hr_daily',
  'sleep_sessions',
  'spo2_samples',
  'stress_samples',
  'steps_hourly',
  'steps_minute',
  'active_minutes',
  'stand_hours',
  'activity_labels',
  'calories_hourly',
  'workouts',
  'habit_log',
  'sleep_rating',
  'recovery_tuning',
  'strength_sessions',
] as const;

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

export class MetricsRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly kv: KvRepository,
    private readonly creds: CredentialsRepository,
    private readonly onMutate: (userId: string) => void,
  ) {}

  getLatestHeartRateTimestamp(userId = DEFAULT_USER_ID): number | null {
    const row = this.db
      .prepare('SELECT MAX(ts) AS max_ts FROM heart_rate_samples WHERE user_id = ?')
      .get(userId) as { max_ts: number | null } | undefined;
    return row?.max_ts != null ? Number(row.max_ts) : null;
  }

  private upsertTableInTx<T>(
    sql: string,
    items: readonly T[],
    userId: string,
    encode: (item: T) => unknown[],
  ): void {
    if (items.length === 0) return;
    const stmt = this.db.prepare(sql);
    for (const item of items) {
      const params = encode(item) as Array<string | number | null>;
      stmt.run(userId, ...params);
    }
  }

  upsertHeartRateSamples(
    samples: HeartRateSample[],
    timeZone: string,
    userId = DEFAULT_USER_ID,
  ): number {
    if (samples.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.heartRate.singleRowSql, samples, userId, (s) =>
        encodeHeartRateParams(s, timeZone),
      );
    });
    this.onMutate(userId);
    return samples.length;
  }

  upsertRestingHr(samples: RestingHrSample[], userId = DEFAULT_USER_ID): number {
    if (samples.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.restingHr.singleRowSql, samples, userId, (s) =>
        encodeRestingHrParams(s),
      );
    });
    this.onMutate(userId);
    return samples.length;
  }

  upsertSleepSessions(
    sessions: SleepSession[],
    timeZone: string,
    userId = DEFAULT_USER_ID,
  ): number {
    if (sessions.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.sleep.singleRowSql, sessions, userId, (s) =>
        encodeSleepParams(s, timeZone),
      );
    });
    this.onMutate(userId);
    return sessions.length;
  }

  upsertSpO2(samples: SpO2Sample[], timeZone: string, userId = DEFAULT_USER_ID): number {
    if (samples.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.spo2.singleRowSql, samples, userId, (s) =>
        encodeSpO2Params(s, timeZone),
      );
    });
    this.onMutate(userId);
    return samples.length;
  }

  upsertStressSamples(
    samples: StressSample[],
    timeZone: string,
    userId = DEFAULT_USER_ID,
  ): number {
    if (samples.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.stress.singleRowSql, samples, userId, (s) =>
        encodeStressParams(s, timeZone),
      );
    });
    this.onMutate(userId);
    return samples.length;
  }

  upsertSteps(records: StepsRecord[], timeZone: string, userId = DEFAULT_USER_ID): number {
    if (records.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.steps.singleRowSql, records, userId, (r) =>
        encodeStepsParams(r, timeZone),
      );
    });
    this.onMutate(userId);
    return records.length;
  }

  upsertWorkouts(records: WorkoutRecord[], timeZone: string, userId = DEFAULT_USER_ID): number {
    if (records.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.workouts.singleRowSql, records, userId, (w) =>
        encodeWorkoutParams(w, timeZone),
      );
    });
    this.onMutate(userId);
    return records.length;
  }

  upsertCalories(records: CaloriesRecord[], timeZone: string, userId = DEFAULT_USER_ID): number {
    if (records.length === 0) return 0;
    this.kv.runInTransaction(() => {
      this.upsertTableInTx(SERVER_UPSERTS.calories.singleRowSql, records, userId, (r) =>
        encodeCaloriesParams(r, timeZone),
      );
    });
    this.onMutate(userId);
    return records.length;
  }

  /**
   * Atomically persists a full synced metric batch + sync status (+ optional refreshed
   * credentials) in a single SQLite transaction so crashes/SIGTERM never leave partial data.
   */
  commitSyncBatch(
    batch: {
      heartRate: HeartRateSample[];
      restingHr: RestingHrSample[];
      sleep: SleepSession[];
      spo2: SpO2Sample[];
      stress?: StressSample[];
      steps: StepsRecord[];
      minuteSteps?: MinuteStepsRecord[];
      activeMinutes?: ActiveMinuteRecord[];
      standHours?: StandHourRecord[];
      calories: CaloriesRecord[];
      workouts: WorkoutRecord[];
    },
    timeZone: string,
    userId: string,
    doneStatus: SyncStatusInfo,
    updatedCreds?: MiCredentials,
  ): void {
    this.kv.runInTransaction(() => {
      if (updatedCreds) {
        this.creds.saveMiCredentialsInTx(updatedCreds, userId);
      }
      this.upsertTableInTx(SERVER_UPSERTS.heartRate.singleRowSql, batch.heartRate, userId, (s) =>
        encodeHeartRateParams(s, timeZone),
      );
      this.upsertTableInTx(SERVER_UPSERTS.restingHr.singleRowSql, batch.restingHr, userId, (s) =>
        encodeRestingHrParams(s),
      );
      this.upsertTableInTx(SERVER_UPSERTS.sleep.singleRowSql, batch.sleep, userId, (s) =>
        encodeSleepParams(s, timeZone),
      );
      this.upsertTableInTx(SERVER_UPSERTS.spo2.singleRowSql, batch.spo2, userId, (s) =>
        encodeSpO2Params(s, timeZone),
      );
      this.upsertTableInTx(
        SERVER_UPSERTS.stress.singleRowSql,
        batch.stress ?? [],
        userId,
        (s) => encodeStressParams(s, timeZone),
      );
      this.upsertTableInTx(SERVER_UPSERTS.steps.singleRowSql, batch.steps, userId, (r) =>
        encodeStepsParams(r, timeZone),
      );
      this.upsertTableInTx(
        SERVER_UPSERTS.minuteSteps.singleRowSql,
        batch.minuteSteps ?? [],
        userId,
        (r) => encodeMinuteStepsParams(r, timeZone),
      );
      this.upsertTableInTx(
        SERVER_UPSERTS.activeMinutes.singleRowSql,
        batch.activeMinutes ?? [],
        userId,
        (r) => encodeActiveMinuteParams(r, timeZone),
      );
      this.upsertTableInTx(
        SERVER_UPSERTS.standHours.singleRowSql,
        batch.standHours ?? [],
        userId,
        (r) => encodeStandHourParams(r, timeZone),
      );
      this.upsertTableInTx(SERVER_UPSERTS.calories.singleRowSql, batch.calories, userId, (r) =>
        encodeCaloriesParams(r, timeZone),
      );
      this.upsertTableInTx(SERVER_UPSERTS.workouts.singleRowSql, batch.workouts, userId, (w) =>
        encodeWorkoutParams(w, timeZone),
      );
      this.fillSleepRestHrInTx(userId, Math.floor(Date.now() / 1000));
      this.kv.setUserKv(userId, 'sync_status', JSON.stringify(doneStatus));
    });
    this.onMutate(userId);
  }

  /**
   * Fills `sleep_sessions.rest_hr` for sessions that have none yet, from the stored heart rate
   * inside each session (see `resolveSleepRestHrForStorage`). Sessions whose heart rate may still
   * be syncing stay `NULL` and are retried on the next sync. Returns the number of rows updated.
   */
  fillSleepRestHr(userId = DEFAULT_USER_ID, nowSec = Math.floor(Date.now() / 1000)): number {
    let updated = 0;
    this.kv.runInTransaction(() => {
      updated = this.fillSleepRestHrInTx(userId, nowSec);
    });
    if (updated > 0) this.onMutate(userId);
    return updated;
  }

  private fillSleepRestHrInTx(userId: string, nowSec: number): number {
    const pending = this.db
      .prepare('SELECT start_ts, end_ts FROM sleep_sessions WHERE user_id = ? AND rest_hr IS NULL')
      .all(userId) as Array<{ start_ts: number; end_ts: number }>;
    if (pending.length === 0) return 0;
    const hrStmt = this.db.prepare(
      'SELECT ts, bpm FROM heart_rate_samples WHERE user_id = ? AND ts >= ? AND ts < ? ORDER BY ts ASC',
    );
    const updateStmt = this.db.prepare(
      'UPDATE sleep_sessions SET rest_hr = ? WHERE user_id = ? AND start_ts = ?',
    );
    let updated = 0;
    for (const row of pending) {
      const hr = (
        hrStmt.all(userId, row.start_ts, row.end_ts) as Array<{ ts: number; bpm: number }>
      ).map((r) => ({ timestamp: Number(r.ts), bpm: Number(r.bpm) }));
      const value = resolveSleepRestHrForStorage(hr, row.start_ts, row.end_ts, nowSec);
      if (value == null) continue;
      updateStmt.run(value, userId, row.start_ts);
      updated++;
    }
    return updated;
  }

  /**
   * Deletes all stored physiological metrics for `userId` (used when connecting a different
   * Xiaomi account so two people's telemetry never mix). Preserves user account & profile.
   */
  clearHealthMetrics(userId = DEFAULT_USER_ID): void {
    this.kv.runInTransaction(() => {
      for (const table of METRIC_TABLES) {
        this.db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
      }
    });
    this.onMutate(userId);
  }

  /**
   * Prunes physiological metric rows older than `cutoffDate` (`YYYY-MM-DD`, exclusive) for `userId`.
   */
  pruneOldMetrics(cutoffDate: string, userId = DEFAULT_USER_ID): number {
    let totalChanges = 0;
    this.kv.runInTransaction(() => {
      for (const table of METRIC_TABLES) {
        const res = this.db
          .prepare(`DELETE FROM ${table} WHERE user_id = ? AND date < ?`)
          .run(userId, cutoffDate);
        totalChanges += Number(res.changes ?? 0);
      }
    });
    if (totalChanges > 0) {
      this.onMutate(userId);
    }
    return totalChanges;
  }

  // --- Read Queries ---

  getHeartRateByDate(date: string, userId = DEFAULT_USER_ID): HeartRateSample[] {
    const rows = this.db
      .prepare(
        'SELECT ts, bpm, source FROM heart_rate_samples WHERE user_id = ? AND date = ? ORDER BY ts ASC',
      )
      .all(userId, date) as Array<{ ts: number; bpm: number; source: string }>;
    return rows.map((r) => ({ timestamp: r.ts, bpm: r.bpm, source: r.source }));
  }

  getHeartRateByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, HeartRateSample[]> {
    const rows = this.db
      .prepare(PACKED_HR_SQL)
      .all(userId, startDate, endDate) as unknown as RawPackedHrRow[];
    return unpackHrRows(rows);
  }

  /** Heart rate summed up per date, only dates with a usable reading. */
  getDayHrSummaryByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): DayHrSummary[] {
    return [...this.getHeartRateByDateRange(startDate, endDate, userId)]
      .map(([date, samples]) => summarizeDayHr(date, samples))
      .filter((day) => day.minutesByBpm.length > 0);
  }

  getRestingHrRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number> {
    const rows = this.db
      .prepare(
        'SELECT date, bpm FROM resting_hr_daily WHERE user_id = ? AND date >= ? AND date <= ?',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; bpm: number }>;
    const map = new Map<string, number>();
    for (const r of rows) map.set(r.date, r.bpm);
    return map;
  }

  getSleepSessionsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): StoredSleepRow[] {
    const rows = this.db
      .prepare(
        `SELECT start_ts, end_ts, date, duration_min, deep_min, light_min, rem_min, awake_min,
                efficiency, stages_json, avg_hrv, min_hrv, max_hrv, hrv_ts, avg_hr,
                in_bed_start_ts, in_bed_end_ts, breath_rate, breath_quality, tz_offset_min, rest_hr
         FROM sleep_sessions WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, start_ts ASC`,
      )
      .all(userId, startDate, endDate) as unknown as RawSleepSqlRow[];
    return rows.map(mapSleepRow);
  }

  getSpO2ByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number[]> {
    const rows = this.db
      .prepare(
        'SELECT date, value FROM spo2_samples WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; value: number }>;
    const map = new Map<string, number[]>();
    for (const r of rows) {
      let arr = map.get(r.date);
      if (!arr) {
        arr = [];
        map.set(r.date, arr);
      }
      arr.push(r.value);
    }
    return map;
  }

  getStressByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, StressSample[]> {
    const rows = this.db
      .prepare(
        'SELECT ts, date, value, source FROM stress_samples WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{
      ts: number;
      date: string;
      value: number;
      source: string;
    }>;
    const map = new Map<string, StressSample[]>();
    for (const r of rows) {
      let arr = map.get(r.date);
      if (!arr) {
        arr = [];
        map.set(r.date, arr);
      }
      arr.push({ timestamp: r.ts, value: r.value, source: r.source });
    }
    return map;
  }

  getStepsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number> {
    const rows = this.db
      .prepare(
        'SELECT date, SUM(steps) as total FROM steps_hourly WHERE user_id = ? AND date >= ? AND date <= ? GROUP BY date',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; total: number }>;
    const map = new Map<string, number>();
    for (const r of rows) map.set(r.date, Number(r.total ?? 0));
    return map;
  }

  getHourlyStepsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, Array<{ ts: number; steps: number }>> {
    const rows = this.db
      .prepare(
        'SELECT date, ts, steps FROM steps_hourly WHERE user_id = ? AND date >= ? AND date <= ? AND steps > 0 ORDER BY date ASC, ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; ts: number; steps: number }>;
    return groupStepRowsByDate(rows);
  }

  /** User choices for detected activities whose date is in range. */
  getActivityLabelsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): ActivityLabel[] {
    const rows = this.db
      .prepare(
        'SELECT start_ts, end_ts, date, kind, dismissed, effort, note FROM activity_labels WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY start_ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{
      start_ts: number;
      end_ts: number;
      date: string;
      kind: string | null;
      dismissed: number;
      effort: number | null;
      note: string | null;
    }>;
    return rows.map((r) => ({
      startTime: Number(r.start_ts),
      endTime: Number(r.end_ts),
      date: r.date,
      kind: isActivityKind(r.kind) ? r.kind : null,
      dismissed: Number(r.dismissed) === 1,
      effort: r.effort == null ? null : Number(r.effort),
      note: r.note ?? null,
    }));
  }

  /**
   * Saves a choice for a detected activity. Labels overlapping it are replaced, so a span that
   * shifted after a later sync keeps a single label.
   */
  saveActivityLabel(label: ActivityLabel, userId = DEFAULT_USER_ID): void {
    this.kv.runInTransaction(() => {
      this.db
        .prepare('DELETE FROM activity_labels WHERE user_id = ? AND start_ts < ? AND end_ts > ?')
        .run(userId, label.endTime, label.startTime);
      this.db
        .prepare(
          'INSERT OR REPLACE INTO activity_labels (user_id, start_ts, end_ts, date, kind, dismissed, effort, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          userId,
          label.startTime,
          label.endTime,
          label.date,
          label.kind,
          label.dismissed ? 1 : 0,
          label.effort ?? null,
          label.note ?? null,
        );
    });
    this.onMutate(userId);
  }

  /** Xiaomi-rated active minutes keyed by date (`ts` = minute start, sorted). */
  getActiveMinutesByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number[]> {
    const rows = this.db
      .prepare(
        'SELECT date, ts FROM active_minutes WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; ts: number }>;
    const map = new Map<string, number[]>();
    for (const r of rows) {
      const arr = map.get(r.date) ?? [];
      arr.push(Number(r.ts));
      map.set(r.date, arr);
    }
    return map;
  }

  /** Number of hours with standing and movement per date. */
  getStandHoursByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number> {
    const rows = this.db
      .prepare(
        'SELECT date, COUNT(*) AS n FROM stand_hours WHERE user_id = ? AND date >= ? AND date <= ? GROUP BY date',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; n: number }>;
    return new Map(rows.map((r) => [r.date, Number(r.n)]));
  }

  /** Per-minute steps keyed by date, `ts` = minute start, sorted, only minutes with steps. */
  getMinuteStepsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, Array<{ ts: number; steps: number }>> {
    const rows = this.db
      .prepare(
        'SELECT date, ts, steps FROM steps_minute WHERE user_id = ? AND date >= ? AND date <= ? AND steps > 0 ORDER BY date ASC, ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; ts: number; steps: number }>;
    return groupStepRowsByDate(rows);
  }

  getWorkoutsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): StoredWorkoutRow[] {
    const rows = this.db
      .prepare(
        `SELECT start_ts, end_ts, date, sport_key, category, sport_type,
                duration_sec, distance_m, calories, avg_hr, max_hr, min_hr,
                avg_pace, max_speed, steps, avg_cadence, zones_json,
                elevation_gain_m, elevation_loss_m, aerobic_effect, anaerobic_effect,
                recovery_time_hours, avg_stride_cm, avg_ground_contact_ms, tz_offset_min
         FROM workouts
         WHERE user_id = ? AND date >= ? AND date <= ?
         ORDER BY date DESC, start_ts DESC`,
      )
      .all(userId, startDate, endDate) as unknown as RawWorkoutSqlRow[];
    return rows.map(mapWorkoutRow);
  }

  getSpO2SamplesByTimestampRange(
    startTs: number,
    endTs: number,
    userId = DEFAULT_USER_ID,
  ): number[] {
    const rows = this.db
      .prepare(
        'SELECT value FROM spo2_samples WHERE user_id = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC',
      )
      .all(userId, Math.floor(startTs), Math.floor(endTs)) as Array<{ value: number }>;
    return rows.map((r) => r.value);
  }

  getSpO2SamplesWithTimestampsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): SpO2Sample[] {
    const rows = this.db
      .prepare(
        'SELECT ts, value FROM spo2_samples WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, ts ASC',
      )
      .all(userId, startDate, endDate) as Array<{ ts: number; value: number }>;
    const samples = rows.map((r) => ({ timestamp: r.ts, value: r.value }));
    // Ensure monotonic timestamp order even across rare timezone offset changes
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].timestamp < samples[i - 1].timestamp) {
        samples.sort((a, b) => a.timestamp - b.timestamp);
        break;
      }
    }
    return samples;
  }

  getCaloriesByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number> {
    const rows = this.db
      .prepare(
        'SELECT date, SUM(calories) as total FROM calories_hourly WHERE user_id = ? AND date >= ? AND date <= ? GROUP BY date',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; total: number }>;
    const map = new Map<string, number>();
    for (const r of rows) map.set(r.date, Number(r.total ?? 0));
    return map;
  }

  getHabitLogByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, Record<string, boolean>> {
    const rows = this.db
      .prepare(
        'SELECT date, habit_id, done FROM habit_log WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; habit_id: string; done: number }>;
    const map = new Map<string, Record<string, boolean>>();
    for (const r of rows) {
      let entry = map.get(r.date);
      if (!entry) {
        entry = {};
        map.set(r.date, entry);
      }
      entry[r.habit_id] = Number(r.done) === 1;
    }
    return map;
  }

  /** Replaces the journal entry for `date` (every habit marked done or not). */
  saveHabitLog(date: string, entry: Record<string, boolean>, userId = DEFAULT_USER_ID): void {
    this.kv.runInTransaction(() => {
      this.db.prepare('DELETE FROM habit_log WHERE user_id = ? AND date = ?').run(userId, date);
      const insert = this.db.prepare(
        'INSERT INTO habit_log (user_id, date, habit_id, done) VALUES (?, ?, ?, ?)',
      );
      for (const [id, done] of Object.entries(entry)) insert.run(userId, date, id, done ? 1 : 0);
    });
    this.onMutate(userId);
  }

  getSleepRatingsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): Map<string, number> {
    const rows = this.db
      .prepare(
        'SELECT date, rating FROM sleep_rating WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC',
      )
      .all(userId, startDate, endDate) as Array<{ date: string; rating: number }>;
    return new Map(rows.map((r) => [r.date, Number(r.rating)]));
  }

  /** Saves how the user felt on `date`, replacing an earlier answer. */
  saveSleepRating(date: string, rating: number, userId = DEFAULT_USER_ID): void {
    this.db
      .prepare(
        `INSERT INTO sleep_rating (user_id, date, rating) VALUES (?, ?, ?)
         ON CONFLICT(user_id, date) DO UPDATE SET rating = excluded.rating`,
      )
      .run(userId, date, rating);
    this.onMutate(userId);
  }

  getStrengthSessionsByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): StrengthSession[] {
    const rows = this.db
      .prepare(
        `SELECT start_ts, end_ts, date, effort, exercises_json FROM strength_sessions
         WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY start_ts ASC`,
      )
      .all(userId, startDate, endDate) as unknown as StrengthSessionDbRow[];
    return rows.map(strengthSessionFromDb);
  }

  /** Saves a session; `replaces` is the start time it had before an edit. */
  saveStrengthSession(s: StrengthSession, replaces: number | null, userId = DEFAULT_USER_ID): void {
    this.kv.runInTransaction(() => {
      this.db
        .prepare('DELETE FROM strength_sessions WHERE user_id = ? AND start_ts IN (?, ?)')
        .run(userId, s.startTime, replaces ?? s.startTime);
      this.db
        .prepare(
          `INSERT INTO strength_sessions (user_id, start_ts, end_ts, date, effort, exercises_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(userId, s.startTime, s.endTime, s.date, s.effort, JSON.stringify(s.exercises));
    });
    this.onMutate(userId);
  }

  deleteStrengthSession(startTime: number, userId = DEFAULT_USER_ID): void {
    this.db
      .prepare('DELETE FROM strength_sessions WHERE user_id = ? AND start_ts = ?')
      .run(userId, startTime);
    this.onMutate(userId);
  }

  getRecoveryTuningByDateRange(
    startDate: string,
    endDate: string,
    userId = DEFAULT_USER_ID,
  ): RecoveryTuningRow[] {
    const rows = this.db
      .prepare(
        `SELECT date, score_offset, loss_scale, active, reset FROM recovery_tuning
         WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date ASC`,
      )
      .all(userId, startDate, endDate) as unknown as RecoveryTuningDbRow[];
    return rows.map(recoveryTuningFromDb);
  }

  saveRecoveryTuning(row: RecoveryTuningRow, userId = DEFAULT_USER_ID): void {
    this.db
      .prepare(
        `INSERT INTO recovery_tuning (user_id, date, score_offset, loss_scale, active, reset)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date) DO UPDATE SET score_offset = excluded.score_offset,
           loss_scale = excluded.loss_scale, active = excluded.active, reset = excluded.reset`,
      )
      .run(userId, row.date, row.offset, row.lossScale, row.active ? 1 : 0, row.reset ? 1 : 0);
    this.onMutate(userId);
  }
}
