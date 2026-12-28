import { dedupeStoredWorkouts } from '../domain/dedupe.js';
import type { WorkoutRecord } from '../domain/types.js';
import { fitnessAgeFor, friendVo2, VO2_MAX_MIN_PLAUSIBLE } from './friendNorms.js';
import { estimateMaxHr } from './strain.js';
import { clamp, round1 } from './stats.js';

export type CardioFitnessRating = 'superior' | 'excellent' | 'good' | 'fair' | 'poor';
export type CardioFitnessMethod = 'running_calibrated' | 'walking_calibrated' | 'insufficient';

export interface Vo2NormRange {
  normMid: number;
  fairMin: number;
  goodMin: number;
  excellentMin: number;
  superiorMin: number;
}

export interface WorkoutVo2Estimate {
  vo2Max: number;
  method: 'running_calibrated' | 'walking_calibrated';
  /** Set for a walk by someone under `WALK_TEST_TESTED_FROM_AGE`. */
  roughEstimate?: true;
}

export interface WorkoutVo2Evaluation {
  estimate: WorkoutVo2Estimate | null;
  /** True only when a flat-eligible run/walk meets all pace/HR/duration guards but is excluded by hills/grade. */
  excludedByElevation: boolean;
}

export interface WorkoutVo2Context {
  actualAge: number;
  sex: 'male' | 'female' | 'other';
  maxHrUsed: number;
  restingHrUsed: number;
  weightKg?: number | null;
}

export interface CardioFitnessResult {
  vo2Max: number | null;
  rating: CardioFitnessRating | null;
  fitnessAge: number | null;
  actualAge: number;
  /** Negative means estimated fitness age is younger than actual chronological age. */
  ageDelta: number | null;
  method: CardioFitnessMethod;
  /**
   * Set when the VO2 max comes from walks by someone under `WALK_TEST_TESTED_FROM_AGE`. It is only
   * shown, as rough: rating and fitness age stay null, and `trustedVo2Max` leaves it out.
   */
  roughEstimate?: true;
  /** Number of qualifying outdoor sessions (runs or brisk walks) used for calibration. */
  calibratedRunsCount: number;
  /** Number of otherwise-qualifying runs/walks excluded from VO2 calibration due to hilly/steep terrain. */
  excludedHillyWorkoutsCount?: number;
  maxHrUsed: number;
  restingHrUsed: number | null;
  normRange: Vo2NormRange;
}

const VO2_EWMA_ALPHA = 0.3;
const VO2_EWMA_MAX_STEP = 2.5;
const VO2_EWMA_MAX_SESSIONS = 10;

/**
 * Smooths single-session VO2 max estimates in chronological order (oldest -> newest)
 * using a clamped EWMA (α = 0.30, single-session step capped at ±2.5 mL/kg/min).
 * Anchors the first 2 sessions via their mean so early cold-start variance stays stable
 * while progressive fitness gains track faster than an unweighted 5-session median.
 */
export function aggregateVo2MaxEwma(chronologicalValues: number[]): number {
  if (chronologicalValues.length === 0) return 0;
  if (chronologicalValues.length === 1) return chronologicalValues[0];
  let ewma = (chronologicalValues[0] + chronologicalValues[1]) / 2;
  for (let i = 2; i < chronologicalValues.length; i++) {
    const step = clamp(chronologicalValues[i] - ewma, -VO2_EWMA_MAX_STEP, VO2_EWMA_MAX_STEP);
    ewma += VO2_EWMA_ALPHA * step;
  }
  return ewma;
}

/**
 * Sanitizes reported cumulative elevation gain/loss (meters) against sensor glitches:
 * ignores null/negative values, values > 10000 m, and physically impossible spikes where
 * elevation change exceeds horizontal workout distance (> 100% average slope over >= 1.5 km).
 */
function sanitizeElevationM(val: number | null | undefined, distanceM: number): number | null {
  if (val == null || !Number.isFinite(val) || val < 0 || val > 10000) return null;
  if (val > distanceM) return null;
  return val;
}

/**
 * Determines whether a workout's terrain is too hilly/steep for flat-ground ACSM running or
 * Rockport walking VO2 max calibration.
 *
 * Guards, applied in order:
 *  - Legacy / missing elevation (`gain == null && loss == null`) always returns `false`.
 *  - GPS altitude spikes (`> distanceM`) are ignored rather than disqualifying flat runs.
 *  - Guard 1 (Cumulative climb/descent): tolerant of 10–25 m/km GPS/bridge noise on flat city
 *    runs, excluding loops/hills with `> 30 m/km & >= 50 m` (running) or `> 25 m/km & >= 40 m` (walking).
 *  - Guard 2 (One-way net grade): when both plausible gain and loss exist, excludes sustained
 *    one-way climbs AND steep downhills (`|gain - loss| / distance > 2.0%` & `>= 50 m` running / `>= 40 m` walking)
 *    that would otherwise underestimate (uphill) or falsely inflate (downhill) VO2 max.
 */
export function isHillyForVo2(
  w: Pick<WorkoutRecord, 'distanceM' | 'elevationGainM' | 'elevationLossM'>,
  mode: 'running' | 'walking',
): boolean {
  if (w.distanceM == null || !Number.isFinite(w.distanceM) || w.distanceM <= 0) return false;
  const gain = sanitizeElevationM(w.elevationGainM, w.distanceM);
  const loss = sanitizeElevationM(w.elevationLossM, w.distanceM);
  if (gain == null && loss == null) return false;

  const distKm = w.distanceM / 1000;
  const maxPerKm = mode === 'running' ? 30 : 25;
  const minAbsM = mode === 'running' ? 50 : 40;

  if (gain != null && gain >= minAbsM && gain / distKm > maxPerKm) {
    return true;
  }
  if (loss != null && loss >= minAbsM && loss / distKm > maxPerKm) {
    return true;
  }

  if (gain != null && loss != null) {
    const netDeltaM = Math.abs(gain - loss);
    const netGradePct = (netDeltaM / w.distanceM) * 100;
    if (netDeltaM >= minAbsM && netGradePct > 2.0) {
      return true;
    }
  }

  return false;
}

/**
 * Safeguard against forgotten stop-watch timers / long idle tails:
 * When the wearable reports HR zone durations, require active HR zones to cover at least
 * `minRatio` of recorded workout time (65% for running, 35% for brisk walking since
 * 30–45% HRR brisk walks naturally hover near the 50% HRmax warm-up boundary).
 */
function hasSufficientActiveZoneCoverage(w: WorkoutRecord, minRatio: number): boolean {
  const z = w.zonesSec;
  if (!z) return true;
  const totalZoneSec =
    (Number.isFinite(z.warmup) ? z.warmup : 0) +
    (Number.isFinite(z.fatBurn) ? z.fatBurn : 0) +
    (Number.isFinite(z.aerobic) ? z.aerobic : 0) +
    (Number.isFinite(z.anaerobic) ? z.anaerobic : 0) +
    (Number.isFinite(z.extreme) ? z.extreme : 0);
  // Zero across all buckets means the wearable/stream did not export zone durations.
  if (totalZoneSec <= 0) return true;
  return totalZoneSec / w.durationSec >= minRatio;
}

/** Oxygen cost of running on the flat, mL/kg per metre (ACSM running equation), at every speed. */
const RUNNING_O2_COST_PER_M = 0.2;
/** Youngest age of the people the walk test was built on, 30 to 69 (Kline et al. 1987, PubMed 3600239). */
const WALK_TEST_TESTED_FROM_AGE = 30;
/**
 * Youngest age that gets a VO2 max from a walk at all. From here to `WALK_TEST_TESTED_FROM_AGE` it
 * is a rough estimate: studies in college students disagree, and one reads it 16 to 23 % too high
 * (links in docs/algorithms.md).
 */
const WALK_TEST_MIN_AGE = 18;

/**
 * Estimates single-session VO2 max (mL/kg/min) for a qualifying flat outdoor workout:
 *   - Flat outdoor running (>= 15 min, >= 1.5 km, 90–350 m/min ≈ 5.4–21 km/h, 55–98% HRR,
 *     cadence >= 115 spm when reported, flat terrain): ACSM running equation
 *     `3.5 + (0.200 * speed) / %HRR`.
 *   - Flat outdoor brisk walking (>= 15 min, >= 1.6 km / 1 mile, 83–125 m/min ≈ 5.0–7.5 km/h,
 *     30–85% HRR, flat terrain, age 18 or over, rough under 30): Kline et al. (1987) Rockport 1-Mile Walk Test equation.
 *
 * `estimate` is null when the workout does not qualify or fails the forgotten-timer, elevation or
 * sanity guards. `excludedByElevation` is true when an otherwise qualifying run or walk was
 * dropped only because of hills, so the UI can say why it was not counted.
 */
export function evaluateWorkoutVo2Detailed(
  w: WorkoutRecord,
  ctx: WorkoutVo2Context,
): WorkoutVo2Evaluation {
  const none: WorkoutVo2Evaluation = { estimate: null, excludedByElevation: false };
  if (
    w.avgHr == null ||
    !Number.isFinite(w.avgHr) ||
    !Number.isFinite(w.durationSec) ||
    w.durationSec <= 0 ||
    w.distanceM == null ||
    !Number.isFinite(w.distanceM) ||
    w.distanceM <= 0
  ) {
    return none;
  }

  if (
    !Number.isFinite(ctx.restingHrUsed) ||
    ctx.restingHrUsed < 30 ||
    ctx.restingHrUsed >= ctx.maxHrUsed - 20
  ) {
    return none;
  }

  const speedMPerMin = w.distanceM / (w.durationSec / 60);
  if (!Number.isFinite(speedMPerMin)) return none;

  const pctHrr = (w.avgHr - ctx.restingHrUsed) / (ctx.maxHrUsed - ctx.restingHrUsed);
  if (!Number.isFinite(pctHrr)) return none;

  const sportText = `${w.category} ${w.sportKey}`.toLowerCase();

  // Mode 1: Flat outdoor running (includes easy / slow jogging >= 90 m/min ≈ 5.4 km/h)
  const isFlatOutdoorRun =
    sportText.includes('running') &&
    !/(trail|indoor|treadmill|mountain|cross_country|hike|walk)/.test(sportText);
  if (isFlatOutdoorRun) {
    if (!hasSufficientActiveZoneCoverage(w, 0.65)) return none;
    if (w.durationSec < 900 || w.distanceM < 1500) return none;
    if (!(speedMPerMin >= 90 && speedMPerMin <= 350)) return none;
    if (
      w.avgCadence != null &&
      Number.isFinite(w.avgCadence) &&
      w.avgCadence > 0 &&
      w.avgCadence < 115
    ) {
      return none;
    }
    if (!(pctHrr >= 0.55 && pctHrr <= 0.98)) return none;
    if (isHillyForVo2(w, 'running')) {
      return { estimate: null, excludedByElevation: true };
    }

    const vo2Run = clamp(3.5 + (RUNNING_O2_COST_PER_M * speedMPerMin) / pctHrr, VO2_MAX_MIN_PLAUSIBLE, 78);
    if (!Number.isFinite(vo2Run)) return none;
    return {
      estimate: { vo2Max: round1(vo2Run), method: 'running_calibrated' },
      excludedByElevation: false,
    };
  }

  // Mode 2: Flat outdoor brisk walking (Kline et al. 1987 Rockport 1-Mile Walk Test)
  const isFlatOutdoorWalk =
    sportText.includes('walk') &&
    !/(indoor|treadmill|trail|mountain|hike)/.test(sportText);
  if (isFlatOutdoorWalk) {
    if (!hasSufficientActiveZoneCoverage(w, 0.35)) return none;
    if (w.durationSec < 900 || w.distanceM < 1600) return none;
    if (!(speedMPerMin >= 83 && speedMPerMin <= 125)) return none;
    if (!(pctHrr >= 0.3 && pctHrr <= 0.85)) return none;
    // The equation needs a real body weight, so none is made up.
    if (
      ctx.actualAge < WALK_TEST_MIN_AGE ||
      ctx.weightKg == null ||
      !Number.isFinite(ctx.weightKg) ||
      ctx.weightKg < 30 ||
      ctx.weightKg > 250
    ) {
      return none;
    }
    if (isHillyForVo2(w, 'walking')) {
      return { estimate: null, excludedByElevation: true };
    }

    const weightLb = ctx.weightKg * 2.20462262;
    const sexCoef = ctx.sex === 'male' ? 1 : ctx.sex === 'female' ? 0 : 0.5;
    const mileTimeMin = 1609.344 / speedMPerMin;
    const vo2Walk =
      132.853 -
      0.0769 * weightLb -
      0.3877 * ctx.actualAge +
      6.315 * sexCoef -
      3.2649 * mileTimeMin -
      0.1565 * w.avgHr;
    if (!Number.isFinite(vo2Walk)) return none;
    return {
      estimate: {
        vo2Max: round1(clamp(vo2Walk, VO2_MAX_MIN_PLAUSIBLE, 62)),
        method: 'walking_calibrated',
        ...(ctx.actualAge < WALK_TEST_TESTED_FROM_AGE ? { roughEstimate: true as const } : {}),
      },
      excludedByElevation: false,
    };
  }

  return none;
}

/** The VO2 max to calculate with (body age, calories): null when there is none or only a rough one. */
export function trustedVo2Max(fitness: CardioFitnessResult): number | null {
  return fitness.roughEstimate ? null : fitness.vo2Max;
}

/**
 * Estimates VO2 max (mL/kg/min) and FRIEND Registry Fitness Age strictly from real outdoor
 * aerobic exercise (no resting-HR-only guessing):
 *   1. Priority 1 (`running_calibrated`): chronological clamped EWMA of ACSM running
 *      calibration across up to the latest 10 qualifying flat outdoor runs.
 *   2. Priority 2 (`walking_calibrated`): chronological clamped EWMA of Rockport 1-Mile Walk
 *      calibration across up to the latest 10 qualifying brisk flat outdoor walks when no
 *      qualifying runs exist. Under 30 this is a rough VO2 max with no rating or Fitness Age.
 *   3. `insufficient`: returns null VO2 max / Fitness Age so the UI prompts outdoor cardio
 *      instead of fabricating an inflated resting-HR-ratio score.
 */
export function calculateCardioFitness(input: {
  age: number;
  sex: 'male' | 'female' | 'other';
  customMaxHr?: number | null;
  weightKg?: number | null;
  restingHrBaseline: number | null;
  workouts: WorkoutRecord[];
}): CardioFitnessResult {
  const rawAge = Number.isFinite(input.age) ? input.age : 30;
  const actualAge = Math.min(100, Math.max(12, Math.round(rawAge)));
  const maxHrUsed = estimateMaxHr(actualAge, input.customMaxHr);
  const rhr = input.restingHrBaseline;

  // FRIEND percentiles for this age and sex. The five labels between them are the app's own choice.
  const normRange: Vo2NormRange = {
    normMid: round1(friendVo2(actualAge, input.sex, 50)),
    fairMin: round1(friendVo2(actualAge, input.sex, 20)),
    goodMin: round1(friendVo2(actualAge, input.sex, 40)),
    excellentMin: round1(friendVo2(actualAge, input.sex, 60)),
    superiorMin: round1(friendVo2(actualAge, input.sex, 80)),
  };

  if (rhr == null || !Number.isFinite(rhr) || rhr < 30 || rhr >= maxHrUsed - 20) {
    return {
      vo2Max: null,
      rating: null,
      fitnessAge: null,
      actualAge,
      ageDelta: null,
      method: 'insufficient',
      calibratedRunsCount: 0,
      excludedHillyWorkoutsCount: 0,
      maxHrUsed,
      restingHrUsed: null,
      normRange,
    };
  }

  const restingHrUsed = round1(rhr);
  const ctx: WorkoutVo2Context = {
    actualAge,
    sex: input.sex,
    maxHrUsed,
    restingHrUsed,
    weightKg: input.weightKg,
  };

  // Evaluate newest-first over deduplicated workouts, collecting up to 10 newest qualifying
  // runs and up to 10 newest qualifying brisk walks independently, while counting
  // elevation-excluded sessions across the window. Reverse to chronological (oldest -> newest)
  // before EWMA smoothing so recent workouts carry the highest weight.
  const sortedWorkouts = dedupeStoredWorkouts(input.workouts);
  const validRunVo2sNewestFirst: number[] = [];
  const validWalkVo2sNewestFirst: number[] = [];
  let excludedHillyWorkoutsCount = 0;

  for (const w of sortedWorkouts) {
    const evalResult = evaluateWorkoutVo2Detailed(w, ctx);
    if (evalResult.excludedByElevation) {
      excludedHillyWorkoutsCount += 1;
      continue;
    }
    const est = evalResult.estimate;
    if (!est) continue;
    if (est.method === 'running_calibrated') {
      if (validRunVo2sNewestFirst.length < VO2_EWMA_MAX_SESSIONS) {
        validRunVo2sNewestFirst.push(est.vo2Max);
      }
    } else if (validWalkVo2sNewestFirst.length < VO2_EWMA_MAX_SESSIONS) {
      validWalkVo2sNewestFirst.push(est.vo2Max);
    }
  }

  let vo2Max: number;
  let method: CardioFitnessMethod;
  let calibratedRunsCount: number;
  if (validRunVo2sNewestFirst.length > 0) {
    vo2Max = round1(aggregateVo2MaxEwma([...validRunVo2sNewestFirst].reverse()));
    method = 'running_calibrated';
    calibratedRunsCount = validRunVo2sNewestFirst.length;
  } else if (validWalkVo2sNewestFirst.length > 0) {
    vo2Max = round1(aggregateVo2MaxEwma([...validWalkVo2sNewestFirst].reverse()));
    method = 'walking_calibrated';
    calibratedRunsCount = validWalkVo2sNewestFirst.length;
  } else {
    return {
      vo2Max: null,
      rating: null,
      fitnessAge: null,
      actualAge,
      ageDelta: null,
      method: 'insufficient',
      calibratedRunsCount: 0,
      excludedHillyWorkoutsCount,
      maxHrUsed,
      restingHrUsed,
      normRange,
    };
  }

  if (method === 'walking_calibrated' && actualAge < WALK_TEST_TESTED_FROM_AGE) {
    return {
      vo2Max,
      rating: null,
      fitnessAge: null,
      actualAge,
      ageDelta: null,
      method,
      roughEstimate: true,
      calibratedRunsCount,
      excludedHillyWorkoutsCount,
      maxHrUsed,
      restingHrUsed,
      normRange,
    };
  }

  const fitnessAge = fitnessAgeFor(vo2Max, actualAge, input.sex);
  const ageDelta = fitnessAge - actualAge;

  // Compare directly against displayed `normRange` boundaries so badge and scale always agree.
  let rating: CardioFitnessRating;
  if (vo2Max >= normRange.superiorMin) rating = 'superior';
  else if (vo2Max >= normRange.excellentMin) rating = 'excellent';
  else if (vo2Max >= normRange.goodMin) rating = 'good';
  else if (vo2Max >= normRange.fairMin) rating = 'fair';
  else rating = 'poor';

  return {
    vo2Max,
    rating,
    fitnessAge,
    actualAge,
    ageDelta,
    method,
    calibratedRunsCount,
    excludedHillyWorkoutsCount,
    maxHrUsed,
    restingHrUsed,
    normRange,
  };
}
