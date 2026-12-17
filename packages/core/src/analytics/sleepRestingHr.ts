import type { HeartRateSample } from '../domain/types.js';

/**
 * Resting heart rate from one night of sleep: the lowest *steady* 15-minute stretch of sleeping
 * heart rate.
 *
 * Why: when a band sends no `resting_heart_rate` (for example a Xiaomi Smart Band 10), the app
 * used the night's average sleeping heart rate instead. The average includes REM, arousals and
 * the time before falling deeply asleep, so it sits well above resting HR (often 8 to 12 bpm),
 * which shrinks heart rate reserve and skews strain, zones and stress. Consumer wearables that
 * derive resting HR from sleep use a low point of the night for the same reason; a sustained
 * stretch rather than a single minimum keeps one optical dropout from setting it.
 *
 * - Window: 15 minutes (`SLEEP_REST_HR_WINDOW_SEC`), slid minute by minute across the night.
 * - Coverage: a window needs at least `SLEEP_REST_HR_MIN_MINUTES` minutes with a reading, so
 *   bands that only sample every 5 to 10 minutes fall back to the average sleeping HR.
 * - Steady: the highest and lowest minute in the window may differ by at most
 *   `SLEEP_REST_HR_MAX_SPREAD_BPM`, which rejects artifact dips and arousals.
 * - Result: the mean of the qualifying window with the lowest mean, rounded to whole bpm, or
 *   `null` when no window qualifies or the value is outside 30 to 130 bpm.
 */
export const SLEEP_REST_HR_WINDOW_SEC = 15 * 60;
export const SLEEP_REST_HR_MIN_MINUTES = 8;
export const SLEEP_REST_HR_MAX_SPREAD_BPM = 8;

/**
 * Stored in `sleep_sessions.rest_hr` when a night can never get a value (its heart rate never
 * arrived, or it was not dense enough). Readers treat it like "no value".
 */
export const SLEEP_REST_HR_UNAVAILABLE = 0;

/** How long after waking a night may still wait for its heart rate to sync. */
export const SLEEP_REST_HR_RETRY_SEC = 36 * 3600;

/** HR must reach this close to wake time before a night is scored (avoids half-synced nights). */
const SLEEP_REST_HR_END_COVERAGE_SEC = 30 * 60;

/**
 * Resting heart rate (bpm) for one night from its heart-rate samples, as described at the top
 * of this module: the lowest-mean steady 15-minute window between `startTime` and `endTime` (Unix
 * seconds). Samples outside 25–220 bpm are ignored. Null when no window qualifies or the result is
 * outside 30–130 bpm.
 */
export function calculateSleepRestingHr(
  hrSamples: HeartRateSample[],
  startTime: number,
  endTime: number,
): number | null {
  if (!(endTime > startTime)) return null;
  const perMinute = new Map<number, { sum: number; count: number }>();
  for (const s of hrSamples) {
    if (s.timestamp < startTime || s.timestamp >= endTime) continue;
    if (!Number.isFinite(s.bpm) || s.bpm < 25 || s.bpm > 220) continue;
    const minute = Math.floor(s.timestamp / 60);
    const cur = perMinute.get(minute);
    if (cur) {
      cur.sum += s.bpm;
      cur.count += 1;
    } else {
      perMinute.set(minute, { sum: s.bpm, count: 1 });
    }
  }
  if (perMinute.size < SLEEP_REST_HR_MIN_MINUTES) return null;

  const minutes = [...perMinute.keys()].sort((a, b) => a - b);
  const values = minutes.map((m) => {
    const v = perMinute.get(m)!;
    return v.sum / v.count;
  });
  const windowMin = SLEEP_REST_HR_WINDOW_SEC / 60;

  let best: number | null = null;
  let end = 0;
  for (let i = 0; i < minutes.length; i++) {
    if (end < i) end = i;
    while (end < minutes.length && minutes[end] < minutes[i] + windowMin) end++;
    const count = end - i;
    if (count < SLEEP_REST_HR_MIN_MINUTES) continue;
    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    for (let j = i; j < end; j++) {
      const v = values[j];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      sum += v;
    }
    if (hi - lo > SLEEP_REST_HR_MAX_SPREAD_BPM) continue;
    const mean = sum / count;
    if (best == null || mean < best) best = mean;
  }
  if (best == null) return null;
  const rounded = Math.round(best);
  return rounded >= 30 && rounded <= 130 ? rounded : null;
}

/**
 * Value to store in `sleep_sessions.rest_hr` for one session after a sync:
 * - the resting HR when it can be calculated;
 * - `null` (try again next sync) while heart rate may still be on its way: the stored HR does not
 *   yet reach the end of the night, and the night ended less than `SLEEP_REST_HR_RETRY_SEC` ago;
 * - `SLEEP_REST_HR_UNAVAILABLE` once the night is old enough that waiting is pointless.
 *
 * `hrSamples` are the stored samples between `startTime` and `endTime`.
 */
export function resolveSleepRestHrForStorage(
  hrSamples: HeartRateSample[],
  startTime: number,
  endTime: number,
  nowSec: number,
): number | null {
  const settled = nowSec - endTime >= SLEEP_REST_HR_RETRY_SEC;
  let lastTs = -Infinity;
  for (const s of hrSamples) if (s.timestamp > lastTs) lastTs = s.timestamp;
  const reachesWake = lastTs >= endTime - SLEEP_REST_HR_END_COVERAGE_SEC;
  if (!reachesWake && !settled) return null;
  const value = calculateSleepRestingHr(hrSamples, startTime, endTime);
  if (value != null) return value;
  return settled ? SLEEP_REST_HR_UNAVAILABLE : null;
}
