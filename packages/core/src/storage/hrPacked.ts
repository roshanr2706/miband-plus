import type { HeartRateSample } from '../domain/types.js';

/** One date of `buildPackedHrSql`: its first timestamp and every reading as text. */
export interface RawPackedHrRow {
  date: string;
  from_ts: number;
  readings: string;
}

/** Timestamps are packed without their leading digits; a date never spans this many seconds. */
const PACKED_TS_MODULO = 1_000_000;
/** The column default of `source`, left out of the packed text. */
const DEFAULT_SOURCE = 'heart_rate';

/**
 * Query for whole days of heart-rate readings as one row per date in place of one per reading:
 * the same readings, about eight times smaller on the phone's native bridge and several times
 * faster to read on the server. A reading is `ts:bpm`, or `ts:bpm:source` when the source is not
 * the default one.
 *
 * Bind parameters: `[userId,] startDate, endDate`.
 */
export function buildPackedHrSql(options: { multiUser: boolean }): string {
  return `SELECT date, MIN(ts) AS from_ts,
    GROUP_CONCAT((ts % ${PACKED_TS_MODULO}) || ':' || bpm ||
      CASE WHEN source = '${DEFAULT_SOURCE}' THEN '' ELSE ':' || source END) AS readings
  FROM heart_rate_samples
  WHERE ${options.multiUser ? 'user_id = ? AND ' : ''}date >= ? AND date <= ?
  GROUP BY date
  ORDER BY date ASC`;
}

/** The readings of one packed date, oldest first. */
export function unpackHrRow(row: RawPackedHrRow): HeartRateSample[] {
  const fromTs = Number(row.from_ts);
  const offset = PACKED_TS_MODULO - (fromTs % PACKED_TS_MODULO);
  let sorted = true;
  let previous = -Infinity;
  const samples = row.readings.split(',').map((reading): HeartRateSample => {
    const [ts, bpm, source = DEFAULT_SOURCE] = reading.split(':');
    const timestamp = fromTs + ((Number(ts) + offset) % PACKED_TS_MODULO);
    if (timestamp < previous) sorted = false;
    previous = timestamp;
    return { timestamp, bpm: Number(bpm), source };
  });
  // SQLite follows the date index here but does not promise an order inside GROUP_CONCAT.
  return sorted ? samples : samples.sort((a, b) => a.timestamp - b.timestamp);
}

/** Readings by date from the rows of `buildPackedHrSql`. */
export function unpackHrRows(rows: RawPackedHrRow[]): Map<string, HeartRateSample[]> {
  return new Map(rows.map((row) => [row.date, unpackHrRow(row)]));
}
