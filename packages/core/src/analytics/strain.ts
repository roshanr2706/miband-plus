import type { HeartRateSample } from '../domain/types.js';
import { shiftIsoDate } from '../time/index.js';
import { cleanHrSamples, forEachHrSlice } from './hrSlices.js';

export interface HrZonesMinutes {
  zone1: number; // 50-60% HRR (Karvonen Warm-up / Easy)
  zone2: number; // 60-70% HRR (Karvonen Aerobic / Fat burn)
  zone3: number; // 70-80% HRR (Karvonen Tempo)
  zone4: number; // 80-90% HRR (Karvonen Threshold)
  zone5: number; // 90%+ HRR (Karvonen Anaerobic / VO2max)
}

export interface StrainResult {
  /** Percentage scale (0–100) */
  strainPct: number;
  /** Logarithmic strain index (0–21) */
  strainIndex: number;
  /** Raw Banister TRIMP score */
  rawTrimp: number;
  maxHrUsed: number;
  restingHrUsed: number;
  peakBpm: number | null;
  avgBpm: number | null;
  sampleCount: number;
  zones: HrZonesMinutes;
  /** Minutes at 40–59 % HRR (moderate effort, ACSM). */
  moderateMin: number;
}

export interface StrainOptions {
  age: number;
  sex: 'male' | 'female' | 'other';
  customMaxHr?: number | null;
  restingHr?: number | null;
  /** TRIMP that counts as 100 % for this person (see `resolveStrainCeiling`). */
  ceilingTrimp?: number;
}

/**
 * Tanaka formula (2001): HRmax = 208 - 0.7 * age
 */
export function estimateMaxHr(age: number, customMaxHr?: number | null): number {
  if (
    customMaxHr != null &&
    Number.isFinite(customMaxHr) &&
    customMaxHr >= 120 &&
    customMaxHr <= 230
  ) {
    return Math.round(customMaxHr);
  }
  const safeAge = Number.isFinite(age) ? age : 30;
  return Math.round(208 - 0.7 * Math.min(100, Math.max(12, safeAge)));
}

/**
 * Days of workouts (ending on the evaluated date, inclusive) searched for an observed max HR. Max HR
 * falls about 0.7 bpm a year (Tanaka 2001), so a value from most of a year ago still holds.
 */
export const OBSERVED_MAX_HR_WINDOW_DAYS = 365;
/** Workouts shorter than this are ignored, so brief sessions with sensor spikes never count. */
export const OBSERVED_MAX_HR_MIN_WORKOUT_SEC = 10 * 60;
/** An observed max HR may raise the age estimate by at most this many bpm. */
export const OBSERVED_MAX_HR_MAX_RISE_BPM = 25;
/** Hard ceiling for an observed max HR, in bpm. */
export const OBSERVED_MAX_HR_CEILING_BPM = 220;

/** Minimal workout shape needed to resolve an observed max HR. */
export interface MaxHrWorkout {
  date: string;
  durationSec: number;
  maxHr: number | null;
}

function isUsableCustomMaxHr(customMaxHr: number | null | undefined): customMaxHr is number {
  return (
    customMaxHr != null && Number.isFinite(customMaxHr) && customMaxHr >= 120 && customMaxHr <= 230
  );
}

/**
 * Resolves the max heart rate (bpm) used by strain, zones, stress, energy and VO2 max.
 *
 * Order of precedence:
 *   1. A valid user-entered `customMaxHr` (120-230 bpm) always wins.
 *   2. Otherwise the observed max HR from logged workouts, when it beats the age formula:
 *      the SECOND-highest `maxHr` among workouts lasting at least
 *      `OBSERVED_MAX_HR_MIN_WORKOUT_SEC`, so one optical spike (for example the sensor locking
 *      onto running cadence) can never set it on its own.
 *   3. Otherwise the Tanaka (2001) age formula, `208 - 0.7 * age`.
 *
 * The observed value is only used when it is higher than Tanaka, since a lower workout peak
 * usually means the user never trained near their max, not that their max is lower. It is capped
 * at Tanaka + `OBSERVED_MAX_HR_MAX_RISE_BPM` and at `OBSERVED_MAX_HR_CEILING_BPM`.
 *
 * Tanaka's formula has a standard error of roughly 10 bpm (Tanaka, Monahan & Seals, JACC 2001),
 * so individual users can sit well above it, which under-reads every %HRR-based metric.
 *
 * `workouts` must already be limited to the window that applies to the evaluated date (see
 * `resolveEffectiveMaxHrForDate`); this function does not look at dates.
 *
 * @param age Age in years (non-finite values fall back to 30, as in `estimateMaxHr`).
 * @param customMaxHr User-entered max HR in bpm, or null/undefined when unset.
 * @param workouts Workouts to consider, with `durationSec` in seconds and `maxHr` in bpm.
 * @returns Max HR in whole bpm.
 */
export function resolveEffectiveMaxHr(
  age: number,
  customMaxHr: number | null | undefined,
  workouts: ReadonlyArray<Pick<MaxHrWorkout, 'durationSec' | 'maxHr'>>,
): number {
  if (isUsableCustomMaxHr(customMaxHr)) return Math.round(customMaxHr);
  const tanaka = estimateMaxHr(age);

  const peaks: number[] = [];
  for (const w of workouts) {
    if (
      Number.isFinite(w.durationSec) &&
      w.durationSec >= OBSERVED_MAX_HR_MIN_WORKOUT_SEC &&
      w.maxHr != null &&
      Number.isFinite(w.maxHr) &&
      w.maxHr > 0 &&
      w.maxHr <= 240
    ) {
      peaks.push(w.maxHr);
    }
  }
  if (peaks.length < 2) return tanaka;
  peaks.sort((a, b) => b - a);
  const secondHighest = peaks[1];
  if (secondHighest <= tanaka) return tanaka;
  return Math.round(
    Math.min(secondHighest, tanaka + OBSERVED_MAX_HR_MAX_RISE_BPM, OBSERVED_MAX_HR_CEILING_BPM),
  );
}

/**
 * `resolveEffectiveMaxHr` for one calendar date: only workouts dated in the
 * `OBSERVED_MAX_HR_WINDOW_DAYS` days before `date`, plus `date` itself, count. Workouts after
 * `date` never count, so past days are not rewritten by later training.
 *
 * Today and Trends both load the workouts of the whole window before their first evaluated date
 * (`workoutStart` in `queryPlanner.ts`), so a given date resolves to the same max HR on both.
 *
 * @param date ISO date (`YYYY-MM-DD`) being evaluated.
 */
export function resolveEffectiveMaxHrForDate(
  age: number,
  customMaxHr: number | null | undefined,
  workouts: readonly MaxHrWorkout[],
  date: string,
): number {
  const windowStart = shiftIsoDate(date, -OBSERVED_MAX_HR_WINDOW_DAYS);
  return resolveEffectiveMaxHr(
    age,
    customMaxHr,
    workouts.filter((w) => w.date >= windowStart && w.date <= date),
  );
}

/**
 * How the last night affects what is carried:
 * - `rested`: slept enough, nothing carried.
 * - `heavy_load`: slept enough, but the load was more than one night clears.
 * - `short_sleep` / `poor_sleep`: slept, but too little or too broken to clear everything.
 * - `awake`: the band was worn and there was no sleep, so everything is carried.
 * - `not_worn`: the band was off long enough to have missed a sleep. Nothing is carried.
 * - `unknown`: the data is not in yet, or it looks like a sleep that did not sync. Nothing is carried.
 */
export type CarryStatus =
  | 'rested'
  | 'heavy_load'
  | 'short_sleep'
  | 'poor_sleep'
  | 'awake'
  | 'not_worn'
  | 'unknown';

/** Strain as a running total: what sleep has not cleared yet, plus the effort since. */
export interface RunningStrain {
  strainPct: number;
  /** 0–21, like `StrainResult.strainIndex`. */
  strainIndex: number;
  /** The part brought in from before the last sleep (or from yesterday when still awake), 0–21. */
  carriedIndex: number;
  status: CarryStatus;
  /** Hours since waking, up to the last heart rate reading; `null` when not known. */
  awakeHours: number | null;
  /** Minutes slept in the night that ended on this date. */
  sleptMin: number;
}

/** TRIMP that counts as 100 % strain unless training shows the person can do more. */
export const DEFAULT_STRAIN_CEILING = 240;
/** The ceiling rises to at most this, so a faulty workout record cannot stretch the scale. */
const MAX_STRAIN_CEILING = 960;
/** Workouts of this many days before a date set its ceiling. */
export const STRAIN_CEILING_WINDOW_DAYS = 90;

/** Banister's sex-specific coefficients: male, female, and the midpoint for anyone else. */
function trimpCoefficients(sex: StrainOptions['sex']): { a: number; k: number } {
  if (sex === 'male') return { a: 0.64, k: 1.92 };
  if (sex === 'female') return { a: 0.86, k: 1.67 };
  return { a: 0.75, k: 1.8 };
}

/**
 * The TRIMP that counts as 100 % for this person on `date`: their second-hardest training day of
 * the 90 days before it, never less than the default. Someone who often rides for hours gets a
 * higher ceiling, so the same run reads as less strain for them. The second-hardest is used so one
 * event (or a faulty record) does not set it. Only logged workouts count, by Banister's formula on
 * their average heart rate; a long or sleepless day does not make someone fitter.
 */
export function resolveStrainCeiling(
  workouts: ReadonlyArray<{ date: string; durationSec: number; avgHr: number | null }>,
  date: string,
  options: { sex: StrainOptions['sex']; maxHr: number; restingHr: number | null },
): number {
  const from = shiftIsoDate(date, -STRAIN_CEILING_WINDOW_DAYS);
  const rhr = options.restingHr ?? 60;
  const { a, k } = trimpCoefficients(options.sex);
  const byDay = new Map<string, number>();
  for (const w of workouts) {
    if (w.date < from || w.date >= date || w.avgHr == null || !(w.durationSec > 0)) continue;
    const hrr = Math.max(0, Math.min(1, (w.avgHr - rhr) / Math.max(40, options.maxHr - rhr)));
    const trimp = (w.durationSec / 60) * hrr * a * Math.exp(k * hrr);
    byDay.set(w.date, (byDay.get(w.date) ?? 0) + trimp);
  }
  const second = [...byDay.values()].sort((x, y) => y - x)[1] ?? 0;
  return Math.round(Math.min(MAX_STRAIN_CEILING, Math.max(DEFAULT_STRAIN_CEILING, second)));
}

/** Strain percent and 0–21 index for a TRIMP total, on the log scale every strain value uses. */
export function strainFromTrimp(
  trimp: number,
  ceiling = DEFAULT_STRAIN_CEILING,
): { strainPct: number; strainIndex: number } {
  const raw =
    trimp <= 0 ? 0 : Math.min(100, (Math.log(1 + trimp / 14) / Math.log(1 + ceiling / 14)) * 100);
  return { strainPct: Math.round(raw), strainIndex: Math.round((raw / 100) * 21 * 10) / 10 };
}

/** The resting HR strain is scored with: the given one when plausible, else 60 bpm. */
export function resolveStrainRestingHr(restingHr: number | null | undefined, maxHr: number): number {
  return restingHr != null &&
    Number.isFinite(restingHr) &&
    restingHr >= 30 &&
    restingHr <= Math.min(130, maxHr - 20)
    ? restingHr
    : 60;
}

/** Load counts from here up. Google's all-day wrist load also starts at 30 % HRR (Cardio Load paper, 2025). */
export const TRIMP_FLOOR_HRR = 0.3;
/** Full weight from here up, where moderate effort starts (ACSM). */
export const TRIMP_FULL_WEIGHT_HRR = 0.4;
/** Weight right at the floor (app's own choice). */
const TRIMP_FLOOR_WEIGHT = 0.12;
/** Moderate effort is 40–59 % HRR and vigorous effort starts at 60 % (ACSM). */
const MODERATE_HRR = 0.4;
const VIGOROUS_HRR = 0.6;

export interface EffortTotals {
  /** TRIMP before rounding. */
  trimp: number;
  rawTrimp: number;
  zones: HrZonesMinutes;
  moderateMin: number;
}

/** Adds up TRIMP and zone minutes from slices of time at one heart rate. */
export function createEffortMeter(
  restingHr: number,
  maxHr: number,
  sex: StrainOptions['sex'],
): { add(bpm: number, minutes: number): void; result(): EffortTotals } {
  const hrrSpan = Math.max(40, maxHr - restingHr);

  // Banister (1991) sex-specific TRIMP coefficients:
  // male: 0.64 * exp(1.92 * %HRR), female: 0.86 * exp(1.67 * %HRR), neutral midpoint: 0.75 * exp(1.80 * %HRR)
  const { a, k } = trimpCoefficients(sex);

  const zones: HrZonesMinutes = { zone1: 0, zone2: 0, zone3: 0, zone4: 0, zone5: 0 };
  let moderate = 0;
  let trimp = 0;

  return {
    add(bpm, minutes) {
      const hrr = Math.max(0, Math.min(1.05, (bpm - restingHr) / hrrSpan));
      // Karvonen %HRR five-zone model: anchors intensity to personal heart rate reserve rather
      // than raw %HRmax so low-RHR users aren't over-credited.
      if (hrr >= 0.9) zones.zone5 += minutes;
      else if (hrr >= 0.8) zones.zone4 += minutes;
      else if (hrr >= 0.7) zones.zone3 += minutes;
      else if (hrr >= 0.6) zones.zone2 += minutes;
      else if (hrr >= 0.5) zones.zone1 += minutes;
      if (hrr >= MODERATE_HRR && hrr < VIGOROUS_HRR) moderate += minutes;

      if (hrr > TRIMP_FLOOR_HRR) {
        const t = Math.min(1, (hrr - TRIMP_FLOOR_HRR) / (TRIMP_FULL_WEIGHT_HRR - TRIMP_FLOOR_HRR));
        const weight = TRIMP_FLOOR_WEIGHT + (1 - TRIMP_FLOOR_WEIGHT) * t * t;
        trimp += minutes * weight * hrr * a * Math.exp(k * hrr);
      }
    },
    result() {
      // Drop floating-point noise first, so the order the slices came in never tips a rounding.
      const clean = (v: number) => Math.round(v * 1e6) / 1e6;
      const whole = (v: number) => Math.round(clean(v));
      return {
        trimp,
        rawTrimp: Math.round(clean(trimp) * 10) / 10,
        zones: {
          zone1: whole(zones.zone1),
          zone2: whole(zones.zone2),
          zone3: whole(zones.zone3),
          zone4: whole(zones.zone4),
          zone5: whole(zones.zone5),
        },
        moderateMin: whole(moderate),
      };
    },
  };
}

/** Minutes at 60 % HRR and up (zones 2–5), counted once. */
export function vigorousMinutes(zones: HrZonesMinutes): number {
  return zones.zone2 + zones.zone3 + zones.zone4 + zones.zone5;
}

/**
 * Cardio minutes on the WHO scale: a vigorous minute counts as two moderate ones, so 150 a week
 * means 150 moderate, 75 vigorous or any mix (WHO 2020).
 */
export function whoCardioMinutes(effort: { zones: HrZonesMinutes; moderateMin: number }): number {
  return effort.moderateMin + 2 * vigorousMinutes(effort.zones);
}

/**
 * Computes daily cardiovascular strain using Banister's exponential TRIMP model:
 *   %HRR = clamp((HR - RHR) / max(40, HRmax - RHR), 0, 1.05)
 *   dTRIMP = dt_min * weight * %HRR * a * exp(k * %HRR)
 * with sex-specific `a`/`k` (male 0.64/1.92, female 0.86/1.67, other 0.75/1.80).
 *
 * Only effort above 30% HRR counts; `weight` ramps quadratically from 0.12 there to 1.0 at 40% HRR,
 * where moderate effort starts. How readings turn into minutes is in `forEachHrSlice`. The day's
 * TRIMP is log-compressed against the wearer's own ceiling to a 0–100% strain
 * (`ln(1 + T/14) / ln(1 + ceiling/14)`) and a 0–21 index. Also returns minutes per %HRR zone
 * (50/60/70/80/90%) and moderate minutes (40–59%). See docs/algorithms.md.
 */
export function calculateDailyStrain(
  samples: HeartRateSample[],
  options: StrainOptions,
): StrainResult {
  const maxHr = estimateMaxHr(options.age, options.customMaxHr);
  const restingHr = resolveStrainRestingHr(options.restingHr, maxHr);
  const zones: HrZonesMinutes = { zone1: 0, zone2: 0, zone3: 0, zone4: 0, zone5: 0 };

  if (samples.length === 0) {
    return {
      strainPct: 0,
      strainIndex: 0,
      rawTrimp: 0,
      maxHrUsed: maxHr,
      restingHrUsed: restingHr,
      peakBpm: null,
      avgBpm: null,
      sampleCount: 0,
      zones,
      moderateMin: 0,
    };
  }

  const sorted = cleanHrSamples(samples);

  if (sorted.length === 0) {
    return {
      strainPct: 0,
      strainIndex: 0,
      rawTrimp: 0,
      maxHrUsed: maxHr,
      restingHrUsed: restingHr,
      peakBpm: null,
      avgBpm: null,
      sampleCount: 0,
      zones,
      moderateMin: 0,
    };
  }

  const meter = createEffortMeter(restingHr, maxHr, options.sex);
  let peakBpm = 0;
  let weightedBpmSum = 0;
  let totalWeightMin = 0;
  for (const s of sorted) if (s.bpm > peakBpm) peakBpm = s.bpm;
  forEachHrSlice(sorted, (bpm, sliceSec) => {
    const minutes = sliceSec / 60;
    weightedBpmSum += bpm * minutes;
    totalWeightMin += minutes;
    meter.add(bpm, minutes);
  });
  const effort = meter.result();

  // On the ordinary ceiling of 240 a 45-60m run (~60-120 TRIMP) scores 57-78% (12-16).
  const { strainPct, strainIndex } = strainFromTrimp(
    effort.trimp,
    options.ceilingTrimp,
  );

  return {
    strainPct,
    strainIndex,
    rawTrimp: effort.rawTrimp,
    maxHrUsed: maxHr,
    restingHrUsed: restingHr,
    peakBpm,
    avgBpm: totalWeightMin > 0 ? Math.round(weightedBpmSum / totalWeightMin) : null,
    sampleCount: sorted.length,
    zones: effort.zones,
    moderateMin: effort.moderateMin,
  };
}
