import type { HeartRateSample } from '../domain/types.js';
import { friendVo2, VO2_MAX_MIN_PLAUSIBLE } from './friendNorms.js';
import { estimateMaxHr } from './strain.js';

export interface EnergyProfile {
  age: number;
  sex: 'male' | 'female' | 'other';
  heightCm: number | null;
  weightKg: number | null;
  customMaxHr?: number | null;
}

export interface HrEnergyResult {
  /** Active energy above resting metabolism, estimated from heart rate + non-exercise step NEAT (kcal) */
  activeKcal: number;
  /** Non-exercise walking NEAT portion included in activeKcal (kcal) */
  neatKcal?: number;
  /** Minutes spent above the Flex-HR threshold */
  activeMinutes: number;
  /** Minutes of heart-rate coverage used in the estimate */
  coverageMinutes: number;
  flexHr: number;
}

/**
 * Mifflin–St Jeor (1990) resting metabolic rate, kcal/day.
 * Returns null when height or weight is missing.
 */
export function calculateBmrKcal(profile: EnergyProfile): number | null {
  if (
    profile.heightCm == null ||
    profile.weightKg == null ||
    !Number.isFinite(profile.heightCm) ||
    !Number.isFinite(profile.weightKg) ||
    profile.heightCm <= 0 ||
    profile.weightKg <= 0
  ) {
    return null;
  }
  const safeAge = Number.isFinite(profile.age) ? Math.min(100, Math.max(12, profile.age)) : 30;
  const base = 10 * profile.weightKg + 6.25 * profile.heightCm - 5 * safeAge;
  if (profile.sex === 'male') return Math.round(base + 5);
  if (profile.sex === 'female') return Math.round(base - 161);
  return Math.round(base - 78);
}

/** Share of a day's energy used to digest food: about 10 %, range 5 to 15 % (Westerterp 2004). */
const DIGESTION_SHARE = 0.1;

/**
 * Total burn for a day, kcal: resting plus active burn, plus the share used for digesting food.
 * Null when resting burn is unknown (no height or weight).
 */
export function totalBurnKcal(bmrKcal: number | null, activeKcal: number): number | null {
  return bmrKcal == null ? null : Math.round((bmrKcal + activeKcal) / (1 - DIGESTION_SHARE));
}

/**
 * Median VO2 max (mL/kg/min) for an age and sex from the FRIEND registry (`friendVo2`). Used in
 * Keytel (2005) equation 2 when no VO2 max has been calibrated from outdoor workouts.
 */
export function estimateFriendMedianVo2(age: number, sex: EnergyProfile['sex']): number {
  return friendVo2(age, sex, 50);
}

/**
 * Keytel et al. (2005), J Sports Sci 23(3):289–297 Equation 2 — energy expenditure from HR,
 * VO2 max, weight and age, in kcal/min. Always uses the VO2max-inclusive equation (higher R²
 * and strictly positive weight coefficient for both sexes), substituting the age- and
 * sex-matched FRIEND Registry median VO2 max when calibrated VO2 max is unavailable.
 */
export function keytelKcalPerMin(
  hr: number,
  weightKg: number,
  age: number,
  sex: EnergyProfile['sex'],
  vo2Max?: number | null,
): number {
  const effectiveVo2 =
    vo2Max != null && Number.isFinite(vo2Max) && vo2Max >= VO2_MAX_MIN_PLAUSIBLE && vo2Max <= 85
      ? vo2Max
      : estimateFriendMedianVo2(age, sex);
  const male = -95.7735 + 0.634 * hr + 0.404 * effectiveVo2 + 0.394 * weightKg + 0.271 * age;
  const female = -59.3954 + 0.45 * hr + 0.38 * effectiveVo2 + 0.103 * weightKg + 0.274 * age;
  const kj = sex === 'male' ? male : sex === 'female' ? female : (male + female) / 2;
  return kj / 4.184;
}

const OFF_WRIST_GAP_SEC = 15 * 60;
const MAX_PERIODIC_INTERVAL_SEC = 10 * 60;
const FLEX_HR_RAMP_BPM = 12;
const FLEX_HR_STEPS_PER_MIN_EST = 95;
const NEAT_KCAL_PER_STEP_AT_70KG = 0.032;

export interface SleepInterval {
  startTime: number;
  endTime: number;
}

/** Steps per clock minute, and the time spans known to be exercise. */
export interface MovementData {
  minuteSteps?: Array<{ ts: number; steps: number }>;
  /** Used only when there are no minute steps; each hour is spread evenly. */
  hourlySteps?: Array<{ ts: number; steps: number }>;
  /** Logged workouts and activities the user confirmed: heart rate is trusted in full. */
  exercise?: SleepInterval[];
}

/** Heart rate reserve where walking turns into exercise; the heart-rate weight ramps around it. */
const TRANSITION_HRR = 0.5;
const TRANSITION_HALF_WIDTH = 0.1;
/** Average steps per minute that count as standing still and as walking. */
const CADENCE_STILL = 30;
const CADENCE_WALKING = 60;
/** Steps in a quarter of an hour that show the person was on their feet. */
const ON_FEET_STEPS = 50;
/**
 * Energy of light work on your feet above rest, in METs, before any steps. The 2024 Compendium of
 * Physical Activities gives 1.8 METs for light standing work and 2 for very slow walking.
 */
const LIGHT_WORK_NET_MET = 1;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Running step totals by minute, so any span is one subtraction. No step data counts as no steps. */
function stepCounter(movement: MovementData): (from: number, to: number) => number {
  const perMinute = new Map<number, number>();
  if (movement.minuteSteps && movement.minuteSteps.length > 0) {
    for (const m of movement.minuteSteps) {
      const k = Math.floor(m.ts / 60);
      perMinute.set(k, (perMinute.get(k) ?? 0) + m.steps);
    }
  } else {
    for (const h of movement.hourlySteps ?? []) {
      const start = Math.floor(h.ts / 60);
      for (let i = 0; i < 60; i++) perMinute.set(start + i, h.steps / 60);
    }
  }
  if (perMinute.size === 0) return () => 0;
  let first = Infinity;
  let last = -Infinity;
  for (const k of perMinute.keys()) {
    if (k < first) first = k;
    if (k > last) last = k;
  }
  const total = [0];
  for (let k = first; k <= last; k++) total.push(total[k - first] + (perMinute.get(k) ?? 0));
  const upTo = (sec: number) => {
    const pos = Math.max(0, Math.min(total.length - 1, sec / 60 - first));
    const i = Math.floor(pos);
    return total[i] + (pos - i) * ((total[i + 1] ?? total[i]) - total[i]);
  };
  return (from, to) => Math.max(0, upTo(to) - upTo(from));
}

/**
 * Flex-HR method (Spurr et al. 1988; Ceesay et al. 1989) + non-exercise step NEAT:
 * - Flex HR = max(95, round(RHR + 30% HRR)), avoiding sedentary/postural/caffeine HR inflation,
 *   with a smooth 12 bpm ramp-in to Keytel (2005) Equation 2 active burn above BMR.
 * - Below Flex HR, low-intensity everyday walking is credited via non-exercise step NEAT
 *   (`nonExerciseSteps = max(0, dailySteps - steppingActiveMinutes * 95)`), excluding non-step
 *   workout intervals (e.g. cycling/swimming/strength) so bike rides never wipe out walking NEAT.
 * - Off-wrist gaps (> 15 min) count as 1 min at current HR; periodic intervals (<= 15 min)
 *   integrate up to 10 min (matching strain.ts) using midpoint HR.
 * - Confirmed sleep intervals are excluded from active burn so nocturnal elevated HR never
 *   credits exercise calories while asleep.
 * - With `movement`, heart rate above Flex HR is checked against steps, minute by minute, as in the
 *   branched model of Brage et al. (2004): both high = heart rate, one high = half each, both low =
 *   movement only. Heart rate alone overestimates, because a long shift, stress, caffeine or lack of
 *   sleep raise it without exercise. Logged and confirmed exercise always uses heart rate.
 */
export function calculateHrEnergy(
  samples: HeartRateSample[],
  profile: EnergyProfile,
  restingHr: number | null,
  calibratedVo2Max?: number | null,
  sleepIntervals?: SleepInterval[],
  dailySteps?: number | null,
  nonStepWorkoutIntervals?: SleepInterval[],
  movement?: MovementData,
): HrEnergyResult | null {
  if (
    profile.weightKg == null ||
    !Number.isFinite(profile.weightKg) ||
    profile.weightKg <= 0 ||
    samples.length === 0
  ) {
    return null;
  }
  const weight = profile.weightKg;
  const safeAge = Number.isFinite(profile.age) ? Math.min(100, Math.max(12, profile.age)) : 30;
  const maxHr = estimateMaxHr(safeAge, profile.customMaxHr);
  const maxValidRhr = Math.min(130, maxHr - 20);
  const rhr =
    restingHr != null &&
    Number.isFinite(restingHr) &&
    restingHr >= 30 &&
    restingHr <= maxValidRhr
      ? restingHr
      : 60;
  const flexHr = Math.max(95, Math.round(rhr + 0.3 * Math.max(40, maxHr - rhr)));

  const fallbackHeight = profile.sex === 'female' ? 158 : 170;
  const safeHeight =
    profile.heightCm != null && Number.isFinite(profile.heightCm) && profile.heightCm > 0
      ? profile.heightCm
      : fallbackHeight;
  const bmrDay =
    calculateBmrKcal({ ...profile, age: safeAge, heightCm: safeHeight }) ?? 1500;
  const bmrPerMin = bmrDay / 1440;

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
    const deduped = new Map<number, HeartRateSample>();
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
      const prev = deduped.get(s.timestamp);
      if (!prev || s.bpm > prev.bpm) deduped.set(s.timestamp, s);
    }
    sorted = [...deduped.values()].sort((a, b) => a.timestamp - b.timestamp);
  }
  if (sorted.length === 0) return null;

  const normalizeIntervals = (ivs?: SleepInterval[]): SleepInterval[] | null =>
    ivs && ivs.length > 0
      ? [...ivs]
          .filter(
            (w) =>
              Number.isFinite(w.startTime) &&
              Number.isFinite(w.endTime) &&
              w.endTime > w.startTime,
          )
          .sort((a, b) => a.startTime - b.startTime)
      : null;

  const normalizedSleep = normalizeIntervals(sleepIntervals);
  const normalizedNonStep = normalizeIntervals(nonStepWorkoutIntervals);
  const stepsBetween = movement ? stepCounter(movement) : null;
  const exercise = normalizeIntervals(movement?.exercise) ?? [];
  const kcalPerStep = NEAT_KCAL_PER_STEP_AT_70KG * (weight / 70);
  const lightWorkKcalPerMin = (LIGHT_WORK_NET_MET * weight) / 60;
  let countedSteps = 0;
  let sleepIdx = 0;
  let nonStepIdx = 0;

  let hrActiveKcal = 0;
  let activeMinutes = 0;
  let steppingActiveMinutes = 0;
  let coverageMinutes = 0;
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const next = sorted[i + 1];
    const rawGap = next ? Math.max(0, next.timestamp - cur.timestamp) : 60;
    const isOffWrist = !next || rawGap > OFF_WRIST_GAP_SEC;
    let dtSec: number;
    if (isOffWrist) {
      const prev = i > 0 ? sorted[i - 1] : null;
      const prevGap = prev ? cur.timestamp - prev.timestamp : 60;
      dtSec = prevGap > 0 && prevGap < 60 ? prevGap : 60;
    } else {
      dtSec = Math.min(MAX_PERIODIC_INTERVAL_SEC, rawGap);
    }
    const effectiveBpm = !isOffWrist && rawGap > 60 ? (cur.bpm + next.bpm) / 2 : cur.bpm;

    const dtMin = dtSec / 60;
    coverageMinutes += dtMin;

    if (normalizedSleep) {
      while (sleepIdx < normalizedSleep.length && normalizedSleep[sleepIdx].endTime < cur.timestamp) {
        sleepIdx++;
      }
      if (
        sleepIdx < normalizedSleep.length &&
        cur.timestamp >= normalizedSleep[sleepIdx].startTime &&
        cur.timestamp <= normalizedSleep[sleepIdx].endTime
      ) {
        continue;
      }
    }

    if (effectiveBpm < flexHr) continue;
    const ee = keytelKcalPerMin(
      Math.min(effectiveBpm, maxHr + 5),
      weight,
      safeAge,
      profile.sex,
      calibratedVo2Max,
    );
    // Ramp in smoothly over 12 bpm above Flex HR so borderline readings (stress, posture, caffeine)
    // don't jump straight to exercise-level expenditure.
    const ramp = Math.min(1, (effectiveBpm - flexHr + 1) / FLEX_HR_RAMP_BPM);
    const active = (ee - bmrPerMin) * ramp;
    if (active <= 0) continue;
    if (stepsBetween) {
      const end = cur.timestamp + dtSec;
      const steps = stepsBetween(cur.timestamp, end);
      countedSteps += steps;
      activeMinutes += dtMin;
      if (exercise.some((w) => cur.timestamp >= w.startTime && cur.timestamp <= w.endTime)) {
        hrActiveKcal += active * dtMin;
        // Coarse or late step rows can put a run's steps outside the run; don't count those twice.
        const nonStep = normalizedNonStep?.some(
          (w) => cur.timestamp >= w.startTime && cur.timestamp <= w.endTime,
        );
        if (!nonStep) {
          countedSteps += Math.max(0, FLEX_HR_STEPS_PER_MIN_EST * dtMin - steps);
        }
        continue;
      }
      const mid = (cur.timestamp + end) / 2;
      const cadence = stepsBetween(mid - 150, mid + 150) / 5;
      const onFeet = stepsBetween(mid - 450, mid + 450) >= ON_FEET_STEPS;
      const hrr = (effectiveBpm - rhr) / Math.max(40, maxHr - rhr);
      const moving = clamp01((cadence - CADENCE_STILL) / (CADENCE_WALKING - CADENCE_STILL));
      const hard = clamp01(
        (hrr - TRANSITION_HRR + TRANSITION_HALF_WIDTH) / (2 * TRANSITION_HALF_WIDTH),
      );
      const hrWeight = 0.5 * moving + 0.5 * hard;
      const fromMovement = Math.min(
        active,
        (steps * kcalPerStep) / dtMin + (onFeet ? lightWorkKcalPerMin * ramp : 0),
      );
      hrActiveKcal += (hrWeight * active + (1 - hrWeight) * fromMovement) * dtMin;
      continue;
    }
    hrActiveKcal += active * dtMin;
    activeMinutes += dtMin;

    let inNonStepWorkout = false;
    if (normalizedNonStep) {
      while (
        nonStepIdx < normalizedNonStep.length &&
        normalizedNonStep[nonStepIdx].endTime < cur.timestamp
      ) {
        nonStepIdx++;
      }
      if (
        nonStepIdx < normalizedNonStep.length &&
        cur.timestamp >= normalizedNonStep[nonStepIdx].startTime &&
        cur.timestamp <= normalizedNonStep[nonStepIdx].endTime
      ) {
        inNonStepWorkout = true;
      }
    }
    if (!inNonStepWorkout) {
      // Scale step deduction by the same Flex-HR ramp applied to hrActiveKcal so active calories
      // stay smooth and monotonic across the Flex-HR threshold instead of dropping sharply.
      steppingActiveMinutes += dtMin * ramp;
    }
  }

  let neatKcal = 0;
  if (dailySteps != null && Number.isFinite(dailySteps) && dailySteps > 0) {
    const nonExerciseSteps = Math.max(
      0,
      dailySteps - (stepsBetween ? countedSteps : steppingActiveMinutes * FLEX_HR_STEPS_PER_MIN_EST),
    );
    neatKcal = nonExerciseSteps * kcalPerStep;
  }

  return {
    activeKcal: Math.round(hrActiveKcal + neatKcal),
    neatKcal: Math.round(neatKcal),
    activeMinutes: Math.round(activeMinutes),
    coverageMinutes: Math.round(coverageMinutes),
    flexHr,
  };
}
