import {
  CaloriesRecord,
  HeartRateSample,
  RestingHrSample,
  SleepSession,
  SpO2Sample,
  ActiveMinuteRecord,
  ActivityLabel,
  MinuteStepsRecord,
  StandHourRecord,
  StepsRecord,
  StrengthSession,
  StressSample,
  WorkoutRecord,
} from '../domain/types.js';
import { defaultSleepNeedMin } from '../domain/sleepNeed.js';

export const DEFAULT_USER_ID = 'default';

export const SUPPORTED_PROFILE_LANGUAGES = ['zh-TW', 'zh-CN', 'en'] as const;
export type ProfileLanguage = (typeof SUPPORTED_PROFILE_LANGUAGES)[number];

export const SUPPORTED_STRESS_SOURCES = ['autonomic', 'device'] as const;
export type StressSourcePreference = (typeof SUPPORTED_STRESS_SOURCES)[number];

/**
 * What heart rate zones are measured against: the reserve between resting and max heart rate, or
 * max heart rate alone (as many watches and gym machines do).
 */
export const SUPPORTED_HR_ZONE_METHODS = ['hrr', 'max'] as const;
export type HrZoneMethod = (typeof SUPPORTED_HR_ZONE_METHODS)[number];

/** A one-off wake time the user set for one morning (bedtime planner). */
export interface PlannedWake {
  /** Local date of the morning it applies to. */
  date: string;
  /** Minutes after local midnight, 0–1439. */
  min: number;
}

function normalizePlannedWake(v: unknown): PlannedWake | null | undefined {
  if (v === null) return null;
  if (!v || typeof v !== 'object') return undefined;
  const { date, min } = v as Record<string, unknown>;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  if (typeof min !== 'number' || !Number.isInteger(min) || min < 0 || min >= 1440) return undefined;
  return { date, min };
}

/** Built-in habits; their labels are translated by the app. */
export const BUILT_IN_HABIT_IDS = ['alcohol', 'late_meal', 'late_caffeine', 'screens_in_bed'] as const;
export const MAX_HABITS = 12;

/** One habit in the user's journal list. Built-in habits have `label: null`. */
export interface HabitDefinition {
  id: string;
  label: string | null;
}

export const DEFAULT_HABITS: HabitDefinition[] = BUILT_IN_HABIT_IDS.map((id) => ({ id, label: null }));

const HABIT_ID_RE = /^[a-z0-9_-]{1,32}$/;

/** Validates a habit list; `undefined` when it is not a valid list. */
export function normalizeHabitList(v: unknown): HabitDefinition[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_HABITS) return undefined;
  const out: HabitDefinition[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (!item || typeof item !== 'object') return undefined;
    const { id, label } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !HABIT_ID_RE.test(id) || seen.has(id)) return undefined;
    const builtIn = (BUILT_IN_HABIT_IDS as readonly string[]).includes(id);
    let cleanLabel: string | null = null;
    if (!builtIn) {
      if (typeof label !== 'string') return undefined;
      cleanLabel = label.trim().slice(0, 40);
      if (cleanLabel.length === 0) return undefined;
    }
    seen.add(id);
    out.push({ id, label: cleanLabel });
  }
  return out;
}

/** Phone notifications the user turned on (all off by default). */
export interface NotificationPrefs {
  recoveryReady: boolean;
  bedtime: boolean;
  strainTarget: boolean;
  warningSigns: boolean;
  /** Asks how the user feels, once a day. */
  sleepCheckIn: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  recoveryReady: false,
  bedtime: false,
  strainTarget: false,
  warningSigns: false,
  sleepCheckIn: false,
};

function normalizeNotificationPrefs(v: unknown, current: NotificationPrefs): NotificationPrefs | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const pick = (k: keyof NotificationPrefs) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : current[k]);
  return {
    recoveryReady: pick('recoveryReady'),
    bedtime: pick('bedtime'),
    strainTarget: pick('strainTarget'),
    warningSigns: pick('warningSigns'),
    sleepCheckIn: pick('sleepCheckIn'),
  };
}

/** Weekly plan targets. */
export interface WeeklyTargets {
  /** Cardio minutes per week on the WHO scale: moderate once, vigorous twice. */
  cardioMin: number;
  /** Average daily strain (%) to reach. */
  avgStrainPct: number;
  /** Largest acceptable bedtime spread (circular SD, minutes). */
  bedtimeSpreadMin: number;
}

export const DEFAULT_WEEKLY_TARGETS: WeeklyTargets = {
  cardioMin: 150,
  avgStrainPct: 35,
  bedtimeSpreadMin: 30,
};

function normalizeWeeklyTargets(v: unknown, current: WeeklyTargets): WeeklyTargets | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const num = (k: keyof WeeklyTargets, min: number, max: number) =>
    typeof o[k] === 'number' && Number.isFinite(o[k]) && (o[k] as number) >= min && (o[k] as number) <= max
      ? Math.round(o[k] as number)
      : current[k];
  return {
    cardioMin: num('cardioMin', 0, 1500),
    avgStrainPct: num('avgStrainPct', 0, 100),
    bedtimeSpreadMin: num('bedtimeSpreadMin', 5, 180),
  };
}

export interface UserProfileSettings {
  age: number;
  sex: 'male' | 'female' | 'other';
  customMaxHr: number | null;
  heightCm: number | null;
  weightKg: number | null;
  baseSleepNeedMin: number;
  /** True while `baseSleepNeedMin` is only the default for the user's age, not a goal they saved. */
  sleepNeedFromAge?: boolean;
  stepGoal: number;
  syncIntervalMinutes: number;
  language: ProfileLanguage;
  stressSource: StressSourcePreference;
  /** Heart rate zone method; absent = `hrr`. */
  hrZoneMethod?: HrZoneMethod;
  /** Wake time the user chose for one morning (bedtime planner); absent/null = usual wake time. */
  plannedWake?: PlannedWake | null;
  /** Habit journal list; absent = `DEFAULT_HABITS`. */
  habits?: HabitDefinition[];
  /** Phone notification switches; absent = all off. */
  notifications?: NotificationPrefs;
  /** Weekly plan targets; absent = `DEFAULT_WEEKLY_TARGETS`. */
  weeklyTargets?: WeeklyTargets;
}

export const DEFAULT_USER_PROFILE: UserProfileSettings = {
  age: 30,
  sex: 'male',
  customMaxHr: null,
  heightCm: null,
  weightKg: null,
  baseSleepNeedMin: defaultSleepNeedMin(30),
  sleepNeedFromAge: true,
  stepGoal: 8000,
  syncIntervalMinutes: 60,
  language: 'zh-TW',
  stressSource: 'autonomic',
};

/**
 * The sleep goal after a patch. A goal the user saved always stays as it is. Without one the goal
 * follows their age, also when the age changes later. A form that sends the whole profile back
 * repeats the default with `sleepNeedFromAge` set, which is not a choice.
 */
function sleepNeedPatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
  age: number,
): Pick<UserProfileSettings, 'baseSleepNeedMin' | 'sleepNeedFromAge'> {
  const sent = partial.baseSleepNeedMin;
  if (typeof sent === 'number' && sent >= 240 && sent <= 720) {
    const repeatsDefault = partial.sleepNeedFromAge === true && sent === current.baseSleepNeedMin;
    if (!repeatsDefault) return { baseSleepNeedMin: Math.round(sent) };
  }
  return current.sleepNeedFromAge
    ? { baseSleepNeedMin: defaultSleepNeedMin(age), sleepNeedFromAge: true }
    : { baseSleepNeedMin: current.baseSleepNeedMin };
}

/**
 * The profile as it is written to storage: a default sleep goal is left out, so that a stored goal
 * is always one the user saved.
 */
export function storedUserProfile(profile: UserProfileSettings): Partial<UserProfileSettings> {
  const { baseSleepNeedMin, sleepNeedFromAge, ...rest } = profile;
  return sleepNeedFromAge ? rest : { ...rest, baseSleepNeedMin };
}

export function normalizeUserProfilePatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): UserProfileSettings {
  const age =
    typeof partial.age === 'number' && partial.age >= 10 && partial.age <= 110
      ? Math.round(partial.age)
      : current.age;
  return {
    age,
    sex:
      partial.sex === 'male' || partial.sex === 'female' || partial.sex === 'other'
        ? partial.sex
        : current.sex,
    customMaxHr:
      partial.customMaxHr === null
        ? null
        : typeof partial.customMaxHr === 'number' &&
            partial.customMaxHr >= 120 &&
            partial.customMaxHr <= 230
          ? Math.round(partial.customMaxHr)
          : current.customMaxHr,
    heightCm:
      partial.heightCm === null
        ? null
        : typeof partial.heightCm === 'number' &&
            partial.heightCm >= 100 &&
            partial.heightCm <= 250
          ? Math.round(partial.heightCm)
          : current.heightCm,
    weightKg:
      partial.weightKg === null
        ? null
        : typeof partial.weightKg === 'number' &&
            partial.weightKg >= 30 &&
            partial.weightKg <= 250
          ? Math.round(partial.weightKg * 10) / 10
          : current.weightKg,
    ...sleepNeedPatch(current, partial, age),
    stepGoal:
      typeof partial.stepGoal === 'number' &&
      partial.stepGoal >= 1000 &&
      partial.stepGoal <= 50000
        ? Math.round(partial.stepGoal)
        : current.stepGoal,
    syncIntervalMinutes:
      typeof partial.syncIntervalMinutes === 'number' &&
      partial.syncIntervalMinutes >= 0 &&
      partial.syncIntervalMinutes <= 1440
        ? Math.round(partial.syncIntervalMinutes)
        : current.syncIntervalMinutes,
    language:
      partial.language === 'zh-TW' || partial.language === 'zh-CN' || partial.language === 'en'
        ? partial.language
        : current.language,
    stressSource:
      partial.stressSource === 'autonomic' || partial.stressSource === 'device'
        ? partial.stressSource
        : current.stressSource,
    ...hrZoneMethodPatch(current, partial),
    ...plannedWakePatch(current, partial),
    ...habitsPatch(current, partial),
    ...notificationsPatch(current, partial),
    ...weeklyTargetsPatch(current, partial),
  };
}

function hrZoneMethodPatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): { hrZoneMethod?: HrZoneMethod } {
  const next = partial.hrZoneMethod;
  const value =
    next != null && SUPPORTED_HR_ZONE_METHODS.includes(next) ? next : current.hrZoneMethod;
  return value !== undefined ? { hrZoneMethod: value } : {};
}

function notificationsPatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): { notifications?: NotificationPrefs } {
  const next = Object.prototype.hasOwnProperty.call(partial, 'notifications')
    ? normalizeNotificationPrefs(partial.notifications, current.notifications ?? DEFAULT_NOTIFICATION_PREFS)
    : undefined;
  const value = next ?? current.notifications;
  return value !== undefined ? { notifications: value } : {};
}

function plannedWakePatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): { plannedWake?: PlannedWake | null } {
  const next = Object.prototype.hasOwnProperty.call(partial, 'plannedWake')
    ? normalizePlannedWake(partial.plannedWake)
    : undefined;
  const value = next !== undefined ? next : current.plannedWake;
  return value !== undefined ? { plannedWake: value } : {};
}

function habitsPatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): { habits?: HabitDefinition[] } {
  const next = Object.prototype.hasOwnProperty.call(partial, 'habits')
    ? normalizeHabitList(partial.habits)
    : undefined;
  const value = next ?? current.habits;
  return value !== undefined ? { habits: value } : {};
}

function weeklyTargetsPatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): { weeklyTargets?: WeeklyTargets } {
  const next = Object.prototype.hasOwnProperty.call(partial, 'weeklyTargets')
    ? normalizeWeeklyTargets(partial.weeklyTargets, current.weeklyTargets ?? DEFAULT_WEEKLY_TARGETS)
    : undefined;
  const value = next ?? current.weeklyTargets;
  return value !== undefined ? { weeklyTargets: value } : {};
}

export interface StoredSleepRow
  extends Omit<SleepSession, 'inBedStart' | 'inBedEnd' | 'tzIn15Min'> {
  date: string;
  /**
   * Resting HR for this session (bpm) from the lowest steady 15-minute stretch of sleeping heart
   * rate, filled in by the store after sync (see `calculateSleepRestingHr`). `null` = not yet
   * calculated, `0` = not available for this session.
   */
  restHr?: number | null;
}

/** What was learned about the user's recovery, as in force from `date` (see `recoveryTuning.ts`). */
export interface RecoveryTuningRow {
  date: string;
  /** Points added to Recovery. */
  offset: number;
  /** Factor on the points taken off for lost sleep. */
  lossScale: number;
  /** False while it is only being tried out; the score then ignores it. */
  active: boolean;
  /** The user started over on this day: earlier answers no longer count. */
  reset: boolean;
}

/** `recovery_tuning` as SQLite returns it. */
export interface RecoveryTuningDbRow {
  date: string;
  score_offset: number;
  loss_scale: number;
  active: number;
  reset: number;
}

export function recoveryTuningFromDb(r: RecoveryTuningDbRow): RecoveryTuningRow {
  return {
    date: r.date,
    offset: Number(r.score_offset),
    lossScale: Number(r.loss_scale),
    active: Number(r.active) === 1,
    reset: Number(r.reset) === 1,
  };
}

export interface StoredWorkoutRow extends WorkoutRecord {
  date: string;
}

export interface SyncStatusInfo {
  lastSyncAt: number | null;
  lastSyncStatus: 'idle' | 'syncing' | 'ok' | 'error';
  lastSyncError: string | null;
  /** Unix timestamp (seconds) of the last sync attempt (used for failure retry backoff). */
  lastAttemptAt?: number | null;
  /** Number of consecutive failed sync attempts since the last success. */
  consecutiveFailures?: number;
  /** True when the last failure was MiAuthExpiredError (pauses automatic retries until re-login). */
  authExpired?: boolean;
  /** Sanitized public Xiaomi wearable model slug (e.g. `miwear.watch.q66gln`), never SN/MAC/DID. */
  deviceModel?: string | null;
  lastCounts: {
    heartRate: number;
    restingHr: number;
    sleep: number;
    spo2: number;
    steps: number;
    calories?: number;
    workouts?: number;
    stress?: number;
  } | null;
}

export const EMPTY_SYNC_STATUS: SyncStatusInfo = {
  lastSyncAt: null,
  lastSyncStatus: 'idle',
  lastSyncError: null,
  lastCounts: null,
};

export interface SyncResult {
  heartRate: number;
  restingHr: number;
  sleep: number;
  spo2: number;
  steps: number;
  calories: number;
  workouts: number;
  stress?: number;
  hrvSessionsFound: number;
}

export function createEmptySyncResult(): SyncResult {
  return {
    heartRate: 0,
    restingHr: 0,
    sleep: 0,
    spo2: 0,
    steps: 0,
    calories: 0,
    workouts: 0,
    stress: 0,
    hrvSessionsFound: 0,
  };
}

export interface ParsedSyncBatch {
  heartRate: HeartRateSample[];
  restingHr: RestingHrSample[];
  sleep: SleepSession[];
  spo2: SpO2Sample[];
  steps: StepsRecord[];
  /** Per-minute steps from the same source the hourly `steps` totals were taken from. */
  minuteSteps?: MinuteStepsRecord[];
  /** Minutes Xiaomi rated as active (`intensity`). */
  activeMinutes?: ActiveMinuteRecord[];
  /** Hours with standing and movement (`valid_stand`). */
  standHours?: StandHourRecord[];
  calories: CaloriesRecord[];
  workouts: WorkoutRecord[];
  stress?: StressSample[];
  deviceModel?: string | null;
  failedStreams?: Array<{ name: string; error: string }>;
}

/** One date's heart rate, small enough to load for months (see `effortFromSummary`). */
export interface DayHrSummary {
  date: string;
  /** Minutes the band was reading: the gaps between readings, each counted as at most 15 minutes. */
  wornMin: number;
  /** Minutes at each heart rate, cut up as `forEachHrSlice` does. */
  minutesByBpm: Array<[bpm: number, minutes: number]>;
  /** Rated strength sessions with the heart rate during each. Readers leave this out. */
  lifts?: Array<{
    session: Pick<StrengthSession, 'startTime' | 'endTime' | 'effort'>;
    minutesByBpm: Array<[bpm: number, minutes: number]>;
  }>;
}

export interface PulseDataReader {
  getUserProfile(userId?: string): UserProfileSettings;
  getSleepSessionsByDateRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): StoredSleepRow[];
  getRestingHrRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number>;
  getHeartRateByDateRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, HeartRateSample[]>;
  /**
   * Optional: heart rate summed up per date, oldest first, only dates with readings. Readers
   * without it are asked for the raw readings instead.
   */
  getDayHrSummaryByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): DayHrSummary[];
  getSpO2ByDateRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number[]>;
  getSpO2SamplesByTimestampRange(
    startTs: number,
    endTs: number,
    userId?: string,
  ): number[];
  /** Optional batched timestamped SpO2 query used by dashboard/trends to eliminate N+1 lookups. */
  getSpO2SamplesWithTimestampsByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): SpO2Sample[];
  /** Optional daytime stress samples keyed by YYYY-MM-DD. */
  getStressByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, StressSample[]>;
  getStepsByDateRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number>;
  /** Optional hourly step buckets keyed by YYYY-MM-DD (used for HR + Steps timeline overlay). */
  getHourlyStepsByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, Array<{ ts: number; steps: number }>>;
  /**
   * Optional per-minute steps keyed by YYYY-MM-DD, `ts` = minute start (epoch seconds), sorted by
   * `ts`, only minutes with steps. Readers without minute data omit it and callers fall back to
   * `getHourlyStepsByDateRange`.
   */
  getMinuteStepsByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, Array<{ ts: number; steps: number }>>;
  /**
   * Optional: Xiaomi-rated active minutes per date (`ts` = minute start, sorted). Readers
   * without the data omit it.
   */
  getActiveMinutesByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number[]>;
  /**
   * Optional: the user's choices (confirm, type, dismiss) for detected activities whose
   * `date` is in range. Readers without it show every detection unconfirmed.
   */
  getActivityLabelsByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): ActivityLabel[];
  /** Optional: number of hours with standing and movement per date. */
  getStandHoursByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number>;
  /**
   * Optional: habit journal entries per date (the day the habits happened), each a map of habit
   * id → done. Dates without an entry were not logged.
   */
  getHabitLogByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, Record<string, boolean>>;
  /** Optional: strength sessions the user logged, oldest first. */
  getStrengthSessionsByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): StrengthSession[];
  /** Optional: what was learned from the user's answers, one row per day it was worked out. */
  getRecoveryTuningByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): RecoveryTuningRow[];
  /** Optional: how the user said they felt on each date (1–5). Unanswered dates are absent. */
  getSleepRatingsByDateRange?(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number>;
  getCaloriesByDateRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): Map<string, number>;
  getWorkoutsByDateRange(
    startDate: string,
    endDate: string,
    userId?: string,
  ): StoredWorkoutRow[];
}

type AsyncifyMethod<T> = T extends (...args: infer A) => infer R
  ? (...args: A) => Promise<R>
  : T;

/** Async mirror of `PulseDataReader` (used by on-device Capacitor SQLite storage). */
export type AsyncPulseDataReader = {
  [K in keyof PulseDataReader]: AsyncifyMethod<PulseDataReader[K]>;
};
