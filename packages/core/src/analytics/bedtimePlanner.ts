import type { PlannedWake } from '../storage/types.js';
import { calculateSleepNeed } from './sleep.js';

/** Wake time used when there is no regular wake time yet and no override (07:00). */
export const BEDTIME_DEFAULT_WAKE_MIN = 7 * 60;
/** Time to fall asleep assumed when the night's own latency is unknown. */
export const BEDTIME_DEFAULT_LATENCY_MIN = 15;
/** Sleep efficiency assumed when unknown, and the range a measured value is clamped to. */
export const BEDTIME_DEFAULT_EFFICIENCY_PCT = 90;
export const BEDTIME_MIN_EFFICIENCY_PCT = 75;

export interface BedtimePlan {
  /** Local date of the morning the plan wakes up on. */
  forDate: string;
  /** Minutes after local midnight. */
  wakeTimeMin: number;
  /** Where the wake time comes from. */
  wakeSource: 'override' | 'usual' | 'default';
  /** Sleep needed tonight: base need plus part of today's debt and strain. */
  sleepNeedMin: number;
  /** Time in bed needed to get that sleep, allowing for efficiency and time to fall asleep. */
  timeInBedMin: number;
  /** Recommended time to be in bed, minutes after local midnight (rounded to 5 minutes). */
  bedtimeMin: number;
  efficiencyPct: number;
  latencyMin: number;
}

export interface PlanBedtimeInput {
  /** The morning the plan is for (normally tomorrow). */
  forDate: string;
  baseSleepNeedMin: number;
  /** Today's sleep debt (minutes) and strain (0–100), as used for sleep need. */
  debtMin: number;
  strainPct: number;
  /** Usual wake time (circular mean over recent nights); `null` when not known yet. */
  usualWakeMin: number | null;
  plannedWake?: PlannedWake | null;
  efficiencyPct?: number | null;
  latencyMin?: number | null;
}

/**
 * Recommends tonight's bedtime. Sleep need comes from the same `calculateSleepNeed` the sleep
 * score uses (base need, 40% of today's debt up to 90 min, extra after a hard day). Time in bed
 * = need ÷ sleep efficiency + time to fall asleep, counted back from the wake time: the user's
 * override for that morning if set, else their usual wake time, else 07:00.
 */
export function planBedtime(input: PlanBedtimeInput): BedtimePlan {
  const sleepNeedMin = calculateSleepNeed(
    input.baseSleepNeedMin,
    Math.max(0, input.debtMin),
    Math.max(0, input.strainPct),
  );
  const efficiencyPct =
    input.efficiencyPct != null && Number.isFinite(input.efficiencyPct)
      ? Math.max(BEDTIME_MIN_EFFICIENCY_PCT, Math.min(100, input.efficiencyPct))
      : BEDTIME_DEFAULT_EFFICIENCY_PCT;
  const latencyMin =
    input.latencyMin != null && Number.isFinite(input.latencyMin)
      ? Math.max(5, Math.min(45, Math.round(input.latencyMin)))
      : BEDTIME_DEFAULT_LATENCY_MIN;

  let wakeTimeMin: number;
  let wakeSource: BedtimePlan['wakeSource'];
  if (input.plannedWake && input.plannedWake.date === input.forDate && isValidMinuteOfDay(input.plannedWake.min)) {
    wakeTimeMin = input.plannedWake.min;
    wakeSource = 'override';
  } else if (input.usualWakeMin != null && isValidMinuteOfDay(input.usualWakeMin)) {
    wakeTimeMin = Math.round(input.usualWakeMin);
    wakeSource = 'usual';
  } else {
    wakeTimeMin = BEDTIME_DEFAULT_WAKE_MIN;
    wakeSource = 'default';
  }

  const timeInBedMin = Math.round(sleepNeedMin / (efficiencyPct / 100) + latencyMin);
  const rawBed = (((wakeTimeMin - timeInBedMin) % 1440) + 1440) % 1440;
  const bedtimeMin = (Math.round(rawBed / 5) * 5) % 1440;
  return {
    forDate: input.forDate,
    wakeTimeMin,
    wakeSource,
    sleepNeedMin,
    timeInBedMin,
    bedtimeMin,
    efficiencyPct,
    latencyMin,
  };
}

export function isValidMinuteOfDay(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1440;
}
