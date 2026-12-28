/**
 * Tests whether a habit's effect is clearer than chance. Pure functions with no I/O, used by
 * `habits.ts`.
 *
 * Kept out of `index.ts`: building blocks, not part of the package's public API.
 */
import { shiftIsoDate } from '../time/index.js';
import { clamp, mean } from './stats.js';

/** Fewer consecutive-day pairs than this say too little about day-to-day correlation (app's own choice). */
const LAG1_MIN_PAIRS = 10;
/** Upper limit for a day-to-day correlation, so the sample is never judged worthless (app's own choice). */
const LAG1_MAX = 0.9;
/** Lowest degrees of freedom, for short and strongly correlated series (app's own choice). */
const MIN_DEGREES_OF_FREEDOM = 2;
/** A spread below this is rounding noise in equal values, not variation. */
const NO_SPREAD = 1e-6;

/** One day in a comparison: whether the habit was done, and the metric of the next morning. */
export interface HabitDay {
  date: string;
  done: boolean;
  value: number;
}

/** Sample variance (n − 1) around `m`; 0 for fewer than 2 values. */
function sampleVariance(xs: readonly number[], m: number): number {
  return xs.length > 1 ? xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) : 0;
}

/** Difference of the two group means and the pooled standard deviation inside the groups. */
export function groupDifference(
  withValues: readonly number[],
  withoutValues: readonly number[],
): { delta: number; pooledSd: number } | null {
  const mw = mean(withValues);
  const mwo = mean(withoutValues);
  if (mw == null || mwo == null) return null;
  const ss =
    (withValues.length - 1) * sampleVariance(withValues, mw) +
    (withoutValues.length - 1) * sampleVariance(withoutValues, mwo);
  const pooledSd = Math.sqrt(ss / Math.max(1, withValues.length + withoutValues.length - 2));
  return { delta: mw - mwo, pooledSd: pooledSd < NO_SPREAD ? 0 : pooledSd };
}

/**
 * Correlation between one day and the next, over pairs of consecutive dates only. Negative values
 * count as 0 and the result never exceeds 0.9. Returns 0 with fewer than 10 pairs or no variation.
 */
export function lag1Autocorrelation(series: ReadonlyArray<{ date: string; value: number }>): number {
  if (series.length === 0) return 0;
  const byDate = new Map(series.map((s) => [s.date, s.value]));
  const values = [...byDate.values()];
  const m = mean(values)!;
  const variance = values.reduce((a, v) => a + (v - m) ** 2, 0) / values.length;
  let sum = 0;
  let pairs = 0;
  for (const [date, value] of byDate) {
    const next = byDate.get(shiftIsoDate(date, 1));
    if (next === undefined) continue;
    sum += (value - m) * (next - m);
    pairs++;
  }
  if (pairs < LAG1_MIN_PAIRS || variance <= 0) return 0;
  return clamp(sum / pairs / variance, 0, LAG1_MAX);
}

/** Natural log of the gamma function (Lanczos approximation) for x > 0. */
function logGamma(x: number): number {
  const c = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  let ser = 1.000000000190015;
  for (let i = 0; i < c.length; i++) ser += c[i] / (x + 1 + i);
  return -t + Math.log((2.5066282746310005 * ser) / x);
}

/** Continued fraction of the incomplete beta function (Lentz's method). */
function betaFraction(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  const safe = (v: number) => (Math.abs(v) < tiny ? tiny : v);
  let c = 1;
  let d = 1 / safe(1 - ((a + b) * x) / (a + 1));
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 / safe(1 + even * d);
    c = safe(1 + even / c);
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 / safe(1 + odd * d);
    c = safe(1 + odd / c);
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-12) break;
  }
  return h;
}

/** Regularised incomplete beta function I_x(a, b). */
function incompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (front * betaFraction(a, b, x)) / a
    : 1 - (front * betaFraction(b, a, 1 - x)) / b;
}

/** Two-sided p-value of Student's t with `df` degrees of freedom (need not be whole). */
export function twoSidedTTestP(t: number, df: number): number {
  if (!Number.isFinite(t) || t === 0) return t === 0 ? 1 : 0;
  return clamp(incompleteBeta(df / 2, 0.5, df / (df + t * t)), 0, 1);
}

/**
 * Chance of a difference at least this large when the habit does nothing: a two-sample t-test on
 * an effective sample size. Days are not independent, so with a day-to-day correlation of rY in
 * the metric and rH in the habit, the sample counts as `(1 − rY·rH) / (1 + rY·rH)` of its size
 * (lag-1 form of the correction for two correlated series, simplified by this app).
 * Returns 1 when there is nothing to judge from (an empty group, or no spread inside the groups).
 */
export function compareGroupsPValue(days: readonly HabitDay[]): number {
  const withValues = days.filter((d) => d.done).map((d) => d.value);
  const withoutValues = days.filter((d) => !d.done).map((d) => d.value);
  const diff = groupDifference(withValues, withoutValues);
  if (!diff || !(diff.pooledSd > 0)) return 1;
  const n = days.length;
  const r =
    lag1Autocorrelation(days) *
    lag1Autocorrelation(days.map((d) => ({ date: d.date, value: d.done ? 1 : 0 })));
  const share = (1 - r) / (1 + r);
  const t =
    (Math.abs(diff.delta) / diff.pooledSd) *
    Math.sqrt(((withValues.length * withoutValues.length) / n) * share);
  return twoSidedTTestP(t, Math.max(MIN_DEGREES_OF_FREEDOM, n * share - 2));
}

/**
 * Benjamini-Hochberg: which of the p-values can be reported so that about `q` of the reported ones
 * are false on average. Same order as the input.
 */
export function benjaminiHochberg(pValues: readonly number[], q: number): boolean[] {
  const sorted = [...pValues].sort((a, b) => a - b);
  let limit = -1;
  sorted.forEach((p, i) => {
    if (p <= ((i + 1) * q) / sorted.length) limit = p;
  });
  return pValues.map((p) => p <= limit);
}
