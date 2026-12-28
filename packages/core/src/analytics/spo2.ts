import { median, round1 } from './stats.js';

/** Plausible SpO2 (%); readings outside are sensor artifacts. */
const VALID_MIN = 70;
const VALID_MAX = 100;

/** Earlier nights needed before a usual level is known (app's own choice). */
export const SPO2_USUAL_MIN_NIGHTS = 14;
/**
 * A night this low is never called normal, whatever is usual: it is over 4 SD under the median of
 * healthy lab sleepers, 96.5 ± 1.5 (https://pubmed.ncbi.nlm.nih.gov/8989066/).
 */
export const SPO2_LOW_FOR_ANYONE = 90;

/**
 * How many of the latest nights must be at a clearly lower level before it becomes the usual one
 * (app's own choice: people settle at altitude over one to two weeks). One odd night is let through.
 */
const NEW_LEVEL_WINDOW = 7;
const NEW_LEVEL_NIGHTS = 6;

/** Points under the usual level that night-to-night noise covers (app's own choice). */
const DROP_ELEVATED = 2;
/** Points under the usual level that count as an alert (app's own choice). */
const DROP_ALERT = 2.5;
/** At or above these a drop is not flagged, since the level itself is ordinary (app's own choice). */
const ELEVATED_BELOW = 95;
const ALERT_BELOW = 94;
/** Recovery points per % of SpO2 and the most it can take off (app's own choice). */
const POINTS_PER_PCT = 5;
const MAX_POINTS = 15;

export function isValidSpo2(v: number | null | undefined): v is number {
  return v != null && Number.isFinite(v) && v >= VALID_MIN && v <= VALID_MAX;
}

/**
 * A person's usual overnight SpO2 (%): the median of the earlier nights' medians (oldest first), or
 * null with fewer than `SPO2_USUAL_MIN_NIGHTS`. A new lower level that held on `NEW_LEVEL_NIGHTS` of
 * the last `NEW_LEVEL_WINDOW` nights, as after moving to altitude or to another band, is the usual
 * from then on, unless it is under `SPO2_LOW_FOR_ANYONE`: that stays compared with the old level.
 *
 * Healthy people differ (95.4 ± 1.5 across 33,080 watch users,
 * https://www.nature.com/articles/s41746-023-00851-6), altitude lowers it and a wrist sensor can
 * read a few points off, so one cut-off for everyone flags many of them every night.
 */
export function usualOvernightSpo2(priorNights: readonly number[]): number | null {
  const valid = priorNights.filter(isValidSpo2);
  if (valid.length < SPO2_USUAL_MIN_NIGHTS) return null;
  const latest = valid.slice(-NEW_LEVEL_WINDOW);
  const before = median(valid.slice(0, -NEW_LEVEL_WINDOW))!;
  const level = median(latest)!;
  const lowNights = latest.filter((v) => v < before - DROP_ELEVATED).length;
  const settled = level >= SPO2_LOW_FOR_ANYONE && lowNights >= NEW_LEVEL_NIGHTS;
  return round1(settled ? level : median(valid)!);
}

/** Points to take off Recovery for a night below the person's usual level. */
export function spo2RecoveryPenalty(tonight: number | null | undefined, usual: number | null): number {
  if (!isValidSpo2(tonight) || tonight >= ALERT_BELOW) return 0;
  const floor = usual != null ? usual - DROP_ELEVATED : SPO2_LOW_FOR_ANYONE;
  return Math.min(MAX_POINTS, Math.max(0, Math.round((floor - tonight) * POINTS_PER_PCT)));
}

/** How far tonight is under the person's usual level; `normal` while that level is unknown. */
export function spo2DropSeverity(tonight: number, usual: number | null): 'normal' | 'elevated' | 'alert' {
  if (usual == null) return 'normal';
  const drop = round1(usual - tonight);
  if (drop >= DROP_ALERT && tonight < ALERT_BELOW) return 'alert';
  if (drop >= DROP_ELEVATED && tonight < ELEVATED_BELOW) return 'elevated';
  return 'normal';
}
