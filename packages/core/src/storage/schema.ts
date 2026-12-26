/**
 * Unified SQLite schema version and DDL/migration builder shared by Server (multi-user)
 * and Mobile (standalone single-user).
 *
 * Android SQLCipher contract:
 *  - Every array element is a single SQL statement ending with `;` so Mobile can safely
 *    join them with `\n` (`;\n`-delimited splitting in `UtilsSQLite.getStatementsArray()`).
 *  - Row-returning PRAGMAs (`PRAGMA table_info`, `journal_mode`, `busy_timeout`) are NEVER
 *    included here because Android requires `conn.query()` instead of `conn.execute()`.
 */
// v7: adds `steps_minute` (per-minute steps).
// v8: adds `active_minutes` (Xiaomi `intensity`) and `stand_hours` (Xiaomi `valid_stand`).
// v9: adds `sleep_sessions.rest_hr` (resting HR from sleeping heart rate).
// v10: adds `activity_labels` (user choices for automatically detected activities).
// v11: adds `habit_log` (habit journal).
// v12: adds `activity_labels.effort` and `activity_labels.note` (how hard it felt, own note).
// v13: adds `sleep_rating` (how the user says they feel each day, 1–5).
// v14: adds `recovery_tuning` (what was learned from those answers, one row per day).
// v15: adds `strength_sessions` (exercises, sets and effort the user logged).
export const SCHEMA_VERSION = 15;

export const SLEEP_COLUMN_ADDITIONS: ReadonlyArray<readonly [column: string, sqlType: string]> = [
  ['in_bed_start_ts', 'INTEGER'],
  ['in_bed_end_ts', 'INTEGER'],
  ['breath_rate', 'REAL'],
  ['breath_quality', 'INTEGER'],
  ['tz_offset_min', 'INTEGER'],
  ['rest_hr', 'INTEGER'],
];

export const WORKOUT_COLUMN_ADDITIONS: ReadonlyArray<readonly [column: string, sqlType: string]> = [
  ['elevation_gain_m', 'REAL'],
  ['elevation_loss_m', 'REAL'],
  ['aerobic_effect', 'REAL'],
  ['anaerobic_effect', 'REAL'],
  ['recovery_time_hours', 'INTEGER'],
  ['avg_stride_cm', 'INTEGER'],
  ['avg_ground_contact_ms', 'INTEGER'],
  ['tz_offset_min', 'INTEGER'],
];

export const ACTIVITY_LABEL_COLUMN_ADDITIONS: ReadonlyArray<
  readonly [column: string, sqlType: string]
> = [
  ['effort', 'INTEGER'],
  ['note', 'TEXT'],
];

export interface MetricSchemaOptions {
  /** When true (Server), prefixes primary keys & indexes with `user_id` and adds FK cascade. */
  multiUser: boolean;
}

export function buildMetricSchemaStatements(options: MetricSchemaOptions): readonly string[] {
  const { multiUser } = options;
  const uidCol = multiUser ? "    user_id TEXT NOT NULL DEFAULT 'default',\n" : '';
  const fk = multiUser ? ',\n    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE' : '';
  const pk = (cols: string) =>
    multiUser ? `PRIMARY KEY (user_id, ${cols})` : `PRIMARY KEY (${cols})`;
  const idx = (standaloneName: string, multiName: string, table: string, cols: string) =>
    multiUser
      ? `CREATE INDEX IF NOT EXISTS ${multiName} ON ${table}(user_id, ${cols});`
      : `CREATE INDEX IF NOT EXISTS ${standaloneName} ON ${table}(${cols});`;

  const stmts: string[] = [];
  if (!multiUser) {
    stmts.push(`CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`);
  }

  stmts.push(
    `CREATE TABLE IF NOT EXISTS heart_rate_samples (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    bpm INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'heart_rate',
    ${pk('ts')}${fk}
  );`,
    idx('idx_hr_date_ts', 'idx_hr_user_date_ts', 'heart_rate_samples', 'date, ts'),
    `CREATE TABLE IF NOT EXISTS resting_hr_daily (
${uidCol}    date TEXT NOT NULL,
    ts INTEGER NOT NULL,
    bpm INTEGER NOT NULL,
    ${pk('date')}${fk}
  );`,
    `CREATE TABLE IF NOT EXISTS sleep_sessions (
${uidCol}    start_ts INTEGER NOT NULL,
    end_ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    duration_min INTEGER NOT NULL,
    deep_min INTEGER NOT NULL,
    light_min INTEGER NOT NULL,
    rem_min INTEGER NOT NULL,
    awake_min INTEGER NOT NULL,
    efficiency INTEGER NOT NULL,
    stages_json TEXT NOT NULL,
    avg_hrv REAL,
    min_hrv REAL,
    max_hrv REAL,
    hrv_ts INTEGER,
    avg_hr INTEGER,
    in_bed_start_ts INTEGER,
    in_bed_end_ts INTEGER,
    breath_rate REAL,
    breath_quality INTEGER,
    tz_offset_min INTEGER,
    rest_hr INTEGER,
    ${pk('start_ts')}${fk}
  );`,
    idx('idx_sleep_date_ts', 'idx_sleep_user_date_ts', 'sleep_sessions', 'date, start_ts'),
    `CREATE TABLE IF NOT EXISTS spo2_samples (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    value INTEGER NOT NULL,
    ${pk('ts')}${fk}
  );`,
    idx('idx_spo2_date_ts', 'idx_spo2_user_date_ts', 'spo2_samples', 'date, ts'),
    `CREATE TABLE IF NOT EXISTS stress_samples (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    value INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'stress',
    ${pk('ts')}${fk}
  );`,
    idx('idx_stress_date_ts', 'idx_stress_user_date_ts', 'stress_samples', 'date, ts'),
    `CREATE TABLE IF NOT EXISTS steps_hourly (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    steps INTEGER NOT NULL,
    ${pk('ts')}${fk}
  );`,
    idx('idx_steps_date_ts_val', 'idx_steps_user_date_ts_val', 'steps_hourly', 'date, ts, steps'),
    `CREATE TABLE IF NOT EXISTS steps_minute (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    steps INTEGER NOT NULL,
    ${pk('ts')}${fk}
  );`,
    idx('idx_steps_minute_date_ts', 'idx_steps_minute_user_date_ts', 'steps_minute', 'date, ts'),
    `CREATE TABLE IF NOT EXISTS active_minutes (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    ${pk('ts')}${fk}
  );`,
    idx('idx_active_min_date_ts', 'idx_active_min_user_date_ts', 'active_minutes', 'date, ts'),
    `CREATE TABLE IF NOT EXISTS stand_hours (
${uidCol}    start_ts INTEGER NOT NULL,
    end_ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    ${pk('start_ts')}${fk}
  );`,
    idx('idx_stand_date_ts', 'idx_stand_user_date_ts', 'stand_hours', 'date, start_ts'),
    `CREATE TABLE IF NOT EXISTS activity_labels (
${uidCol}    start_ts INTEGER NOT NULL,
    end_ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    kind TEXT,
    dismissed INTEGER NOT NULL DEFAULT 0,
    effort INTEGER,
    note TEXT,
    ${pk('start_ts')}${fk}
  );`,
    idx('idx_activity_labels_date', 'idx_activity_labels_user_date', 'activity_labels', 'date, start_ts'),
    `CREATE TABLE IF NOT EXISTS habit_log (
${uidCol}    date TEXT NOT NULL,
    habit_id TEXT NOT NULL,
    done INTEGER NOT NULL,
    ${pk('date, habit_id')}${fk}
  );`,
    `CREATE TABLE IF NOT EXISTS sleep_rating (
${uidCol}    date TEXT NOT NULL,
    rating INTEGER NOT NULL,
    ${pk('date')}${fk}
  );`,
    `CREATE TABLE IF NOT EXISTS recovery_tuning (
${uidCol}    date TEXT NOT NULL,
    score_offset REAL NOT NULL,
    loss_scale REAL NOT NULL,
    active INTEGER NOT NULL,
    reset INTEGER NOT NULL,
    ${pk('date')}${fk}
  );`,
    `CREATE TABLE IF NOT EXISTS strength_sessions (
${uidCol}    start_ts INTEGER NOT NULL,
    end_ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    effort INTEGER,
    exercises_json TEXT NOT NULL,
    ${pk('start_ts')}${fk}
  );`,
    idx('idx_strength_date_ts', 'idx_strength_user_date_ts', 'strength_sessions', 'date, start_ts'),
    `CREATE TABLE IF NOT EXISTS calories_hourly (
${uidCol}    ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    calories INTEGER NOT NULL,
    ${pk('ts')}${fk}
  );`,
    idx('idx_calories_date_val', 'idx_calories_user_date_val', 'calories_hourly', 'date, calories'),
    `CREATE TABLE IF NOT EXISTS workouts (
${uidCol}    start_ts INTEGER NOT NULL,
    end_ts INTEGER NOT NULL,
    date TEXT NOT NULL,
    sport_key TEXT NOT NULL,
    category TEXT NOT NULL,
    sport_type INTEGER,
    duration_sec INTEGER NOT NULL,
    distance_m REAL,
    calories REAL,
    avg_hr INTEGER,
    max_hr INTEGER,
    min_hr INTEGER,
    avg_pace REAL,
    max_speed REAL,
    steps INTEGER,
    avg_cadence INTEGER,
    zones_json TEXT NOT NULL,
    elevation_gain_m REAL,
    elevation_loss_m REAL,
    aerobic_effect REAL,
    anaerobic_effect REAL,
    recovery_time_hours INTEGER,
    avg_stride_cm INTEGER,
    avg_ground_contact_ms INTEGER,
    tz_offset_min INTEGER,
    ${pk('start_ts, sport_key')}${fk}
  );`,
    idx('idx_workouts_date_ts', 'idx_workouts_user_date_ts', 'workouts', 'date, start_ts'),
  );

  return stmts;
}

export function buildLegacyDropIndexStatements(options: MetricSchemaOptions): readonly string[] {
  if (options.multiUser) {
    return [
      'DROP INDEX IF EXISTS idx_steps_user_date;',
      'DROP INDEX IF EXISTS idx_steps_user_date_val;',
      'DROP INDEX IF EXISTS idx_calories_user_date;',
      'DROP INDEX IF EXISTS idx_hr_user_date;',
      'DROP INDEX IF EXISTS idx_sleep_user_date;',
      'DROP INDEX IF EXISTS idx_spo2_user_date;',
      'DROP INDEX IF EXISTS idx_workouts_user_date;',
    ];
  }
  return [
    'DROP INDEX IF EXISTS idx_hr_date;',
    'DROP INDEX IF EXISTS idx_sleep_date;',
    'DROP INDEX IF EXISTS idx_spo2_date;',
    'DROP INDEX IF EXISTS idx_workouts_date;',
    'DROP INDEX IF EXISTS idx_steps_date;',
    'DROP INDEX IF EXISTS idx_steps_date_val;',
    'DROP INDEX IF EXISTS idx_calories_date;',
  ];
}

/**
 * Standalone SQLite DDL statements shared for on-device mobile storage.
 * Mirrors the server schema without multi-user password tables (credentials live in Keychain/Keystore).
 */
export const STANDALONE_SQLITE_SCHEMA_STATEMENTS: readonly string[] = buildMetricSchemaStatements({
  multiUser: false,
});
