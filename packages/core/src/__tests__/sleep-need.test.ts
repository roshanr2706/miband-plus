import { describe, expect, it } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildSleepNeedOffer,
  buildSleepNeedOfferAsync,
  DEFAULT_USER_PROFILE,
  defaultSleepNeedMin,
  normalizeUserProfilePatch,
  type PulseDataReader,
  sleepNeedRange,
  type StoredSleepRow,
  storedUserProfile,
  suggestSleepNeed,
  type UserProfileSettings,
} from '../index.js';

// Synthetic values only.
const TODAY = '2026-12-12';
const shift = (iso: string, d: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);

describe('default sleep need by age', () => {
  it('follows the midpoint of each guideline range', () => {
    const at = (age: number) => defaultSleepNeedMin(age);
    expect([10, 13, 14, 17, 18, 40, 64, 65, 110].map(at)).toEqual([
      600, 600, 540, 540, 480, 480, 480, 450, 450,
    ]);
    expect(at(Number.NaN)).toBe(480);
    for (const age of [10, 13, 14, 17, 18, 64, 65, 90]) {
      const { min, max } = sleepNeedRange(age);
      expect(at(age)).toBe((min + max) / 2);
    }
  });
});

describe('the sleep goal in the profile', () => {
  const load = (stored: Partial<UserProfileSettings>) =>
    normalizeUserProfilePatch(DEFAULT_USER_PROFILE, stored);
  const save = (p: UserProfileSettings) => JSON.parse(JSON.stringify(storedUserProfile(p)));

  it('follows age while no goal was saved, across saves of other settings', () => {
    let p = load({});
    expect(p).toMatchObject({ baseSleepNeedMin: 480, sleepNeedFromAge: true });
    p = load(save(normalizeUserProfilePatch(p, { language: 'en' })));
    expect(p.baseSleepNeedMin).toBe(480);
    p = load(save(normalizeUserProfilePatch(p, { age: 15 })));
    expect(p).toMatchObject({ baseSleepNeedMin: 540, sleepNeedFromAge: true });
    expect(save(p)).not.toHaveProperty('baseSleepNeedMin');
    expect(save(p)).not.toHaveProperty('sleepNeedFromAge');
  });

  it('never changes a saved goal, including one saved before this version', () => {
    const old = load({ age: 15, baseSleepNeedMin: 450 });
    expect(old.baseSleepNeedMin).toBe(450);
    expect(old).not.toHaveProperty('sleepNeedFromAge');
    const older = load(save(normalizeUserProfilePatch(old, { age: 70 })));
    expect(older.baseSleepNeedMin).toBe(450);
  });

  it('keeps a chosen goal, and does not take an unchanged one sent back as a choice', () => {
    const fresh = load({});
    const chosen = normalizeUserProfilePatch(fresh, { baseSleepNeedMin: 510 });
    expect(chosen.baseSleepNeedMin).toBe(510);
    expect(normalizeUserProfilePatch(chosen, { age: 15 }).baseSleepNeedMin).toBe(510);
    // A form that sends the whole profile back with a new age.
    const echoed = normalizeUserProfilePatch(fresh, { ...fresh, age: 66 });
    expect(echoed).toMatchObject({ baseSleepNeedMin: 450, sleepNeedFromAge: true });
    // The same form with the goal changed in it.
    expect(normalizeUserProfilePatch(fresh, { ...fresh, baseSleepNeedMin: 525 })).toMatchObject({
      baseSleepNeedMin: 525,
    });
    // Choosing exactly the default, without the flag, is a choice.
    const same = normalizeUserProfilePatch(fresh, { baseSleepNeedMin: 480 });
    expect(normalizeUserProfilePatch(same, { age: 15 }).baseSleepNeedMin).toBe(480);
    // An invalid goal changes nothing.
    expect(normalizeUserProfilePatch(fresh, { baseSleepNeedMin: 5 })).toMatchObject({
      baseSleepNeedMin: 480,
      sleepNeedFromAge: true,
    });
  });
});

describe('the goal suggested from the person\'s own sleep', () => {
  const nights = (n: number, min: number) => Array.from({ length: n }, () => min);

  it('suggests the 75th percentile, rounded to 15 min, when it is well above the goal', () => {
    // 60 nights of 7 h and 30 of 8 h 40: the 75th percentile is 8 h 40.
    const mixed = [...nights(60, 420), ...nights(30, 520)];
    expect(suggestSleepNeed(mixed, 480, 34)).toBe(525);
    expect(suggestSleepNeed(mixed, 510, 34)).toBeNull();
  });

  it('needs 30 nights', () => {
    expect(suggestSleepNeed(nights(29, 520), 480, 34)).toBeNull();
    expect(suggestSleepNeed(nights(30, 520), 480, 34)).toBe(525);
    expect(suggestSleepNeed([], 480, 34)).toBeNull();
  });

  it('never suggests a lower goal or one outside the guideline for the age', () => {
    expect(suggestSleepNeed(nights(60, 400), 480, 34)).toBeNull();
    // Above the goal, but still less than an adult should sleep.
    expect(suggestSleepNeed(nights(60, 390), 330, 34)).toBeNull();
    // Capped at the top of the range: 9 h for adults, 8 h from 65, 10 h for teens, 11 h for children.
    expect(suggestSleepNeed(nights(60, 640), 480, 34)).toBe(540);
    // Rounding or the top of the range can leave a step under 15 minutes: not worth offering.
    expect(suggestSleepNeed(nights(60, 485), 470, 34)).toBeNull();
    expect(suggestSleepNeed(nights(60, 640), 530, 34)).toBeNull();
    expect(suggestSleepNeed(nights(60, 640), 525, 34)).toBe(540);
    expect(suggestSleepNeed(nights(60, 560), 450, 70)).toBe(480);
    expect(suggestSleepNeed(nights(60, 560), 480, 70)).toBeNull();
    expect(suggestSleepNeed(nights(60, 640), 540, 15)).toBe(600);
    expect(suggestSleepNeed(nights(60, 700), 600, 11)).toBe(660);
  });

  const row = (date: string, end: string, durationMin: number): StoredSleepRow => {
    const endTime = Math.floor(Date.parse(`${date}T${end}:00Z`) / 1000);
    return {
      date,
      startTime: endTime - durationMin * 60,
      endTime,
      durationMin,
      deepMin: 0,
      lightMin: durationMin,
      remMin: 0,
      awakeMin: 0,
      efficiency: 95,
      stages: [],
      avgHrvMs: null,
      minHrvMs: null,
      maxHrvMs: null,
      hrvAnalysisTimeSec: null,
      avgHr: null,
    };
  };
  const readerFor = (rows: StoredSleepRow[]) =>
    ({
      getUserProfile: () => ({ ...DEFAULT_USER_PROFILE }),
      getSleepSessionsByDateRange: (s: string, e: string) =>
        rows.filter((r) => r.date >= s && r.date <= e),
    }) as unknown as PulseDataReader;

  it('adds up everything slept in a day and leaves today out', async () => {
    // 31 days: the first has no known day before it.
    const days = Array.from({ length: 31 }, (_, i) => shift(TODAY, -1 - i));
    const rows = days.flatMap((d) => [row(d, '06:00', 400), row(d, '15:00', 120)]);
    const db = readerFor([...rows, row(TODAY, '06:00', 100)]);
    expect(buildSleepNeedOffer(db, TODAY)).toEqual({ needMin: 525, nights: 30 });
    const asyncDb = {
      getUserProfile: async () => db.getUserProfile(),
      getSleepSessionsByDateRange: async (s: string, e: string) => db.getSleepSessionsByDateRange(s, e),
    } as unknown as AsyncPulseDataReader;
    expect(await buildSleepNeedOfferAsync(asyncDb, TODAY)).toEqual({ needMin: 525, nights: 30 });
    expect(buildSleepNeedOffer(readerFor(rows.slice(2)), TODAY)).toBeNull();
    // Older than 90 days does not count.
    expect(buildSleepNeedOffer(db, shift(TODAY, 91))).toBeNull();
  });

  it('does not take long sleeps after skipped nights for a high need', () => {
    const everyOther = Array.from({ length: 45 }, (_, i) => row(shift(TODAY, -1 - 2 * i), '09:00', 620));
    expect(buildSleepNeedOffer(readerFor(everyOther), TODAY)).toBeNull();
    // Skipped nights among ordinary ones: the long sleeps after them do not count.
    const mostly = Array.from({ length: 80 }, (_, i) => i)
      .filter((i) => i % 4 !== 3)
      .map((i) => row(shift(TODAY, -1 - i), '09:00', i % 4 === 2 ? 640 : 480));
    expect(buildSleepNeedOffer(readerFor(mostly), TODAY)).toBeNull();
  });
});
