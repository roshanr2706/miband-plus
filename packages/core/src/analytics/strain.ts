import type { HeartRateSample, StrengthSession } from '../domain/types.js';
import type { HrZoneMethod } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import { hrZoneBounds, hrZoneOf } from './hrZones.js';

export interface HrZonesMinutes {
  zone1: number; // 50-60% (Warm-up / Easy)
  zone2: number; // 60-70% (Aerobic / Fat burn)
  zone3: number; // 70-80% (Tempo)
  zone4: number; // 80-90% (Threshold)
  zone5: number; // 90%+ (Anaerobic / VO2max)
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
  /** Minutes per zone, by the user's zone method (see `hrZones.ts`). */
  zones: HrZonesMinutes;
  /** Lowest bpm of zones 1–5. */
  zoneBounds: number[];
}

export interface StrainOptions {
  age: number;
  sex: 'male' | 'female' | 'other';
  customMaxHr?: number | null;
  restingHr?: number | null;
  /** TRIMP that counts as 100 % for this person (see `resolveStrainCeiling`). */
  ceilingTrimp?: number;
  zoneMethod?: HrZoneMethod;
  /** Logged strength sessions in the same period; see `liftingTrimp`. */
  strength?: ReadonlyArray<Pick<StrengthSession, 'startTime' | 'endTime' | 'effort'>>;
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

/** Days of workouts (ending on the evaluated date, inclusive) searched for an observed max HR. */
export const OBSERVED_MAX_HR_WINDOW_DAYS = 60;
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
 * Today and Trends both call this with workouts they already load (Today loads 60 days back,
 * Trends 60 days before its first evaluated date), so a given date resolves to the same max HR on
 * both screens without extra database queries.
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
 * - `short_sleep` / `poor_sleep`: slept, but too little or too broken to clear everything.
 * - `awake`: the band was worn and there was no sleep, so everything is carried.
 * - `not_worn`: the band was off long enough to have missed a sleep. Nothing is carried.
 * - `unknown`: the data is not in yet, or it looks like a sleep that did not sync. Nothing is carried.
 */
export type CarryStatus =
  | 'rested'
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

/** Load per minute at a share of heart rate reserve (see `calculateDailyStrain`). */
function trimpPerMin(hrr: number, a: number, k: number): number {
  if (hrr <= 0.25) return 0;
  // Smooth quadratic ramp from light daily movement (0.25 HRR, weight 0.12)
  // up to full Banister aerobic load (0.50 HRR, weight 1.0) to avoid step discontinuities.
  const rampT = Math.min(1, (hrr - 0.25) / 0.25);
  return (0.12 + 0.88 * rampT * rampT) * hrr * a * Math.exp(k * hrr);
}

/**
 * Load of a strength session from how hard it felt: effort 1–10 is read as 10–100 % of heart rate
 * reserve for its whole length. Session effort times minutes is the usual way to measure lifting
 * load (Foster 2001, McGuigan 2004); wrist heart rate reads too low while gripping a bar, and
 * lifting raises it less than the work deserves.
 */
export function liftingTrimp(effort: number, minutes: number, sex: StrainOptions['sex']): number {
  const { a, k } = trimpCoefficients(sex);
  return minutes * trimpPerMin(effort / 10, a, k);
}

/**
 * Computes daily cardiovascular strain using Banister's exponential TRIMP model:
 *   %HRR = clamp((HR - RHR) / max(40, HRmax - RHR), 0, 1.05)
 *   dTRIMP = dt_min * weight * %HRR * a * exp(k * %HRR)
 * with sex-specific `a`/`k` (male 0.64/1.92, female 0.86/1.67, other 0.75/1.80).
 *
 * Only samples above 25% HRR count; `weight` ramps quadratically from 0.12 at 25% HRR to 1.0
 * at 50% HRR so light movement adds a little without a step. A sample covers the gap since the
 * previous one (at most 10 min, midpoint HR for gaps over 1 min); a gap over 15 minutes is
 * treated as off-wrist and credits one minute. The day's TRIMP is log-compressed to a 0–100%
 * strain (`ln(1 + T/14) / ln(1 + 240/14)`) and a 0–21 index. Also returns zone minutes
 * (see `hrZones.ts`). A rated strength session counts for at least its `liftingTrimp`: only the
 * part heart rate missed is added. See docs/algorithms.md.
 */
export function calculateDailyStrain(
  samples: HeartRateSample[],
  options: StrainOptions,
): StrainResult {
  const maxHr = estimateMaxHr(options.age, options.customMaxHr);
  const maxValidRhr = Math.min(130, maxHr - 20);
  const restingHr =
    options.restingHr != null &&
    Number.isFinite(options.restingHr) &&
    options.restingHr >= 30 &&
    options.restingHr <= maxValidRhr
      ? options.restingHr
      : 60;
  const hrrSpan = Math.max(40, maxHr - restingHr);

  // Banister (1991) sex-specific TRIMP coefficients:
  // male: 0.64 * exp(1.92 * %HRR), female: 0.86 * exp(1.67 * %HRR), neutral midpoint: 0.75 * exp(1.80 * %HRR)
  const { a, k } = trimpCoefficients(options.sex);

  const zones: HrZonesMinutes = { zone1: 0, zone2: 0, zone3: 0, zone4: 0, zone5: 0 };

  const zoneBounds = hrZoneBounds(maxHr, restingHr, options.zoneMethod);
  const lifts = (options.strength ?? [])
    .filter((s) => s.effort != null && s.endTime > s.startTime)
    .map((s) => ({
      ...s,
      felt: liftingTrimp(s.effort as number, (s.endTime - s.startTime) / 60, options.sex),
      fromHr: 0,
    }));

  // Fast-path pre-sorted, valid, strictly increasing DB rows without allocating a Map or sorting.
  let isCleanAndStrictlyIncreasing = true;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (
      !Number.isFinite(s.timestamp) ||
      s.timestamp < 0 ||
      !Number.isFinite(s.bpm) ||
      s.bpm < 25 ||
      s.bpm > 240
    ) {
      isCleanAndStrictlyIncreasing = false;
      break;
    }
    if (i > 0 && s.timestamp <= samples[i - 1].timestamp) {
      isCleanAndStrictlyIncreasing = false;
      break;
    }
  }
  let sorted: HeartRateSample[];
  if (isCleanAndStrictlyIncreasing) {
    sorted = samples;
  } else {
    // Deduplicate identical timestamps (keeping highest BPM per second) before integrating.
    const dedupedByTs = new Map<number, HeartRateSample>();
    for (const s of samples) {
      if (
        !Number.isFinite(s.timestamp) ||
        s.timestamp < 0 ||
        !Number.isFinite(s.bpm) ||
        s.bpm < 25 ||
        s.bpm > 240
      ) {
        continue;
      }
      const prev = dedupedByTs.get(s.timestamp);
      if (!prev || s.bpm > prev.bpm) {
        dedupedByTs.set(s.timestamp, s);
      }
    }
    sorted = [...dedupedByTs.values()].sort((a, b) => a.timestamp - b.timestamp);
  }

  let totalTrimp = 0;
  let peakBpm = 0;
  let weightedBpmSum = 0;
  let totalWeightMin = 0;

  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (s.bpm > peakBpm) peakBpm = s.bpm;

    const inferBoundaryMin = (): number => {
      const next = sorted[i + 1];
      if (next) {
        const nextGap = next.timestamp - s.timestamp;
        if (nextGap > 0 && nextGap < 60) return nextGap / 60;
      }
      return 1;
    };

    let dtMin = i === 0 ? inferBoundaryMin() : 1;
    let effectiveBpm = s.bpm;
    if (i > 0) {
      const gapSec = s.timestamp - sorted[i - 1].timestamp;
      if (gapSec <= 0) continue;
      if (gapSec > 900) {
        // Off-wrist gap (> 15 min): credit only a single slice (inferred for 1s bursts, else 1 min)
        dtMin = inferBoundaryMin();
      } else {
        dtMin = Math.min(10, gapSec / 60);
        // For multi-minute periodic gaps, use midpoint HR so isolated spikes don't inflate the whole interval
        if (gapSec > 60) {
          effectiveBpm = (sorted[i - 1].bpm + s.bpm) / 2;
        }
      }
    }

    weightedBpmSum += effectiveBpm * dtMin;
    totalWeightMin += dtMin;

    const hrr = Math.max(0, Math.min(1.05, (effectiveBpm - restingHr) / hrrSpan));
    const zone = hrZoneOf(effectiveBpm, maxHr, restingHr, options.zoneMethod);
    if (zone > 0) zones[`zone${zone}` as keyof HrZonesMinutes] += dtMin;

    const trimp = dtMin * trimpPerMin(hrr, a, k);
    totalTrimp += trimp;
    for (const l of lifts) {
      if (s.timestamp >= l.startTime && s.timestamp <= l.endTime) l.fromHr += trimp;
    }
  }
  for (const l of lifts) totalTrimp += Math.max(0, l.felt - l.fromHr);

  // Logarithmic compression calibrated to physiological daily TRIMP ranges:
  // Quiet office day (~5-10 TRIMP) -> 10-18% (2-4), 45-60m run (~60-120 TRIMP) -> 56-75% (12-16)
  const { strainPct, strainIndex } = strainFromTrimp(totalTrimp, options.ceilingTrimp);

  return {
    strainPct,
    strainIndex,
    rawTrimp: Math.round(totalTrimp * 10) / 10,
    maxHrUsed: maxHr,
    restingHrUsed: restingHr,
    peakBpm: sorted.length > 0 ? peakBpm : null,
    avgBpm: totalWeightMin > 0 ? Math.round(weightedBpmSum / totalWeightMin) : null,
    sampleCount: sorted.length,
    zoneBounds,
    zones: {
      zone1: Math.round(zones.zone1),
      zone2: Math.round(zones.zone2),
      zone3: Math.round(zones.zone3),
      zone4: Math.round(zones.zone4),
      zone5: Math.round(zones.zone5),
    },
  };
}
