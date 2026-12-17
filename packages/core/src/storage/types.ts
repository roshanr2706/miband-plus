import {
  CaloriesRecord,
  HeartRateSample,
  RestingHrSample,
  SleepSession,
  SpO2Sample,
  StepsRecord,
  StressSample,
  WorkoutRecord,
} from '../domain/types.js';

export const DEFAULT_USER_ID = 'default';

export const SUPPORTED_PROFILE_LANGUAGES = ['zh-TW', 'zh-CN', 'en'] as const;
export type ProfileLanguage = (typeof SUPPORTED_PROFILE_LANGUAGES)[number];

export const SUPPORTED_STRESS_SOURCES = ['autonomic', 'device'] as const;
export type StressSourcePreference = (typeof SUPPORTED_STRESS_SOURCES)[number];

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

/** Phone notifications the user turned on (all off by default). */
export interface NotificationPrefs {
  recoveryReady: boolean;
  bedtime: boolean;
  strainTarget: boolean;
  warningSigns: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  recoveryReady: false,
  bedtime: false,
  strainTarget: false,
  warningSigns: false,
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
  };
}

export interface UserProfileSettings {
  age: number;
  sex: 'male' | 'female' | 'other';
  customMaxHr: number | null;
  heightCm: number | null;
  weightKg: number | null;
  baseSleepNeedMin: number;
  stepGoal: number;
  syncIntervalMinutes: number;
  language: ProfileLanguage;
  stressSource: StressSourcePreference;
  /** Wake time the user chose for one morning (bedtime planner); absent/null = usual wake time. */
  plannedWake?: PlannedWake | null;
  /** Phone notification switches; absent = all off. */
  notifications?: NotificationPrefs;
}

export const DEFAULT_USER_PROFILE: UserProfileSettings = {
  age: 30,
  sex: 'male',
  customMaxHr: null,
  heightCm: null,
  weightKg: null,
  baseSleepNeedMin: 450,
  stepGoal: 8000,
  syncIntervalMinutes: 60,
  language: 'zh-TW',
  stressSource: 'autonomic',
};

export function normalizeUserProfilePatch(
  current: UserProfileSettings,
  partial: Partial<UserProfileSettings>,
): UserProfileSettings {
  return {
    age:
      typeof partial.age === 'number' && partial.age >= 10 && partial.age <= 110
        ? Math.round(partial.age)
        : current.age,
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
    baseSleepNeedMin:
      typeof partial.baseSleepNeedMin === 'number' &&
      partial.baseSleepNeedMin >= 240 &&
      partial.baseSleepNeedMin <= 720
        ? Math.round(partial.baseSleepNeedMin)
        : current.baseSleepNeedMin,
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
    ...plannedWakePatch(current, partial),
    ...notificationsPatch(current, partial),
  };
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

export interface StoredSleepRow
  extends Omit<SleepSession, 'inBedStart' | 'inBedEnd' | 'tzIn15Min'> {
  date: string;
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
  calories: CaloriesRecord[];
  workouts: WorkoutRecord[];
  stress?: StressSample[];
  deviceModel?: string | null;
  failedStreams?: Array<{ name: string; error: string }>;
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
