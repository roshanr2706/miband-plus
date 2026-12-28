import type { DayHrSummary } from './types.js';

/** One date of `DAY_HR_SUMMARY_SQL`: seconds worn and `bpm2:seconds` pairs joined with commas. */
export interface RawDayHrSummaryRow {
  date: string;
  worn_sec: number;
  slices: string | null;
}

/**
 * Query for months of daily heart rate in one small row per date, so the phone never has to move
 * the raw readings across the native bridge. It cuts each date into slices with the same rules as
 * `forEachHrSlice` (`analytics/hrSlices.ts`), where the numbers below are named: gaps in seconds
 * (60, 600, 900) and usable readings (25 to 240 bpm). `bpm2` is twice the heart rate, which keeps
 * the midpoint of two readings whole. The date column already holds the local date of each reading.
 *
 * Starts with SELECT, not WITH, because it runs through Android's `rawQuery`-style API.
 * Bind parameters: `startDate, endDate`. For the phone's tables only: the server has no bridge to
 * cross and sums the readings up itself, which is faster than these window functions.
 */
export const DAY_HR_SUMMARY_SQL = `SELECT date, SUM(worn) AS worn_sec, GROUP_CONCAT(bpm2 || ':' || sec) AS slices
  FROM (
    SELECT date, bpm2, SUM(sec) AS sec, SUM(worn) AS worn
    FROM (
      SELECT date,
        CASE WHEN gap > 60 AND gap <= 900 THEN bpm + prev_bpm ELSE 2 * bpm END AS bpm2,
        CASE
          WHEN gap IS NOT NULL AND gap <= 900 THEN MIN(600, gap)
          WHEN next_gap < 60 THEN next_gap
          ELSE 60
        END AS sec,
        MIN(900, COALESCE(gap, 0)) AS worn
      FROM (
        SELECT date, bpm,
          ts - LAG(ts) OVER (PARTITION BY date ORDER BY ts) AS gap,
          LAG(bpm) OVER (PARTITION BY date ORDER BY ts) AS prev_bpm,
          LEAD(ts) OVER (PARTITION BY date ORDER BY ts) - ts AS next_gap
        FROM heart_rate_samples
        WHERE date >= ? AND date <= ?
          AND ts >= 0 AND bpm >= 25 AND bpm <= 240
      )
    )
    GROUP BY date, bpm2
  )
  GROUP BY date
  ORDER BY date ASC`;

export function mapDayHrSummaryRow(row: RawDayHrSummaryRow): DayHrSummary {
  const minutesByBpm = (row.slices ?? '')
    .split(',')
    .filter((part) => part !== '')
    .map((part): [number, number] => {
      const [bpm2, sec] = part.split(':');
      return [Number(bpm2) / 2, Number(sec) / 60];
    });
  return { date: row.date, wornMin: Number(row.worn_sec) / 60, minutesByBpm };
}
