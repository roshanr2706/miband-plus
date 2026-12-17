import { describe, expect, it } from 'vitest';
import { clamp, mean, median, medianSorted, round1, round2 } from '../analytics/stats.js';

describe('shared analytics stats helpers', () => {
  it('median handles odd, even, unsorted and empty lists without changing the input', () => {
    const input = [5, 1, 3];
    expect(median(input)).toBe(3);
    expect(input).toEqual([5, 1, 3]);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(medianSorted([1, 2, 10])).toBe(2);
  });

  it('mean returns null for an empty list', () => {
    expect(mean([1, 2, 3, 6])).toBe(3);
    expect(mean([])).toBeNull();
  });

  it('clamp and rounding match the inline expressions they replaced', () => {
    expect(clamp(12, 0, 10)).toBe(10);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(4, 0, 10)).toBe(4);
    expect(round1(2.25)).toBe(Math.round(2.25 * 10) / 10);
    expect(round2(1.005)).toBe(Math.round(1.005 * 100) / 100);
  });
});
