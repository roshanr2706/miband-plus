import type { RecoveryTuningRow } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';

/** Answered days needed before anything learned can be used. */
export const TUNING_MIN_ANSWERS = 21;
/** How far back answers are learned from. */
export const TUNING_LOOKBACK_DAYS = 90;

/** The row in force on `date`: the newest one stored for that day or earlier. */
export function tuningFor(rows: readonly RecoveryTuningRow[] | undefined, date: string) {
  let found: RecoveryTuningRow | null = null;
  for (const r of rows ?? []) {
    if (r.date <= date && (found == null || r.date > found.date)) found = r;
  }
  return found;
}

/** First day whose answer counts: the day after the last reset, at most 90 days back. */
export function tuningStart(rows: readonly RecoveryTuningRow[] | undefined, date: string): string {
  let start = shiftIsoDate(date, -TUNING_LOOKBACK_DAYS + 1);
  for (const r of rows ?? []) {
    if (r.reset && r.date <= date && r.date >= start) start = shiftIsoDate(r.date, 1);
  }
  return start;
}
