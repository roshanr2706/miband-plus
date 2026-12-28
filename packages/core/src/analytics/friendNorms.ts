/**
 * VO2 max reference values by age and sex (FRIEND registry), and the fitness age read from them.
 * Pure functions with no I/O, used by `fitness.ts`, `energy.ts` and `bodyAge.ts`.
 *
 * Kept out of `index.ts`: building blocks, not part of the package's public API.
 */
import { clamp, interpolateLinear } from './stats.js';

export type FriendPercentile = 20 | 40 | 50 | 60 | 80;
type Sex = 'male' | 'female' | 'other';

/**
 * Lowest VO2 max accepted as a real estimate, mL/kg/min. App's own choice: under the 20th
 * percentile at 80 to 89, so a low walk-test result is not lifted into a better rating.
 */
export const VO2_MAX_MIN_PLAUSIBLE = 12;

/** Youngest age in the registry. Younger people are compared with this age. */
const FRIEND_MIN_AGE = 20;
/** Middle of the last decade in the registry. Older people are compared with this age. */
const FRIEND_MAX_AGE = 84.5;
/** Middle of each decade, 20 to 29 up to 80 to 89. */
const DECADE_MIDPOINTS = [24.5, 34.5, 44.5, 54.5, 64.5, 74.5, 84.5] as const;

/**
 * Treadmill VO2 max percentiles by decade, mL/kg/min: Kaminsky et al. 2022 (FRIEND, 22,379 tests,
 * ages 20 to 89). Taken from secondary sources that print the paper's table and agree with each
 * other; the paper's own table was not available to check against.
 */
const FRIEND_TREADMILL: Record<'male' | 'female', Record<FriendPercentile, readonly number[]>> = {
  male: {
    20: [35.2, 29.8, 26.7, 22.2, 18.5, 15.9, 14.8],
    40: [43.6, 37.0, 32.4, 26.9, 22.8, 19.1, 16.6],
    50: [46.5, 39.7, 35.3, 29.2, 24.6, 20.6, 17.6],
    60: [49.0, 43.4, 37.9, 31.8, 26.5, 22.2, 18.4],
    80: [54.5, 50.0, 45.2, 38.3, 32.0, 25.9, 21.4],
  },
  female: {
    20: [27.2, 21.9, 19.7, 18.5, 15.4, 14.0, 12.6],
    40: [34.0, 26.4, 23.9, 21.5, 18.3, 16.2, 14.7],
    50: [36.6, 28.3, 25.7, 22.9, 19.6, 17.2, 15.4],
    60: [39.0, 31.0, 27.7, 24.6, 20.9, 18.3, 16.0],
    80: [44.8, 37.0, 33.0, 28.4, 24.3, 20.8, 18.4],
  },
};

/** Ages the values below belong to: age 20, then each decade midpoint. */
const AGE_NODES = [FRIEND_MIN_AGE, ...DECADE_MIDPOINTS];

/** Values at `AGE_NODES`. Age 20 continues the slope between the 20s and the 30s. */
function valuesAtNodes(sex: Sex, percentile: FriendPercentile): number[] {
  if (sex === 'other') {
    const m = valuesAtNodes('male', percentile);
    const f = valuesAtNodes('female', percentile);
    return m.map((v, i) => (v + f[i]) / 2);
  }
  const v = FRIEND_TREADMILL[sex][percentile];
  const perYear = (v[0] - v[1]) / (DECADE_MIDPOINTS[1] - DECADE_MIDPOINTS[0]);
  return [v[0] + perYear * (DECADE_MIDPOINTS[0] - FRIEND_MIN_AGE), ...v];
}

/**
 * VO2 max (mL/kg/min) at a percentile for an age and sex: straight lines between decade midpoints,
 * flat below age 20 and above 84.5. "Other" is the mean of men and women. A missing age counts as 30.
 */
export function friendVo2(age: number, sex: Sex, percentile: FriendPercentile): number {
  return interpolateLinear(
    AGE_NODES,
    valuesAtNodes(sex, percentile),
    Number.isFinite(age) ? age : 30,
  );
}

/**
 * Fitness age in whole years: the age at which the median VO2 max equals `vo2Max`, from
 * `min(20, age)` to `max(84.5, age)`.
 *
 * People outside the reference ages are compared with its nearest end, and the distance from
 * there is added to their real age. Otherwise a 15 year old just under the median of age 20 would
 * read as five years older, and a 90 year old at the median as five years younger.
 */
export function fitnessAgeFor(vo2Max: number, age: number, sex: Sex): number {
  const medians = valuesAtNodes(sex, 50);
  // Medians fall with age, so reversed they rise and can be read the other way round.
  const matchingAge = interpolateLinear([...medians].reverse(), [...AGE_NODES].reverse(), vo2Max);
  const comparedAt = clamp(age, FRIEND_MIN_AGE, FRIEND_MAX_AGE);
  return Math.round(
    clamp(
      age + matchingAge - comparedAt,
      Math.min(FRIEND_MIN_AGE, age),
      Math.max(FRIEND_MAX_AGE, age),
    ),
  );
}
