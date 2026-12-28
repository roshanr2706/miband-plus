/**
 * Small numeric helpers shared by the analytics modules. Pure functions with no I/O.
 *
 * Kept out of `index.ts` on purpose: these are building blocks for the scores, not part of the
 * package's public API.
 */

/** Limits `n` to the closed range `[lo, hi]`. */
export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Rounds to one decimal place (half away from zero for positives, as `Math.round` does). */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Rounds to two decimal places. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Arithmetic mean, or `null` for an empty list. */
export function mean(xs: readonly number[]): number | null {
  return xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/**
 * Median of a list that is already sorted ascending. An even-length list gives the mean of the
 * two middle values. The caller must pass a non-empty list (an empty one gives `NaN`).
 */
export function medianSorted(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median of an unsorted list (the input is not modified), or `null` for an empty list. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return medianSorted([...values].sort((a, b) => a - b));
}

/**
 * Straight-line interpolation of `ys` over ascending `xs` at `x`, flat outside the first and last
 * points. Both lists must be non-empty and equally long.
 */
export function interpolateLinear(xs: readonly number[], ys: readonly number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
  }
  return ys[ys.length - 1];
}
