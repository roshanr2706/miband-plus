/**
 * Pure physiological domain types shared across ingestion (`miclient`), storage (`storage`),
 * analytics (`analytics`), and UI contracts (`contracts`).
 *
 * Kept intentionally free of Xiaomi transport or storage implementation details so
 * `analytics` and `storage` never need to depend on cloud-client protocol types.
 */

export interface HeartRateSample {
  timestamp: number;
  bpm: number;
  source?: string;
  /** Recorded UTC offset in minutes when reported by wearable/cloud (e.g. 480 for UTC+8, -480 for UTC-8). */
  tzOffsetMin?: number | null;
}

export interface RestingHrSample {
  timestamp: number;
  date: string;
  bpm: number;
  tzOffsetMin?: number | null;
}

export interface SleepStage {
  startTime: number;
  endTime: number;
  /** 2 = light, 3 = deep, 4 = REM, 5 = awake */
  stage: number;
}

export interface SleepSession {
  startTime: number;
  endTime: number;
  inBedStart: number;
  inBedEnd: number;
  /** Explicit bed-entry timestamp (`bed_timestamp`) when reported by the band; null when absent. */
  inBedStartTs?: number | null;
  /** Explicit out-of-bed timestamp (`out_bed_timestamp`) when reported by the band; null when absent. */
  inBedEndTs?: number | null;
  durationMin: number;
  deepMin: number;
  lightMin: number;
  remMin: number;
  awakeMin: number;
  efficiency: number;
  stages: SleepStage[];
  avgHrvMs: number | null;
  minHrvMs: number | null;
  maxHrvMs: number | null;
  hrvAnalysisTimeSec: number | null;
  avgHr: number | null;
  /** Overnight average respiratory rate (breaths/min) when reported by the band. */
  breathRate?: number | null;
  /** Overnight breathing quality score (1–100) when reported by the band. */
  breathQuality?: number | null;
  tzIn15Min: number | null;
  /** Normalized UTC offset in minutes (e.g. 480 for UTC+8, -480 for UTC-8). */
  tzOffsetMin?: number | null;
}

export interface SpO2Sample {
  timestamp: number;
  value: number;
  tzOffsetMin?: number | null;
}

export interface StressSample {
  timestamp: number;
  /** Daytime stress score (1–100). */
  value: number;
  source?: string;
  tzOffsetMin?: number | null;
}

export interface StepsRecord {
  timestamp: number;
  steps: number;
  tzOffsetMin?: number | null;
}

/**
 * Steps counted in one minute. Xiaomi bands report steps per minute (only minutes with steps are
 * sent); `StepsRecord` keeps the hourly sum, this keeps the minute itself.
 */
/**
 * One minute that Xiaomi rated as active (Mi Fitness `intensity` stream, one entry per active
 * minute). On a Xiaomi Smart Band 10 every minute at 100+ steps/min was in it.
 */
export interface ActiveMinuteRecord {
  /** Start of the minute, epoch seconds (multiple of 60). */
  timestamp: number;
  tzOffsetMin?: number | null;
}

/**
 * One hour in which the wearer stood up and moved (Mi Fitness `valid_stand` stream, at most one
 * entry per hour).
 */
export interface StandHourRecord {
  startTime: number;
  endTime: number;
  tzOffsetMin?: number | null;
}

/** Types a user can pick for an automatically detected activity. */
export type DetectedActivityKind = 'walking' | 'running' | 'cycling' | 'cardio' | 'other';

/** One set: repetitions, and the weight (`null` = bodyweight). */
export interface StrengthSet {
  reps: number;
  kg: number | null;
}

export interface StrengthExercise {
  /** A built-in id from `STRENGTH_EXERCISES`, or `custom:<name>`. */
  id: string;
  /** The user's own name and main muscle; both `null` for built-in exercises. */
  label: string | null;
  muscle: string | null;
  sets: StrengthSet[];
}

/** One strength session the user logged. */
export interface StrengthSession {
  startTime: number;
  endTime: number;
  /** Local date of `startTime`. */
  date: string;
  /** How hard the whole session felt, 1 (very easy) to 10 (max effort); `null` = not rated. */
  effort: number | null;
  exercises: StrengthExercise[];
}

/** A user's choice for one automatically detected activity, stored by its time span. */
export interface ActivityLabel {
  startTime: number;
  endTime: number;
  /** Local date of `startTime`. */
  date: string;
  /** Chosen type; `null` = confirmed with the guessed type. */
  kind: DetectedActivityKind | null;
  dismissed: boolean;
  /** How hard it felt, 1 (very easy) to 10 (max effort); `null` = not rated. */
  effort?: number | null;
  /** The user's own note on the activity; `null` = none. */
  note?: string | null;
}

export interface MinuteStepsRecord {
  /** Start of the minute, epoch seconds (multiple of 60). */
  timestamp: number;
  steps: number;
  tzOffsetMin?: number | null;
}

export interface CaloriesRecord {
  timestamp: number;
  calories: number;
  tzOffsetMin?: number | null;
}

export interface WorkoutHrZonesSec {
  warmup: number;
  fatBurn: number;
  aerobic: number;
  anaerobic: number;
  extreme: number;
}

export interface WorkoutRecord {
  startTime: number;
  endTime: number;
  sportKey: string;
  category: string;
  sportType: number | null;
  durationSec: number;
  distanceM: number | null;
  calories: number | null;
  avgHr: number | null;
  maxHr: number | null;
  minHr: number | null;
  avgPaceSecPerKm: number | null;
  maxSpeedKmh: number | null;
  steps: number | null;
  avgCadence: number | null;
  zonesSec: WorkoutHrZonesSec;
  /** Cumulative elevation ascent in meters (`rise_height`) when reported by band/GPS. */
  elevationGainM?: number | null;
  /** Cumulative elevation descent in meters (`fall_height`) when reported by band/GPS. */
  elevationLossM?: number | null;
  /** Aerobic training effect (0.0–5.0) when reported by band. */
  aerobicEffect?: number | null;
  /** Anaerobic training effect (0.0–5.0) when reported by band. */
  anaerobicEffect?: number | null;
  /** Band-suggested recovery time in hours (`recover_time` / `recovery_time`). */
  recoveryTimeHours?: number | null;
  /** Average stride length in centimeters (`avg_stride`, normalized from cm or m). */
  avgStrideCm?: number | null;
  /** Average ground contact time in milliseconds (`avg_ground_contact_time`). */
  avgGroundContactMs?: number | null;
  /** Normalized UTC offset in minutes when reported by wearable/cloud. */
  tzOffsetMin?: number | null;
}

export interface TimeInterval {
  start: number;
  end: number;
}
