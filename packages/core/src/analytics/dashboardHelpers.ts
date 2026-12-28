import type {
  ActivityLabel,
  HeartRateSample,
  SleepStage,
  SpO2Sample,
  StrengthSession,
  StressSample,
} from '../domain/types.js';
import type {
  RecoveryTuningRow,
  DayHrSummary,
  StoredSleepRow,
  StoredWorkoutRow,
  UserProfileSettings,
} from '../storage/types.js';
import { isValidTzOffsetMin, shiftIsoDate } from '../time/index.js';
import {
  applyActivityLabels,
  type DetectedActivity,
  detectActivities,
} from './activityDetect.js';
import type { ShortBursts, WalkingHrTrend } from './dailyLife.js';
import { calculateWorkoutZones, type WorkoutZones } from './hrZones.js';
import type { BedtimePlan } from './bedtimePlanner.js';
import type { PeriodComparisonResult } from './comparison.js';
import type { DailySummary } from './dailySummary.js';
import { calculateHrEnergy, type MovementData, type SleepInterval } from './energy.js';
import { type CardioFitnessResult, evaluateWorkoutVo2Detailed } from './fitness.js';
import type { FitnessTrend } from './fitnessTrend.js';
import type { HealthMonitorResult } from './healthMonitor.js';
import {
  computeStats,
  type HrvStatusResult,
  MIN_STD_RHR_BPM,
  type RecoveryResult,
} from './recovery.js';
import {
  calculateSleepRegularity,
  clipOverlappingDurationMin,
  groupSleepEpisodes,
  isScheduleSleep,
  type SleepAnalysisResult,
  type SleepRegularityResult,
} from './sleep.js';
import { estimateMaxHr, type RunningStrain, type StrainResult } from './strain.js';
import type { StressAnalysisResult, StressHrvCorrelation, StressSource } from './stress.js';
import type { TargetStrainGuidance, TrainingLoadSummary } from './trainingLoad.js';
import type { DailyTimezoneEntry, TravelStatusResult } from './travel.js';
import { median, round1 } from './stats.js';

export type CaloriesSource = 'heart_rate' | 'device' | 'none';

export interface WorkoutSummary extends StoredWorkoutRow {
  spo2Avg: number | null;
  spo2Min: number | null;
  spo2Max: number | null;
  vo2MaxEstimate: number | null;
  /** The VO2 max comes from a walk under 30 and is shown as rough. */
  vo2RoughEstimate?: boolean;
  vo2ExcludedByElevation?: boolean;
  /** Zone times by the user's own limits; `null` = too few readings, use Xiaomi's `zonesSec`. */
  hrZones?: WorkoutZones | null;
}

export interface DailyOverview {
  date: string;
  recovery: RecoveryResult;
  healthMonitor: HealthMonitorResult;
  travelStatus: TravelStatusResult;
  /** The calendar day's own effort (training load is built from this). */
  strain: StrainResult;
  /** How strained the body is now: `strain` plus what sleep has not cleared (see `createCarryover`). */
  runningStrain: RunningStrain;
  sleep: SleepAnalysisResult;
  /** Tonight's recommended bedtime; only when the date is today in the user's time zone. */
  bedtimePlan?: BedtimePlan | null;
  /** Rule-based plain-words summary of the day. */
  summary?: DailySummary;
  stress: StressAnalysisResult;
  targetStrain: TargetStrainGuidance;
  trainingLoad: TrainingLoadSummary;
  cardioFitness: CardioFitnessResult;
  workouts: WorkoutSummary[];
  /**
   * Exercise found in heart rate but not logged (see `detectActivities`), with the user's
   * choices applied; dismissed ones are left out.
   */
  detectedActivities?: DatedDetectedActivity[];
  /** Brief vigorous minutes in daily life; `null` without per-minute steps. */
  shortBursts?: ShortBursts | null;
  /** True when the user has any synced workout in the recent 60-day baseline window. */
  hasRecentWorkouts: boolean;
  /** Number of synced workouts in the rolling 7-day window ending on `date`. */
  recentWorkouts7d: number;
  /** True when any sleep session in the recent 60-day baseline window includes overnight HRV. */
  hasRecentHrv: boolean;
  hrvMs: number | null;
  hrvRange: { min: number; max: number } | null;
  restingHrBpm: number | null;
  /**
   * The newest resting HR from the 60 days before `date`, with its own date, when `date` has none
   * (no sleep, or the band was off). Null when `date` has its own value or there is nothing earlier.
   */
  lastRestingHr?: { bpm: number; date: string } | null;
  /**
   * When the band last recorded anything (Unix seconds): the newest heart-rate reading or end of
   * sleep. Only when the date is today in the user's time zone, and null when nothing is loaded.
   */
  lastBandDataAt?: number | null;
  spo2Avg: number | null;
  steps: number;
  /**
   * Minutes Xiaomi rated as active today, its 7-day total (today and the 6 days before) and
   * hours with standing and movement today. `null` when the band or reader does not provide
   * them (no entries at all in the 7-day window), so bands without these streams show nothing
   * rather than 0.
   */
  activeMinutes?: number | null;
  activeMinutes7d?: number | null;
  standHours?: number | null;
  activeCalories: number;
  caloriesSource: CaloriesSource;
  bmrCalories: number | null;
  /** Resting plus active burn plus about 10 % for digesting food (`totalBurnKcal`). */
  totalCalories: number | null;
  stepGoal: number;
  sleepStages: SleepStage[];
  sleepWindow: { startTime: number; endTime: number } | null;
  /** How the user said they feel (1–5), or null when they have not. */
  sleepRating: number | null;
  /** What the app has learned from those answers so far (see `recoveryTuning.ts`). */
  learning?: {
    answers: number;
    needed: number;
    active: boolean;
    offset: number;
    lossScale: number;
  };
  heartRateSeries: Array<{ ts: number; bpm: number }>;
  hourlyStepsSeries?: Array<{ ts: number; steps: number }>;
  stressSeries: Array<{ ts: number; value: number }>;
}

export interface TrendPoint {
  date: string;
  recoveryScore: number | null;
  recoveryZone: RecoveryResult['zone'];
  /** Recovery before the user's answer and before anything learned, and its points for lost sleep. */
  recoveryBase?: number | null;
  recoveryLossPoints?: number;
  /** Calm daytime heart rate: the 20th percentile while awake. Null with under 4 hours of it. */
  dayRestingHrBpm?: number | null;
  /**
   * False when the date has no heart rate at all (band off or not synced), so its strain of 0 is
   * missing data and not a rest day.
   */
  hasHrData?: boolean;
  /** False when the band was on too briefly to know the day's load (see `wornLoadDays`). */
  worn?: boolean;
  /** Minutes of heart rate (see `DayHrSummary.wornMin`). */
  wornMin?: number;
  /** The calendar day's own effort. */
  strainPct: number;
  strainIndex: number;
  /** Same values as `DailyOverview.runningStrain` for this date. */
  runningStrainPct: number;
  runningStrainIndex: number;
  rawTrimp: number;
  /** Vigorous minutes (60 % HRR and up), counted once. */
  aerobicMin: number;
  /** Cardio minutes on the WHO scale (see `whoCardioMinutes`), for the weekly goal and body age. */
  cardioMin: number;
  sleepScore: number | null;
  sleepDurationMin: number;
  hrvMs: number | null;
  restingHrBpm: number | null;
  /** Where `restingHrBpm` came from; values from two sources are not compared. */
  restingHrSource?: RestingHrSource | null;
  spo2Avg: number | null;
  stressAvg: number | null;
  highStressMin: number;
  steps: number;
  /** Same values as `DailyOverview.activeMinutes` / `activeMinutes7d` / `standHours` for this date. */
  activeMinutes?: number | null;
  activeMinutes7d?: number | null;
  standHours?: number | null;
  activeCalories: number;
  /** Same value as `DailyOverview.totalCalories` for this date. */
  totalCalories?: number | null;
}

export interface TrendsResponse {
  days: number;
  /**
   * True when any night in the loaded range (period plus its 60-day baselines) has overnight
   * HRV. False for bands that do not record HRV; the UI then hides HRV charts.
   */
  hasHrv?: boolean;
  hrvBaselineMean: number | null;
  hrvBaselineStd: number | null;
  hrvStatus?: HrvStatusResult | null;
  rhrBaselineMean: number | null;
  rhrBaselineStd: number | null;
  trainingLoad: TrainingLoadSummary;
  cardioFitness: CardioFitnessResult;
  avgActiveCalories: number | null;
  bmrCalories: number | null;
  /** Total burn for a day with `avgActiveCalories`; null without height and weight. */
  avgTotalCalories?: number | null;
  avgStress: number | null;
  /** Active signal engine behind rendered stress points (`autonomic`, `device`, or `none`). */
  stressSource?: StressSource;
  stressHrvCorrelation: StressHrvCorrelation | null;
  periodComparison: PeriodComparisonResult;
  workouts: WorkoutSummary[];
  /** Heart rate at the usual walking pace (`null`: no per-minute steps, or too little walking). */
  walkingHr?: WalkingHrTrend | null;
  /** VO2 max and running efficiency by day; null with fewer than two days to compare. */
  fitnessTrend?: FitnessTrend | null;
  /** Detected activities on the dates in `points`, oldest first. */
  detectedActivities?: DatedDetectedActivity[];
  points: TrendPoint[];
}

export interface DailySnapshot {
  effectiveDate: string;
  timeZone: string;
  todayInTz: string;
  nowHourInTz: number;
  profile: UserProfileSettings;
  sleepRows: StoredSleepRow[];
  sleepByDate: Map<string, StoredSleepRow[]>;
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>;
  rhrMap: Map<string, number>;
  hrByDate: Map<string, HeartRateSample[]>;
  /** Heart rate summed up per date, further back than `hrByDate` (see `createLoadHistory`). */
  hrSummaries: Map<string, DayHrSummary>;
  spo2Map: Map<string, number[]>;
  overnightSpo2Vals: number[];
  /** SpO2 readings during the main sleep of each earlier night a baseline needs. */
  baselineOvernightSpo2ByDate?: Map<string, number[]>;
  todayStressSamples: StressSample[];
  stepsMap: Map<string, number>;
  todayHourlySteps: Array<{ ts: number; steps: number }>;
  /** Per-minute steps for the day, when the reader stores them (see `getMinuteStepsByDateRange`). */
  todayMinuteSteps?: Array<{ ts: number; steps: number }>;
  /** Active minutes / stand hours for [date - 6, date]; `undefined` when the reader has none. */
  activeMinutesByDate?: Map<string, number[]>;
  standHoursByDate?: Map<string, number>;
  /** How the user said they felt each day (1–5), for the dates a recovery can come from. */
  sleepRatings?: Map<string, number>;
  strengthSessions?: StrengthSession[];
  recoveryTunings?: RecoveryTuningRow[];
  /** User choices for detected activities dated yesterday or today. */
  activityLabels?: ActivityLabel[];
  caloriesMap: Map<string, number>;
  allRecentWorkouts: StoredWorkoutRow[];
  /** `allRecentWorkouts` plus the rest of the year searched for an observed max HR. */
  carryWorkouts?: StoredWorkoutRow[];
  todayWorkouts: WorkoutSummary[];
}

export interface TrendsSnapshot {
  clampedDays: number;
  /** IANA zone for local bedtime/wake times (sleep consistency). */
  timeZone: string;
  endDate: string;
  todayInTz: string;
  nowHourInTz: number;
  evalDates: string[];
  profile: UserProfileSettings;
  sleepByDate: Map<string, StoredSleepRow[]>;
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>;
  rhrMap: Map<string, number>;
  hrByDate: Map<string, HeartRateSample[]>;
  /** Heart rate summed up per date, further back than `hrByDate` (see `createLoadHistory`). */
  hrSummaries: Map<string, DayHrSummary>;
  spo2Map: Map<string, number[]>;
  overnightSpo2ByDate: Map<string, number[]>;
  stressByDate: Map<string, StressSample[]>;
  stepsMap: Map<string, number>;
  hourlyStepsByDate?: Map<string, Array<{ ts: number; steps: number }>>;
  minuteStepsByDate?: Map<string, Array<{ ts: number; steps: number }>>;
  activeMinutesByDate?: Map<string, number[]>;
  standHoursByDate?: Map<string, number>;
  /** How the user said they felt each day (1–5). */
  sleepRatings?: Map<string, number>;
  strengthSessions?: StrengthSession[];
  recoveryTunings?: RecoveryTuningRow[];
  activityLabels?: ActivityLabel[];
  caloriesMap: Map<string, number>;
  allWorkouts: StoredWorkoutRow[];
  rangeWorkouts: WorkoutSummary[];
}

export { dedupeStoredWorkouts as dedupeWorkoutRows } from '../domain/dedupe.js';

/**
 * True when `date` is today in the user's time zone, it is before 20:00 there, and the day's heart
 * rate spans less than 16 hours (or has fewer than 2 samples). Strain and energy for such a day
 * are still filling in, so the UI labels them as partial. Past days are never partial.
 */
export function isPartialDayForHr(
  date: string,
  todayInTz: string,
  hrSamples: HeartRateSample[],
  nowHourInTz: number,
): boolean {
  if (date !== todayInTz) return false;
  if (nowHourInTz < 20) {
    if (hrSamples.length < 2) return true;
    let minTs = hrSamples[0].timestamp;
    let maxTs = hrSamples[0].timestamp;
    for (const s of hrSamples) {
      if (s.timestamp < minTs) minTs = s.timestamp;
      if (s.timestamp > maxTs) maxTs = s.timestamp;
    }
    return maxTs - minTs < 16 * 3600;
  }
  return false;
}

/**
 * The day's main sleep: the longest episode (split-night sessions merged by
 * `groupSleepEpisodes`), however short. Returns null when no sleep was recorded.
 */
export function getPrimaryOvernightEpisode(sessions: StoredSleepRow[]): StoredSleepRow[] | null {
  const episodes = groupSleepEpisodes(sessions);
  const overnight = episodes
    .map((ep) => ({ ep, totalMin: clipOverlappingDurationMin(ep) }))
    .filter((x) => x.totalMin > 0)
    .sort((a, b) => b.totalMin - a.totalMin);
  return overnight[0]?.ep ?? null;
}

/**
 * `getPrimaryOvernightEpisode` for every date in `sleepByDate`; dates without sleep are left out.
 */
export function buildPrimaryOvernightMap(
  sleepByDate: Map<string, StoredSleepRow[]>,
): Map<string, StoredSleepRow[]> {
  const map = new Map<string, StoredSleepRow[]>();
  for (const [date, rows] of sleepByDate.entries()) {
    const primary = getPrimaryOvernightEpisode(rows);
    if (primary) {
      map.set(date, primary);
    }
  }
  return map;
}

/**
 * Share of the day's longest sleep from which another one is a main sleep too (app's own choice).
 * Some people sleep in two near-equal parts, and which one is longer changes from day to day.
 */
const NEAR_EQUAL_SLEEP_SHARE = 0.75;

const scheduleEpisodesCache = new WeakMap<StoredSleepRow[], StoredSleepRow[][]>();

/**
 * The day's main sleeps in time order, for clock times only: those of 3 hours or more that are at
 * least 75 % as long as the longest. Usually one, none on a day with only a nap. Bedtime is read
 * from the first and the time someone gets up for the day from the last. Duration, stages and
 * vitals use `getPrimaryOvernightEpisode`.
 */
export function getScheduleEpisodes(sessions: StoredSleepRow[]): StoredSleepRow[][] {
  let result = scheduleEpisodesCache.get(sessions);
  if (!result) {
    const longest = getPrimaryOvernightEpisode(sessions);
    const minMin = longest ? NEAR_EQUAL_SLEEP_SHARE * clipOverlappingDurationMin(longest) : 0;
    result = groupSleepEpisodes(sessions)
      .filter((ep) => isScheduleSleep(ep) && clipOverlappingDurationMin(ep) >= minMin)
      .sort((a, b) => getEpisodeWindow(a).startTime - getEpisodeWindow(b).startTime);
    scheduleEpisodesCache.set(sessions, result);
  }
  return result;
}

/** One night's times for `calculateSleepRegularity`; null on a day without a main sleep. */
export function getScheduleNight(
  date: string,
  sessions: StoredSleepRow[],
): { date: string; startTime: number; endTime: number; tzOffsetMin: number | null } | null {
  const ep = getScheduleEpisodes(sessions)[0];
  return ep ? { date, ...getEpisodeWindow(ep), tzOffsetMin: extractEpisodeTzOffsetMin(ep) } : null;
}

/**
 * Sleep regularity for the 14 nights ending on `date` (main sleeps, naps left out), shared by
 * Today and Trends so the consistency part of the sleep score is identical on both.
 */
export function resolveSleepRegularityForDate(
  date: string,
  sleepByDate: Map<string, StoredSleepRow[]>,
  timeZone: string,
): SleepRegularityResult | null {
  const nights: Array<NonNullable<ReturnType<typeof getScheduleNight>>> = [];
  for (let i = 13; i >= 0; i--) {
    const d = shiftIsoDate(date, -i);
    const night = getScheduleNight(d, sleepByDate.get(d) ?? []);
    if (night) nights.push(night);
  }
  return calculateSleepRegularity(nights, timeZone);
}

/**
 * Earliest start and latest end (Unix seconds) across an episode's sessions. The episode must be non-empty.
 */
export function getEpisodeWindow(episode: StoredSleepRow[]): { startTime: number; endTime: number } {
  return {
    startTime: Math.min(...episode.map((s) => s.startTime)),
    endTime: Math.max(...episode.map((s) => s.endTime)),
  };
}

/**
 * All sleep stages of an episode in time order. A gap of 60 s or more between two stages (for
 * example between the two halves of a split night) is filled with an awake stage (`stage: 5`).
 */
export function mergeEpisodeStages(episode: StoredSleepRow[]): SleepStage[] {
  const raw = episode
    .flatMap((s) => s.stages)
    .sort((a, b) => a.startTime - b.startTime);
  if (raw.length <= 1) return raw;
  const out: SleepStage[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = out[out.length - 1];
    const curr = raw[i];
    if (curr.startTime - prev.endTime >= 60) {
      out.push({ startTime: prev.endTime, endTime: curr.startTime, stage: 5 });
    }
    out.push(curr);
  }
  return out;
}

/**
 * Overnight HRV (RMSSD, ms) of the main sleep: the duration-weighted mean of each session's average
 * (sessions outside the plausible 5–300 ms range are skipped), rounded to 0.1 ms, plus the lowest
 * minimum and highest maximum the band reported. Both are null when the band sent no HRV.
 */
export function extractHrvFromPrimaryEpisode(primaryEp: StoredSleepRow[] | null | undefined): {
  avg: number | null;
  range: { min: number; max: number } | null;
} {
  if (!primaryEp) return { avg: null, range: null };
  const withHrv = primaryEp.filter(
    (s) => s.avgHrvMs != null && Number.isFinite(s.avgHrvMs) && s.avgHrvMs >= 5 && s.avgHrvMs <= 300,
  );
  if (withHrv.length === 0) return { avg: null, range: null };

  const weightSum = withHrv.reduce((sum, s) => sum + Math.max(1, s.durationMin), 0);
  const weightedAvg =
    Math.round(
      (withHrv.reduce((sum, s) => sum + (s.avgHrvMs as number) * Math.max(1, s.durationMin), 0) /
        weightSum) *
        10,
    ) / 10;

  const mins = withHrv
    .map((s) => s.minHrvMs)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const maxs = withHrv
    .map((s) => s.maxHrvMs)
    .filter((v): v is number => v != null && Number.isFinite(v));

  return {
    avg: weightedAvg,
    range:
      mins.length > 0 && maxs.length > 0
        ? { min: Math.min(...mins), max: Math.max(...maxs) }
        : null,
  };
}

export function getOvernightEpisodeAvgHr(sessions: StoredSleepRow[]): number | null {
  const episodes = groupSleepEpisodes(sessions)
    .map((ep) => ({ ep, totalMin: clipOverlappingDurationMin(ep) }))
    .filter((x) => x.totalMin > 0)
    .sort((a, b) => b.totalMin - a.totalMin);
  for (const { ep } of episodes) {
    const withHr = ep.filter((s) => s.avgHr != null && s.avgHr >= 25 && s.avgHr <= 220);
    if (withHr.length > 0) {
      const weightSum = withHr.reduce((sum, s) => sum + Math.max(1, s.durationMin), 0);
      const weightedHr = withHr.reduce(
        (sum, s) => sum + (s.avgHr as number) * Math.max(1, s.durationMin),
        0,
      );
      return Math.round(weightedHr / weightSum);
    }
  }
  return null;
}

/**
 * Resting HR of the night from the sessions' stored `restHr` (lowest steady 15-minute stretch of
 * sleeping HR, see `calculateSleepRestingHr`). Uses the same episode choice as
 * `getOvernightEpisodeAvgHr` (longest sleep episode, split nights
 * included) and takes the lowest valid value among that episode's sessions.
 */
export function getOvernightEpisodeRestHr(sessions: StoredSleepRow[]): number | null {
  const episodes = groupSleepEpisodes(sessions)
    .map((ep) => ({ ep, totalMin: clipOverlappingDurationMin(ep) }))
    .filter((x) => x.totalMin > 0)
    .sort((a, b) => b.totalMin - a.totalMin);
  for (const { ep } of episodes) {
    let best: number | null = null;
    for (const s of ep) {
      if (isValidPhysiologicalRhr(s.restHr) && (best == null || s.restHr < best)) best = s.restHr;
    }
    if (best != null) return best;
  }
  return null;
}

/**
 * Groups sleep sessions by the date the sleeper woke up. Sessions are first merged into episodes,
 * so a night split across midnight (or reported twice) stays under one wake date.
 */
export function groupSleepRowsByDate(sleepRows: StoredSleepRow[]): Map<string, StoredSleepRow[]> {
  // Deduplicate and merge split-night episodes across ALL rows first so split nights
  // crossing midnight (or cross-midnight duplicate streams) stay unified under their wake date.
  const episodes = groupSleepEpisodes(sleepRows);
  const byDate = new Map<string, StoredSleepRow[]>();
  for (const ep of episodes) {
    if (ep.length === 0) continue;
    const wakeDate = ep[ep.length - 1].date;
    const arr = byDate.get(wakeDate);
    if (arr) arr.push(...ep);
    else byDate.set(wakeDate, [...ep]);
  }
  return byDate;
}

/**
 * Time asleep (Unix-second intervals) for the calendar day `date`: sessions that woke on `date` or
 * the next day, using their non-awake stages when present and the whole session otherwise.
 * Energy and stress use these to treat sleeping minutes differently from waking ones.
 */
export function extractSleepIntervalsForDate(
  date: string,
  sleepByDate: Map<string, StoredSleepRow[]>,
): SleepInterval[] {
  const nextDate = shiftIsoDate(date, 1);
  const rows = [...(sleepByDate.get(date) ?? []), ...(sleepByDate.get(nextDate) ?? [])];
  const intervals: SleepInterval[] = [];
  for (const s of rows) {
    if (s.stages.length > 0) {
      for (const st of s.stages) {
        if (st.stage !== 5 && st.endTime > st.startTime) {
          intervals.push({ startTime: st.startTime, endTime: st.endTime });
        }
      }
    } else if (s.endTime > s.startTime) {
      intervals.push({ startTime: s.startTime, endTime: s.endTime });
    }
  }
  return intervals;
}

/**
 * Full sleep session envelopes (`[startTime, endTime]`) for `date` and `date + 1`.
 * Unlike `extractSleepIntervalsForDate`, keeps brief mid-sleep wake transitions inside
 * the excluded sleep window so 3 AM bathroom breaks never leak into daytime autonomic stress.
 */
export function extractSleepEnvelopeIntervalsForDate(
  date: string,
  sleepByDate: Map<string, StoredSleepRow[]>,
): SleepInterval[] {
  const nextDate = shiftIsoDate(date, 1);
  const rows = [...(sleepByDate.get(date) ?? []), ...(sleepByDate.get(nextDate) ?? [])];
  const intervals: SleepInterval[] = [];
  for (const s of rows) {
    if (s.endTime > s.startTime) {
      intervals.push({ startTime: s.startTime, endTime: s.endTime });
    }
  }
  return intervals;
}

/**
 * SpO2 values (%) with `startTs <= timestamp <= endTs` from samples sorted by timestamp. Uses a
 * binary search for the start, so slicing many windows out of one batch stays fast.
 */
export function sliceSpO2ByTimestampRange(
  sortedSamples: SpO2Sample[],
  startTs: number,
  endTs: number,
): number[] {
  if (sortedSamples.length === 0 || endTs < startTs) return [];
  let lo = 0;
  let hi = sortedSamples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedSamples[mid].timestamp < startTs) lo = mid + 1;
    else hi = mid;
  }
  const out: number[] = [];
  for (let i = lo; i < sortedSamples.length && sortedSamples[i].timestamp <= endTs; i++) {
    out.push(sortedSamples[i].value);
  }
  return out;
}

/**
 * Mean of the resting heart rates within the plausible 30–130 bpm range, rounded to 0.1 bpm; null if none.
 */
export function meanValidRhr(vals: number[]): number | null {
  const valid = vals.filter((v) => Number.isFinite(v) && v >= 30 && v <= 130);
  if (valid.length === 0) return null;
  return Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10;
}

/** Usual resting HR (bpm): the 60-day baseline mean over nights from every source, or null. */
export function usualRestingHrBpm(vals: number[]): number | null {
  const stats = computeStats(
    vals.filter((v) => Number.isFinite(v) && v >= 30 && v <= 130),
    MIN_STD_RHR_BPM,
  );
  return stats ? Math.round(stats.mean * 10) / 10 : null;
}

/** Mean SpO2 (%) rounded to 0.1; null for an empty list. */
export function averageSpo2(vals: number[]): number | null {
  if (vals.length === 0) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
}

/**
 * Outlier-resistant overnight SpO2 summary for Recovery penalty:
 * requires >= 3 overnight samples and uses the median so a single loose-strap reading
 * or daytime wrist motion artifact can never deduct -15 Recovery points.
 */
export function medianRecoverySpo2(overnightVals: number[]): number | null {
  if (overnightVals.length < 3) return null;
  return round1(median(overnightVals)!);
}

function isValidPhysiologicalRhr(bpm: number | null | undefined): bpm is number {
  return bpm != null && Number.isFinite(bpm) && bpm >= 30 && bpm <= 130;
}

/** First date of the 7-day window used by `summarizeXiaomiActivity`. */
export function xiaomiActivityWindowStart(date: string): string {
  return shiftIsoDate(date, -6);
}

/**
 * Daily Xiaomi activity summary shared by Today and Trends (identical per date):
 * active minutes on `date`, their total over [date - 6, date], and stand hours on `date`.
 * Each is `null` when its stream has no entries anywhere in that window.
 */
export function summarizeXiaomiActivity(
  date: string,
  activeMinutesByDate: Map<string, number[]> | undefined,
  standHoursByDate: Map<string, number> | undefined,
): { activeMinutes: number | null; activeMinutes7d: number | null; standHours: number | null } {
  let active7 = 0;
  let anyActive = false;
  let anyStand = false;
  for (let i = 0; i <= 6; i++) {
    const d = shiftIsoDate(date, -i);
    const mins = activeMinutesByDate?.get(d);
    if (mins && mins.length > 0) {
      anyActive = true;
      active7 += mins.length;
    }
    if ((standHoursByDate?.get(d) ?? 0) > 0) anyStand = true;
  }
  return {
    activeMinutes: anyActive ? (activeMinutesByDate?.get(date)?.length ?? 0) : null,
    activeMinutes7d: anyActive ? active7 : null,
    standHours: anyStand ? (standHoursByDate?.get(date) ?? 0) : null,
  };
}

export type DatedDetectedActivity = DetectedActivity & { date: string };

/**
 * Detected activities for `date`, shared by Today and Trends so both list the same sessions and
 * the stress model skips the same stretches.
 *
 * Detection runs over the previous and the current day's heart rate, so an activity crossing
 * midnight is found whole. `listed` holds those starting on `date` (with the user's choices
 * applied); `stressExclusions` holds every detected stretch, dismissed or not, which the stress
 * model treats like logged workouts.
 */
export function resolveDetectedActivitiesForDate(params: {
  date: string;
  dayHr: HeartRateSample[];
  prevDayHr: HeartRateSample[];
  sleepIntervals: Array<{ startTime: number; endTime: number }>;
  workouts: Array<{ startTime: number; endTime: number }>;
  /** The stress model's resting HR baseline (threshold for 50% of heart rate reserve). */
  thresholdRhr: number | null;
  /** The resting HR daily strain uses for the day. */
  strainRhr: number | null;
  strainCeiling?: number;
  profile: Pick<UserProfileSettings, 'age' | 'sex' | 'customMaxHr' | 'hrZoneMethod'>;
  minuteSteps?: Array<{ ts: number; steps: number }>;
  hourlySteps?: Array<{ ts: number; steps: number }>;
  activeMinutesByDate?: Map<string, number[]>;
  labels?: ActivityLabel[];
}): { listed: DatedDetectedActivity[]; stressExclusions: Array<{ startTime: number; endTime: number }> } {
  if (params.dayHr.length === 0) return { listed: [], stressExclusions: [] };
  // Band-rated active minutes: only meaningful when the band sent any in the 7 days to `date`.
  let activeMinuteTs: number[] | undefined;
  if (params.activeMinutesByDate) {
    for (let i = 0; i <= 6; i++) {
      if ((params.activeMinutesByDate.get(shiftIsoDate(params.date, -i))?.length ?? 0) > 0) {
        activeMinuteTs = [
          ...(params.activeMinutesByDate.get(shiftIsoDate(params.date, -1)) ?? []),
          ...(params.activeMinutesByDate.get(params.date) ?? []),
        ];
        break;
      }
    }
  }
  const all = detectActivities({
    hrSamples: [...params.prevDayHr, ...params.dayHr],
    restingHrBpm: params.thresholdRhr,
    strainRestingHrBpm: params.strainRhr,
    age: params.profile.age,
    sex: params.profile.sex,
    customMaxHr: params.profile.customMaxHr,
    strainCeiling: params.strainCeiling,
    zoneMethod: params.profile.hrZoneMethod,
    sleepIntervals: params.sleepIntervals,
    workouts: params.workouts,
    minuteSteps: params.minuteSteps,
    hourlySteps: params.hourlySteps,
    activeMinuteTs,
  });
  let firstTs = Infinity;
  for (const s of params.dayHr) if (s.timestamp < firstTs) firstTs = s.timestamp;
  const dayStart = Math.floor(firstTs / 60) * 60;
  const listed = applyActivityLabels(
    all.filter((a) => a.startTime >= dayStart),
    params.labels ?? [],
  ).map((a) => ({ ...a, date: params.date }));
  return {
    listed,
    stressExclusions: all.map((a) => ({ startTime: a.startTime, endTime: a.endTime })),
  };
}

/** Where a night's resting HR came from. The three run at different levels for the same person. */
export type RestingHrSource = 'band' | 'steady' | 'average';

/**
 * Resting HR (bpm) for `date` with its source, first available of:
 * 1. the band's own resting HR for that date;
 * 2. the night's stored sleep resting HR (lowest steady 15-minute stretch, `getOvernightEpisodeRestHr`);
 * 3. the night's average sleeping HR (bands whose HR is too sparse for 2).
 *
 * Null on a date with no sleep. Waking heart rate is never used in its place: the lowest readings
 * of a day spent awake sit well above a sleeping resting HR, so they would show as a sudden rise
 * and lift the 60-day baseline. Strain and calories use that baseline on such a date.
 */
export function resolveRestingHrReading(
  date: string,
  explicitRhrMap: Map<string, number>,
  sessions: StoredSleepRow[],
): { bpm: number; source: RestingHrSource } | null {
  const explicit = explicitRhrMap.get(date);
  if (isValidPhysiologicalRhr(explicit)) return { bpm: explicit, source: 'band' };
  // Band sends no resting HR: lowest steady 15-minute stretch of the night's sleeping HR.
  const sleepRestHr = getOvernightEpisodeRestHr(sessions);
  if (isValidPhysiologicalRhr(sleepRestHr)) return { bpm: sleepRestHr, source: 'steady' };
  // Pick the longest sleep episode (including split nights) with valid average HR.
  const overnightHr = getOvernightEpisodeAvgHr(sessions);
  if (isValidPhysiologicalRhr(overnightHr)) {
    return { bpm: overnightHr, source: 'average' };
  }
  return null;
}

/** The value of `resolveRestingHrReading` alone, for uses where the source makes no difference. */
export function resolveRestingHr(
  date: string,
  explicitRhrMap: Map<string, number>,
  sessions: StoredSleepRow[],
): number | null {
  return resolveRestingHrReading(date, explicitRhrMap, sessions)?.bpm ?? null;
}

/** The 20th percentile of heart rate while awake, or null with less than 4 hours of readings. */
export function dayRestingHr(
  hr: HeartRateSample[],
  sleep: Array<{ startTime: number; endTime: number }>,
): number | null {
  const byMinute = new Map<number, number>();
  for (const s of hr) {
    if (sleep.some((w) => s.timestamp >= w.startTime && s.timestamp <= w.endTime)) continue;
    byMinute.set(Math.floor(s.timestamp / 60), s.bpm);
  }
  // Counted in ten-minute blocks so bands that sample every few minutes qualify too.
  if (new Set([...byMinute.keys()].map((m) => Math.floor(m / 10))).size < 24) return null;
  const sorted = [...byMinute.values()].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.2)];
}

/** The newest non-null resting HR in `rhrByDate`, with its date; null when there is none. */
export function latestRestingHr(
  rhrByDate: Map<string, number | null>,
): { bpm: number; date: string } | null {
  let latest: { bpm: number; date: string } | null = null;
  for (const [date, bpm] of rhrByDate) {
    if (bpm != null && (latest == null || date > latest.date)) latest = { bpm, date };
  }
  return latest;
}

/** The newest heart-rate reading or end of sleep in Unix seconds; null when there is neither. */
export function latestBandDataAt(
  hrByDate: Map<string, HeartRateSample[]>,
  sleepSessions: Iterable<{ endTime: number }>,
): number | null {
  let latest: number | null = null;
  const consider = (ts: number) => {
    if (latest == null || ts > latest) latest = ts;
  };
  for (const samples of hrByDate.values()) for (const s of samples) consider(s.timestamp);
  for (const s of sleepSessions) consider(s.endTime);
  return latest;
}

/**
 * Reduces a day of heart-rate samples to at most `maxPoints` chart points by averaging fixed-size
 * consecutive buckets (bpm rounded to whole numbers; timestamp of each bucket's middle sample).
 * Returns the samples unchanged when there are already few enough.
 */
export function downsampleHr(
  samples: HeartRateSample[],
  maxPoints = 180,
): Array<{ ts: number; bpm: number }> {
  if (samples.length <= maxPoints) {
    return samples.map((s) => ({ ts: s.timestamp, bpm: s.bpm }));
  }
  const bucketSize = Math.ceil(samples.length / maxPoints);
  const out: Array<{ ts: number; bpm: number }> = [];
  for (let i = 0; i < samples.length; i += bucketSize) {
    const slice = samples.slice(i, i + bucketSize);
    const avgBpm = Math.round(slice.reduce((a, s) => a + s.bpm, 0) / slice.length);
    out.push({ ts: slice[Math.floor(slice.length / 2)].timestamp, bpm: avgBpm });
  }
  return out;
}

const STEP_BASED_WORKOUT_RE = /(run|walk|hik|mountaineer|jog|treadmill|elliptical|stair|climb)/i;

function extractNonStepWorkoutIntervals(workouts: StoredWorkoutRow[]): SleepInterval[] {
  const out: SleepInterval[] = [];
  for (const w of workouts) {
    if (w.endTime <= w.startTime) continue;
    if (!STEP_BASED_WORKOUT_RE.test(`${w.category} ${w.sportKey}`)) {
      out.push({ startTime: w.startTime, endTime: w.endTime });
    }
  }
  return out;
}

/** Calories and steps of workouts without any heart rate, whose own calories are used. */
function unmonitoredWorkouts(
  hr: HeartRateSample[],
  workouts: StoredWorkoutRow[],
): { kcal: number; steps: number } {
  const extra = { kcal: 0, steps: 0 };
  for (const w of workouts) {
    if (w.calories == null || !Number.isFinite(w.calories) || w.calories <= 0) continue;
    if (w.endTime <= w.startTime) continue;
    const hasHrInside = hr.some((s) => s.timestamp >= w.startTime && s.timestamp <= w.endTime);
    if (!hasHrInside) {
      extra.kcal += w.calories;
      extra.steps += Math.max(0, w.steps || 0);
    }
  }
  return extra;
}

/**
 * Active calories: when body weight is set and wearable HR coverage is substantial (>= 2h),
 * trust the calibrated Flex-HR + Keytel Eq2 + non-exercise step NEAT model directly (while
 * still crediting any logged workout that had zero HR samples during its window) so inflated
 * device sedentary estimates never override calibrated HR physiology. Fall back to device
 * calories when weight is unset or HR coverage is sparse (< 2h).
 */
export function resolveActiveCalories(
  hr: HeartRateSample[],
  profile: UserProfileSettings,
  restingHr: number | null,
  deviceKcal: number,
  calibratedVo2Max?: number | null,
  sleepIntervals?: SleepInterval[],
  dailySteps?: number | null,
  dayWorkouts?: StoredWorkoutRow[],
  /** Steps through the day, and the activities the user confirmed, to check heart rate against. */
  movement?: Omit<MovementData, 'exercise'> & { labels?: ActivityLabel[] },
): { kcal: number; source: CaloriesSource } {
  const nonStepIntervals = dayWorkouts ? extractNonStepWorkoutIntervals(dayWorkouts) : undefined;
  const unmonitored = unmonitoredWorkouts(hr, dayWorkouts ?? []);
  const est = calculateHrEnergy(
    hr,
    profile,
    restingHr,
    calibratedVo2Max,
    sleepIntervals,
    // Those workouts bring their own calories, so their steps must not be paid again as walking.
    dailySteps == null ? dailySteps : Math.max(0, dailySteps - unmonitored.steps),
    nonStepIntervals,
    movement && {
      ...movement,
      exercise: [...(dayWorkouts ?? []), ...(movement.labels ?? []).filter((l) => !l.dismissed)],
    },
  );
  if (est && est.coverageMinutes >= 120) {
    return { kcal: Math.round(est.activeKcal + unmonitored.kcal), source: 'heart_rate' };
  }
  const combinedHrKcal = est ? Math.round(est.activeKcal + unmonitored.kcal) : 0;
  if (est && est.coverageMinutes >= 30 && combinedHrKcal >= deviceKcal) {
    return { kcal: combinedHrKcal, source: 'heart_rate' };
  }
  if (deviceKcal > 0) return { kcal: Math.round(deviceKcal), source: 'device' };
  if (est && est.coverageMinutes >= 30) {
    return { kcal: combinedHrKcal, source: 'heart_rate' };
  }
  return { kcal: 0, source: 'none' };
}

/**
 * Adds SpO2 average (rounded to 0.1), minimum and maximum from `windowVals` (readings taken during
 * the workout, padded by 30 minutes each side) to a workout row. All three are null without
 * readings. `vo2MaxEstimate` starts null and is filled in later by the fitness step.
 */
export function summarizeWorkoutSpO2(w: StoredWorkoutRow, windowVals: number[]): WorkoutSummary {
  if (windowVals.length === 0) {
    return { ...w, spo2Avg: null, spo2Min: null, spo2Max: null, vo2MaxEstimate: null };
  }
  const spo2Avg = Math.round((windowVals.reduce((a, b) => a + b, 0) / windowVals.length) * 10) / 10;
  const spo2Min = Math.min(...windowVals);
  const spo2Max = Math.max(...windowVals);
  return { ...w, spo2Avg, spo2Min, spo2Max, vo2MaxEstimate: null };
}

/**
 * Adds a per-workout VO2 max estimate to each workout.
 *
 * @param resolveRhrForDate Resting HR baseline (bpm) as of a workout's date, or null to skip it.
 * @param resolveMaxHrForDate Optional max HR (bpm) as of a workout's date, used when workouts span
 *   several dates (Trends). Defaults to `profile.customMaxHr` or the age formula for every workout.
 */
export function attachWorkoutVo2Estimates(
  workouts: WorkoutSummary[],
  profile: UserProfileSettings,
  resolveRhrForDate: (date: string) => number | null,
  resolveMaxHrForDate?: (date: string) => number,
): WorkoutSummary[] {
  const actualAge = Math.min(100, Math.max(12, Math.round(Number.isFinite(profile.age) ? profile.age : 30)));
  const defaultMaxHr = estimateMaxHr(actualAge, profile.customMaxHr);
  return workouts.map((w) => {
    const rhr = resolveRhrForDate(w.date);
    if (rhr == null) return { ...w, vo2MaxEstimate: null, vo2ExcludedByElevation: false };
    const maxHrUsed = resolveMaxHrForDate ? resolveMaxHrForDate(w.date) : defaultMaxHr;
    const evalResult = evaluateWorkoutVo2Detailed(w, {
      actualAge,
      sex: profile.sex,
      maxHrUsed,
      restingHrUsed: rhr,
      weightKg: profile.weightKg,
    });
    return {
      ...w,
      vo2MaxEstimate: evalResult.estimate ? evalResult.estimate.vo2Max : null,
      ...(evalResult.estimate?.roughEstimate ? { vo2RoughEstimate: true } : {}),
      vo2ExcludedByElevation: evalResult.excludedByElevation,
    };
  });
}

/** Adds zone times by the user's own limits to workouts with enough heart rate readings. */
export function attachWorkoutZones(
  workouts: WorkoutSummary[],
  hrByDate: Map<string, HeartRateSample[]>,
  limitsFor: (date: string) => { maxHr: number; restingHr: number },
  method: UserProfileSettings['hrZoneMethod'],
): WorkoutSummary[] {
  return workouts.map((w) => ({
    ...w,
    hrZones: calculateWorkoutZones(
      w,
      [...(hrByDate.get(w.date) ?? []), ...(hrByDate.get(shiftIsoDate(w.date, 1)) ?? [])],
      { ...limitsFor(w.date), method },
    ),
  }));
}

/**
 * UTC offset in minutes recorded with the latest-ending session of an episode that has a valid one; null if none do.
 */
export function extractEpisodeTzOffsetMin(episode: StoredSleepRow[]): number | null {
  if (episode.length === 0) return null;
  const ordered = [...episode].sort((a, b) => a.endTime - b.endTime);
  for (let i = ordered.length - 1; i >= 0; i--) {
    const tz = ordered[i].tzOffsetMin;
    if (isValidTzOffsetMin(tz)) {
      return tz;
    }
  }
  return null;
}

/**
 * UTC offset (minutes) for each date, for travel and jet-lag detection: from the main overnight
 * episode, then any sleep that day, then the day's latest workout. Dates with no source are left
 * out rather than guessed.
 */
export function collectDailyTzOffsets(
  dates: string[],
  sleepByDate: Map<string, StoredSleepRow[]>,
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>,
  workouts: StoredWorkoutRow[],
): DailyTimezoneEntry[] {
  const workoutTzByDate = new Map<string, { startTime: number; tzOffsetMin: number }>();
  for (const w of workouts) {
    if (isValidTzOffsetMin(w.tzOffsetMin)) {
      const prev = workoutTzByDate.get(w.date);
      if (!prev || w.startTime >= prev.startTime) {
        workoutTzByDate.set(w.date, { startTime: w.startTime, tzOffsetMin: w.tzOffsetMin });
      }
    }
  }

  const out: DailyTimezoneEntry[] = [];
  for (const d of dates) {
    const sessions = sleepByDate.get(d) ?? [];
    const primaryEp = primaryEpisodeByDate.get(d) ?? null;
    const tz =
      (primaryEp ? extractEpisodeTzOffsetMin(primaryEp) : null) ??
      extractEpisodeTzOffsetMin(sessions) ??
      workoutTzByDate.get(d)?.tzOffsetMin ??
      null;
    if (tz != null) {
      out.push({ date: d, tzOffsetMin: tz });
    }
  }
  return out;
}

/**
 * Overnight breathing rate (breaths/min) of the main sleep: the duration-weighted mean of the
 * sessions' values within the plausible 6–40 range, rounded to 0.1. Null when the band sent none.
 */
export function extractOvernightBreathRate(
  primaryEp: StoredSleepRow[] | null | undefined,
): number | null {
  if (!primaryEp) return null;
  const withRate = primaryEp.filter(
    (s) => s.breathRate != null && Number.isFinite(s.breathRate) && s.breathRate >= 6 && s.breathRate <= 40,
  );
  if (withRate.length === 0) return null;
  const wSum = withRate.reduce((acc, s) => acc + Math.max(1, s.durationMin), 0);
  return Math.round(
    (withRate.reduce((acc, s) => acc + (s.breathRate as number) * Math.max(1, s.durationMin), 0) / wSum) * 10,
  ) / 10;
}
