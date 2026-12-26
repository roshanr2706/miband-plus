/**
 * Hours of sleep recommended by the National Sleep Foundation's expert panel: 9-11 h to age 13,
 * 8-10 h for 14-17, 7-9 h for 18-64 and 7-8 h from 65.
 */
const SLEEP_NEED_RANGES = [
  { fromAge: 65, min: 420, max: 480 },
  { fromAge: 18, min: 420, max: 540 },
  { fromAge: 14, min: 480, max: 600 },
  { fromAge: 0, min: 540, max: 660 },
] as const;

/** Recommended sleep for `age`, in minutes. An unknown age is taken as an adult's. */
export function sleepNeedRange(age: number): { min: number; max: number } {
  const years = Number.isFinite(age) ? age : 18;
  const { min, max } = SLEEP_NEED_RANGES.find((r) => years >= r.fromAge) ?? SLEEP_NEED_RANGES[1];
  return { min, max };
}

/**
 * Sleep goal used until the person chooses one: the middle of the range for their age. In adults
 * under 40 that agrees with lab estimates of about 8.2-8.4 h (Van Dongen 2003, Kitamura 2016).
 */
export function defaultSleepNeedMin(age: number): number {
  const { min, max } = sleepNeedRange(age);
  return (min + max) / 2;
}

/** How far under the default for the age a saved goal must be before Settings mentions it (app's own choice). */
const GUIDELINE_HINT_STEP_MIN = 30;

/**
 * The default goal for `age` when a saved goal is 30 minutes or more below it, else null. Settings
 * shows it as one line with a tap to use it; a saved goal is never changed without that tap.
 */
export function sleepGuidelineHint(savedNeedMin: number, age: number): number | null {
  const guideline = defaultSleepNeedMin(age);
  return savedNeedMin <= guideline - GUIDELINE_HINT_STEP_MIN ? guideline : null;
}
