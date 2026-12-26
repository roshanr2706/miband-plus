import { shiftIsoDate } from '../time/index.js';

/** How far the user can run next without a jump, and whether the latest run was one. */
export interface LongRunCheck {
  /** Longest run of the past 30 days, in metres. */
  longestM: number;
  /** 10 % beyond `longestM`: longer runs than this went with more injuries. */
  limitM: number;
  /** The past week's latest run, when it went over the limit that applied to it. */
  over: { date: string; distanceM: number; percent: number } | null;
}

/** A run more than this share beyond the longest of the past 30 days raised injury rates. */
const LONG_RUN_JUMP = 0.1;
const LONG_RUN_WINDOW_DAYS = 30;
const LONG_RUN_NOTICE_DAYS = 7;

interface RunRow {
  date: string;
  startTime: number;
  sportKey: string;
  category: string;
  distanceM: number | null;
}

/**
 * Compares runs with the longest one of the 30 days before them. In 5,205 runners a session more
 * than 10 % beyond it came with more overuse injuries, while the weekly load ratio did not predict
 * them (Schuster Brandt Frandsen et al. 2025). Null without a run in the past 30 days.
 */
export function checkLongRun(workouts: readonly RunRow[], date: string): LongRunCheck | null {
  const runs = workouts
    .filter(
      (w) =>
        w.date <= date &&
        (w.distanceM ?? 0) > 0 &&
        /run/i.test(`${w.sportKey} ${w.category}`),
    )
    .sort((a, b) => a.startTime - b.startTime);
  const longestBefore = (end: string, before = Infinity) =>
    runs
      .filter((r) => r.startTime < before && r.date <= end && r.date >= shiftIsoDate(end, -LONG_RUN_WINDOW_DAYS))
      .reduce((max, r) => Math.max(max, r.distanceM as number), 0);

  const longestM = longestBefore(date);
  if (longestM === 0) return null;
  const last = runs[runs.length - 1];
  const prior = longestBefore(last.date, last.startTime);
  const distanceM = last.distanceM as number;
  const jumped =
    prior > 0 &&
    last.date > shiftIsoDate(date, -LONG_RUN_NOTICE_DAYS) &&
    distanceM > prior * (1 + LONG_RUN_JUMP);
  return {
    longestM: Math.round(longestM),
    limitM: Math.round(longestM * (1 + LONG_RUN_JUMP)),
    over: jumped
      ? { date: last.date, distanceM: Math.round(distanceM), percent: Math.round((distanceM / prior - 1) * 100) }
      : null,
  };
}
