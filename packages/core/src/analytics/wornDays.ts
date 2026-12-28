import { shiftIsoDate } from '../time/index.js';
import { CHRONIC_LOAD_LAMBDA } from './trainingLoad.js';

/** One date's load. A date without heart rate is simply left out of the list. */
export interface DailyLoad {
  date: string;
  rawTrimp: number;
  /** Minutes of heart rate (see `DayHrSummary.wornMin`). */
  wornMin: number;
}

/** Ten hours of readings make a worn day, as in 49 of 54 studies with movement sensors (CDC review, 2012). */
export const WORN_DAY_MIN = 600;
/**
 * The usual load while none is known yet: about the median day of 19,946
 * wrist users (Google Cardio Load paper, 2025).
 */
const FIRST_USUAL_LOAD = 30;
/**
 * A short day (under `WORN_DAY_MIN`) still counts as load from this share of the usual load, and
 * from this much TRIMP. App's own choice: a band worn only to train then counts, in light weeks
 * too, while a few idle hours don't read as a day of rest.
 */
const SHORT_DAY_USUAL_SHARE = 0.5;
const SHORT_DAY_MIN_TRIMP = 15;
/**
 * Days of load looked back over: the 56 of the training load, and 28 before them so that the usual
 * load is settled by then. Always the same for a date, so its worn days never change later.
 */
export const LOAD_HISTORY_DAYS = 84;

/**
 * Dates in the `LOAD_HISTORY_DAYS` before `date` on which the band was worn long enough to know the
 * day's load. The others are missing data: they are left out, never counted as a day of rest.
 */
export function wornLoadDays(date: string, dailyLoads: readonly DailyLoad[]): Set<string> {
  const from = shiftIsoDate(date, -LOAD_HISTORY_DAYS);
  const days = dailyLoads
    .filter((d) => d.date >= from && d.date < date)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const worn = new Set<string>();
  let num = 0;
  let den = 0;
  for (const d of days) {
    const trimp = Number.isFinite(d.rawTrimp) && d.rawTrimp > 0 ? d.rawTrimp : 0;
    const usual = den > 0 ? num / den : FIRST_USUAL_LOAD;
    // The tiny allowance is for rounding in the average.
    const enough = Math.max(SHORT_DAY_MIN_TRIMP, SHORT_DAY_USUAL_SHARE * usual - 1e-6);
    if (d.wornMin < WORN_DAY_MIN && trimp < enough) continue;
    num = CHRONIC_LOAD_LAMBDA * trimp + (1 - CHRONIC_LOAD_LAMBDA) * num;
    den = CHRONIC_LOAD_LAMBDA + (1 - CHRONIC_LOAD_LAMBDA) * den;
    worn.add(d.date);
  }
  return worn;
}
