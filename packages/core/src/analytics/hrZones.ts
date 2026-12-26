import type { HeartRateSample } from '../domain/types.js';
import type { HrZoneMethod } from '../storage/types.js';

/** Where zones 1–5 start, as a share of heart rate reserve (or of max heart rate). */
export const HR_ZONE_STARTS = [0.5, 0.6, 0.7, 0.8, 0.9] as const;

/** Heart rate reserve is never taken as smaller than this, as in the strain model. */
const MIN_HRR_SPAN_BPM = 40;

/** Zone (0 = below zone 1, else 1–5) of a heart rate. The one place zones are decided. */
export function hrZoneOf(bpm: number, maxHr: number, restingHr: number, method: HrZoneMethod = 'hrr'): number {
  const share =
    method === 'max' ? bpm / maxHr : (bpm - restingHr) / Math.max(MIN_HRR_SPAN_BPM, maxHr - restingHr);
  let zone = 0;
  while (zone < HR_ZONE_STARTS.length && share >= HR_ZONE_STARTS[zone]) zone += 1;
  return zone;
}

/** Lowest whole bpm of zones 1–5. */
export function hrZoneBounds(maxHr: number, restingHr: number, method: HrZoneMethod = 'hrr'): number[] {
  return HR_ZONE_STARTS.map((_, i) => {
    let bpm = Math.floor(method === 'max' ? maxHr * HR_ZONE_STARTS[i] : restingHr) - 1;
    while (hrZoneOf(bpm, maxHr, restingHr, method) <= i) bpm += 1;
    return bpm;
  });
}

export interface WorkoutZones {
  /** Seconds in zones 1–5. */
  zonesSec: number[];
  /** Seconds below zone 1. */
  belowSec: number;
  /** Lowest bpm of zones 1–5. */
  bounds: number[];
}

/** Readings further apart than this leave the time between them uncovered. */
const WORKOUT_MAX_GAP_SEC = 120;
/** Share of the workout that readings must cover; below it Xiaomi's own zone times are kept. */
const WORKOUT_MIN_COVERAGE = 0.8;

/**
 * Time in each zone during a workout, from the same heart rate readings and the same zone limits as
 * the daily numbers. Null when readings are too sparse: Xiaomi's per-second zone times, which use
 * their own limits, are then the better source.
 */
export function calculateWorkoutZones(
  workout: { startTime: number; endTime: number; durationSec: number },
  samples: HeartRateSample[],
  options: { maxHr: number; restingHr: number; method?: HrZoneMethod },
): WorkoutZones | null {
  const { startTime, endTime } = workout;
  const inside = samples
    .filter((s) => s.timestamp >= startTime && s.timestamp <= endTime && s.bpm >= 25 && s.bpm <= 240)
    .sort((a, b) => a.timestamp - b.timestamp);
  if (inside.length === 0) return null;
  const perZone = [0, 0, 0, 0, 0, 0];
  let covered = 0;
  for (let i = 0; i < inside.length; i++) {
    const from = i === 0 ? startTime : inside[i].timestamp;
    const to = inside[i + 1]?.timestamp ?? endTime;
    const sec = Math.min(WORKOUT_MAX_GAP_SEC, to - from);
    if (sec <= 0) continue;
    covered += sec;
    perZone[hrZoneOf(inside[i].bpm, options.maxHr, options.restingHr, options.method)] += sec;
  }
  const needed = Math.max(60, Math.min(workout.durationSec, endTime - startTime));
  if (covered < needed * WORKOUT_MIN_COVERAGE) return null;
  return {
    belowSec: perZone[0],
    zonesSec: perZone.slice(1),
    bounds: hrZoneBounds(options.maxHr, options.restingHr, options.method),
  };
}
