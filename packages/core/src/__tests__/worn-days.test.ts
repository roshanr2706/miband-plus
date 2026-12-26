import { describe, expect, it } from 'vitest';
import { type DailyLoad, shiftIsoDate, WORN_DAY_MIN, wornLoadDays } from '../index.js';

const DAY = '2026-09-01';
const day = (i: number, rawTrimp: number, wornMin: number): DailyLoad => ({
  date: shiftIsoDate(DAY, i),
  rawTrimp,
  wornMin,
});
/** `count` full days ending the day before `DAY`. */
const steady = (count: number, trimp: number) =>
  Array.from({ length: count }, (_, i) => day(i - count, trimp, 1200));

describe('wornLoadDays', () => {
  it('needs ten hours of heart rate, or a load at or above the usual one', () => {
    expect(WORN_DAY_MIN).toBe(600);
    const past = steady(40, 50);
    const worn = (d: DailyLoad) => wornLoadDays(shiftIsoDate(DAY, 1), [...past, d]).has(DAY);
    expect(worn(day(0, 0, 600))).toBe(true);
    expect(worn(day(0, 0, 599))).toBe(false);
    expect(worn(day(0, 49, 120))).toBe(false);
    expect(worn(day(0, 60, 120))).toBe(true);
  });

  it('does not call a short, idle day worn for someone with no load at all', () => {
    const worn = wornLoadDays(shiftIsoDate(DAY, 1), [...steady(40, 0), day(0, 0, 45)]);
    expect(worn.has(DAY)).toBe(false);
    expect(worn.size).toBe(40);
  });

  it('counts a band worn only to train, from the first workout on', () => {
    const only = [0, 2, 4, 6].map((i) => day(i, 90, 75));
    expect(wornLoadDays(shiftIsoDate(DAY, 7), only).size).toBe(4);
    // The first evening with a new band is not a day.
    expect(wornLoadDays(shiftIsoDate(DAY, 1), [day(0, 3, 180)]).size).toBe(0);
  });

  it('never looks at the day itself, later ones, or ones over 84 days old', () => {
    const loads = [day(-85, 50, 1200), day(-84, 50, 1200), day(-1, 50, 1200), day(0, 50, 1200)];
    expect([...wornLoadDays(DAY, loads)]).toEqual([shiftIsoDate(DAY, -84), shiftIsoDate(DAY, -1)]);
  });
});
