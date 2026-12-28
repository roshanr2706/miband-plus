import type { StoredWorkoutRow } from '../storage/types.js';
import { type CardioFitnessResult, trustedVo2Max } from './fitness.js';
import { median } from './stats.js';

export interface FitnessTrendPoint {
  date: string;
  /** The VO2 max the fitness card showed after that day's run or walk (mL/kg/min). */
  vo2Max: number;
  /** Heartbeats per km of that day's calibrated runs; lower is fitter. Null for walks. */
  beatsPerKm: number | null;
}

export interface FitnessTrend {
  points: FitnessTrendPoint[];
  vo2Change: number | null;
  /** The last three runs against the first three; null under six, because one run varies a lot. */
  beatsChange: number | null;
}

/** Runs compared at each end of the range. */
const EFFICIENCY_RUNS = 3;

type RatedWorkout = Pick<StoredWorkoutRow, 'date' | 'avgHr' | 'durationSec' | 'distanceM'> & {
  vo2MaxEstimate?: number | null;
};

/** Beats per km over all of a day's runs. */
function beatsPerKm(runs: RatedWorkout[]): number | null {
  let beats = 0;
  let km = 0;
  for (const r of runs) {
    if (!r.avgHr || !r.distanceM) continue;
    beats += (r.avgHr * r.durationSec) / 60;
    km += r.distanceM / 1000;
  }
  return km > 0 ? Math.round(beats / km) : null;
}

/**
 * VO2 max and running efficiency for each day with a run (or walk) that counted. `fitnessOn` is the
 * calculation behind the fitness card, so the line always ends on the number shown there.
 */
export function buildFitnessTrend(
  workouts: RatedWorkout[],
  current: CardioFitnessResult,
  fitnessOn: (date: string) => CardioFitnessResult,
): FitnessTrend | null {
  if (trustedVo2Max(current) == null) return null;
  const running = current.method === 'running_calibrated';
  const byDate = new Map<string, RatedWorkout[]>();
  for (const w of workouts) {
    if (w.vo2MaxEstimate != null) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
  }
  const dates = [...byDate.keys()].sort();
  const points: FitnessTrendPoint[] = [];
  for (const date of dates) {
    const fitness = date === dates[dates.length - 1] ? current : fitnessOn(date);
    // Walks and runs give different levels, so one line only ever holds one of them.
    if (fitness.vo2Max == null || fitness.method !== current.method) continue;
    points.push({
      date,
      vo2Max: fitness.vo2Max,
      beatsPerKm: running ? beatsPerKm(byDate.get(date) ?? []) : null,
    });
  }
  if (points.length < 2) return null;
  const beats = points.map((p) => p.beatsPerKm).filter((v): v is number => v != null);
  return {
    points,
    vo2Change: Math.round((points[points.length - 1].vo2Max - points[0].vo2Max) * 10) / 10,
    beatsChange:
      beats.length >= 2 * EFFICIENCY_RUNS
        ? (median(beats.slice(-EFFICIENCY_RUNS)) as number) -
          (median(beats.slice(0, EFFICIENCY_RUNS)) as number)
        : null,
  };
}
