import type { PlannedWake } from '../storage/types.js';
import { calculateSleepNeed } from './sleep.js';
import { clamp } from './stats.js';

/** Wake time used when there is no regular wake time yet and no override (07:00). */
export const BEDTIME_DEFAULT_WAKE_MIN = 7 * 60;
/** Healthy adults in the lab took 13-15 min to fall asleep (PMC11511193, Table 4). */
export const BEDTIME_DEFAULT_LATENCY_MIN = 15;
/** The same adults lay awake for 32-38 min during the night (PMC11511193, Table 4). */
export const BEDTIME_DEFAULT_AWAKE_MIN = 35;
/** Limits on the person's own values, so an odd reading cannot move bedtime far. App's own choice. */
export const BEDTIME_LATENCY_RANGE_MIN = [5, 45] as const;
export const BEDTIME_AWAKE_RANGE_MIN = [10, 90] as const;

export interface BedtimePlan {
  /** Local date of the morning the plan wakes up on. */
  forDate: string;
  /** Minutes after local midnight. */
  wakeTimeMin: number;
  /** Where the wake time comes from. */
  wakeSource: 'override' | 'usual' | 'default';
  /** Sleep needed tonight: base need plus part of today's debt and strain. */
  sleepNeedMin: number;
  /** Time in bed needed to get that sleep, with the time to fall asleep and time awake added. */
  timeInBedMin: number;
  /** Recommended time to be in bed, minutes after local midnight (rounded to 5 minutes). */
  bedtimeMin: number;
  /** Minutes to fall asleep and minutes awake during the night that were added. */
  latencyMin: number;
  awakeMin: number;
}

export interface PlanBedtimeInput {
  /** The morning the plan is for (normally tomorrow). */
  forDate: string;
  baseSleepNeedMin: number;
  /** Sleep owed (minutes) and today's strain (0–100), as tomorrow's sleep need will use them. */
  debtMin: number;
  strainPct: number;
  /** Usual wake time (circular mean over recent nights); `null` when not known yet. */
  usualWakeMin: number | null;
  plannedWake?: PlannedWake | null;
  /** The person's usual values (see `resolveSleepHabits`); `null` uses the defaults. */
  latencyMin?: number | null;
  awakeMin?: number | null;
}

/**
 * Recommends tonight's bedtime. Sleep need comes from the same `calculateSleepNeed` the sleep
 * score uses (base need, 40% of the debt up to 90 min, extra after a hard day). Time in bed
 * = need + time to fall asleep + time awake, counted back from the wake time: the user's
 * override for that morning if set, else their usual wake time, else 07:00.
 */
export function planBedtime(input: PlanBedtimeInput): BedtimePlan {
  const sleepNeedMin = calculateSleepNeed(
    input.baseSleepNeedMin,
    Math.max(0, input.debtMin),
    Math.max(0, input.strainPct),
  );
  const latencyMin = usualOr(input.latencyMin, BEDTIME_DEFAULT_LATENCY_MIN, BEDTIME_LATENCY_RANGE_MIN);
  const awakeMin = usualOr(input.awakeMin, BEDTIME_DEFAULT_AWAKE_MIN, BEDTIME_AWAKE_RANGE_MIN);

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

  const timeInBedMin = sleepNeedMin + latencyMin + awakeMin;
  const rawBed = (((wakeTimeMin - timeInBedMin) % 1440) + 1440) % 1440;
  const bedtimeMin = (Math.round(rawBed / 5) * 5) % 1440;
  return {
    forDate: input.forDate,
    wakeTimeMin,
    wakeSource,
    sleepNeedMin,
    timeInBedMin,
    bedtimeMin,
    latencyMin,
    awakeMin,
  };
}

function usualOr(
  value: number | null | undefined,
  fallback: number,
  [lo, hi]: readonly [number, number],
): number {
  return value != null && Number.isFinite(value) ? clamp(Math.round(value), lo, hi) : fallback;
}

function isValidMinuteOfDay(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1440;
}
