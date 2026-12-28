import type { HeartRateSample } from '../domain/types.js';

/** A gap longer than this between two readings means the band was off the wrist (app's own choice). */
export const OFF_WRIST_GAP_SEC = 900;
/** The most time one reading may stand for (app's own choice). */
export const MAX_SLICE_SEC = 600;
/** Over a gap longer than this the midpoint heart rate is used (app's own choice). */
export const MIDPOINT_GAP_SEC = 60;
/** Readings outside this range are sensor errors (app's own choice). */
export const MIN_VALID_BPM = 25;
export const MAX_VALID_BPM = 240;

const isUsable = (s: HeartRateSample): boolean =>
  Number.isFinite(s.timestamp) &&
  s.timestamp >= 0 &&
  Number.isFinite(s.bpm) &&
  s.bpm >= MIN_VALID_BPM &&
  s.bpm <= MAX_VALID_BPM;

/** Usable readings in time order, one per second (the highest wins). Sorted input is returned as is. */
export function cleanHrSamples(samples: HeartRateSample[]): HeartRateSample[] {
  let clean = true;
  for (let i = 0; i < samples.length; i++) {
    if (!isUsable(samples[i]) || (i > 0 && samples[i].timestamp <= samples[i - 1].timestamp)) {
      clean = false;
      break;
    }
  }
  if (clean) return samples;
  const byTs = new Map<number, HeartRateSample>();
  for (const s of samples) {
    if (!isUsable(s)) continue;
    const prev = byTs.get(s.timestamp);
    if (!prev || s.bpm > prev.bpm) byTs.set(s.timestamp, s);
  }
  return [...byTs.values()].sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Turns a day's cleaned readings into slices of time at one heart rate, the way every strain value
 * counts them. The database query in `storage/hrSummary.ts` follows the same rules.
 *
 * - A reading covers the gap since the previous one, at most `MAX_SLICE_SEC`.
 * - Over more than a minute the midpoint of the two readings is used, so one spike does not
 *   stretch across the gap.
 * - The first reading, and one after an off-wrist gap, covers a minute (or the time to the next
 *   reading when that is under a minute).
 *
 * `gapSec` is the time since the previous reading (0 for the first).
 */
export function forEachHrSlice(
  samples: HeartRateSample[],
  visit: (bpm: number, sliceSec: number, gapSec: number, timestamp: number) => void,
): void {
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const gapSec = i > 0 ? s.timestamp - samples[i - 1].timestamp : 0;
    if (i === 0 || gapSec > OFF_WRIST_GAP_SEC) {
      const next = samples[i + 1];
      const nextGap = next ? next.timestamp - s.timestamp : 60;
      visit(s.bpm, Math.min(60, nextGap), gapSec, s.timestamp);
    } else {
      const bpm = gapSec > MIDPOINT_GAP_SEC ? (samples[i - 1].bpm + s.bpm) / 2 : s.bpm;
      visit(bpm, Math.min(MAX_SLICE_SEC, gapSec), gapSec, s.timestamp);
    }
  }
}
