import { computeStats, MIN_BASELINE_NIGHTS } from './recovery.js';
import { round1, round2 } from './stats.js';

/** Plausible breathing rate asleep (breaths/min). */
const BREATH_VALID_MIN = 6;
const BREATH_VALID_MAX = 40;
/** SD floor (app's own choice), so the rises below are never reached by SDs alone. */
const MIN_STD_BREATH_CHECK = 1.0;
/**
 * A rise that counts as elevated or high: SDs and breaths/min over the usual, both needed (app's
 * own choice; Natarajan 2021 used a rise of 3 breaths/min).
 */
const RISE = { elevated: 1.5, high: 2.0 } as const;
/**
 * Limits for everyone, only until there is a baseline. 90% of healthy adults sleep at 11.8 to
 * 19.2 (Natarajan 2021), so some people are always above them.
 */
const GENERAL_ELEVATED = 20;
const GENERAL_HIGH = 21;
/** Under this is low, once it is also slower than the person's usual (app's own choice). */
const LOW = 10;

export type BreathLevel = 'low' | 'normal' | 'elevated' | 'high';

export interface BreathCheck {
  level: BreathLevel;
  /** Mean of the baseline; null until it has enough nights, like the two fields below. */
  usual: number | null;
  delta: number | null;
  zScore: number | null;
}

export const isValidBreathRate = (v: number | null | undefined): v is number =>
  v != null && Number.isFinite(v) && v >= BREATH_VALID_MIN && v <= BREATH_VALID_MAX;

/** Usual breathing rate asleep, once `MIN_BASELINE_NIGHTS` earlier nights have one. */
export function usualBreathStats(baseline: number[]): { mean: number; std: number } | null {
  const valid = baseline.filter(isValidBreathRate);
  return valid.length >= MIN_BASELINE_NIGHTS ? computeStats(valid, MIN_STD_BREATH_CHECK) : null;
}

/** Tonight's breathing rate against the person's own usual, or general limits until there is one. */
export function checkBreathRate(rate: number, baseline: number[]): BreathCheck {
  const stats = usualBreathStats(baseline);
  if (!stats) {
    const level =
      rate >= GENERAL_HIGH
        ? 'high'
        : rate >= GENERAL_ELEVATED
          ? 'elevated'
          : rate < LOW
            ? 'low'
            : 'normal';
    return { level, usual: null, delta: null, zScore: null };
  }
  const delta = rate - stats.mean;
  const zScore = round2(delta / stats.std);
  const rose = (by: number) => zScore >= by && delta >= by;
  const isLow = rate < LOW && zScore <= -RISE.elevated && delta <= -RISE.elevated;
  const level = rose(RISE.high)
    ? 'high'
    : rose(RISE.elevated)
      ? 'elevated'
      : isLow
        ? 'low'
        : 'normal';
  return { level, usual: round1(stats.mean), delta: round1(delta), zScore };
}
