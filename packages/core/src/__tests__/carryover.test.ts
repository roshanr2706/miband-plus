import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  DEFAULT_USER_PROFILE,
  type HeartRateSample,
  type PulseDataReader,
  type StoredSleepRow,
} from '../index.js';

const TZ = 'America/Dawson_Creek'; // UTC-7 all year
const ts = (local: string) => Math.floor(Date.parse(`${local}:00-07:00`) / 1000);
const dateOf = (sec: number) => new Date((sec - 7 * 3600) * 1000).toISOString().slice(0, 10);
const shift = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

interface Sleep {
  start: string;
  end: string;
  /** Broken sleep: little deep/REM and low efficiency. */
  poor?: boolean;
  /** The heart rate shows sleep but the sleep record has not arrived. */
  unsynced?: boolean;
}

interface Story {
  sleeps: Sleep[];
  /** Hours of hard exercise (HR 140). */
  workouts?: Array<[string, string]>;
  /** Band off the wrist: no heart rate. */
  off?: Array<[string, string]>;
  /** How the user rated the night that ended on a date (1–5). */
  ratings?: Record<string, number>;
  /** A learned bonus in use, in points. */
  offset?: number;
  /** Last synced sample. */
  until: string;
}

const D0 = '2026-06-14';
const D1 = '2026-06-15';
const D2 = '2026-06-16';
const D3 = '2026-06-17';
const D4 = '2026-06-18';

/** Twenty ordinary days (sleep 23:00–07:00) ending with waking up on D0 at 07:00. */
function ordinaryNights(): Sleep[] {
  return Array.from({ length: 20 }, (_, i) => {
    const wake = shift(D0, i - 19);
    return { start: `${shift(wake, -1)}T23:00`, end: `${wake}T07:00` };
  });
}

function sleepRow(s: Sleep): StoredSleepRow {
  const startTime = ts(s.start);
  const endTime = ts(s.end);
  const durationMin = Math.round((endTime - startTime) / 60);
  const share = s.poor ? { deep: 0.04, rem: 0.05 } : { deep: 0.22, rem: 0.24 };
  const deepMin = Math.round(durationMin * share.deep);
  const remMin = Math.round(durationMin * share.rem);
  return {
    date: dateOf(endTime),
    startTime,
    endTime,
    durationMin,
    deepMin,
    remMin,
    lightMin: durationMin - deepMin - remMin,
    awakeMin: s.poor ? 90 : 8,
    efficiency: s.poor ? 74 : 95,
    stages: [],
    avgHrvMs: null,
    minHrvMs: null,
    maxHrvMs: null,
    hrvAnalysisTimeSec: null,
    avgHr: 53,
    restHr: 48,
    inBedStartTs: startTime,
    inBedEndTs: endTime,
    breathRate: 14.5,
    breathQuality: 90,
    tzOffsetMin: -420,
  } as StoredSleepRow;
}

function reader(story: Story): PulseDataReader {
  const inside = (t: number, spans: Array<[string, string]> = []) =>
    spans.some(([a, b]) => t >= ts(a) && t < ts(b));
  const asleep = story.sleeps.map((s): [string, string] => [s.start, s.end]);
  const hr = new Map<string, HeartRateSample[]>();
  for (let t = ts(`${shift(D0, -20)}T00:00`); t <= ts(story.until); t += 300) {
    if (inside(t, story.off)) continue;
    const bpm = inside(t, asleep) ? 52 : inside(t, story.workouts) ? 140 : 76 + ((t / 300) % 5);
    const d = dateOf(t);
    const list = hr.get(d) ?? [];
    list.push({ timestamp: t, bpm } as HeartRateSample);
    hr.set(d, list);
  }
  const rows = story.sleeps.filter((s) => !s.unsynced).map(sleepRow);
  return {
    getHeartRateByDateRange: (s, e) => new Map([...hr].filter(([d]) => d >= s && d <= e)),
    getRestingHrRange: () => new Map(),
    getSleepSessionsByDateRange: (s, e) => rows.filter((r) => r.date >= s && r.date <= e),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getSpO2SamplesWithTimestampsByDateRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: () => [],
    getUserProfile: () => DEFAULT_USER_PROFILE,
    getRecoveryTuningByDateRange: () =>
      story.offset ? [{ date: D0, offset: story.offset, lossScale: 1, active: true, reset: false }] : [],
    getSleepRatingsByDateRange: (s, e) =>
      new Map(Object.entries(story.ratings ?? {}).filter(([d]) => d >= s && d <= e)),
  };
}

/** The same data behind promises, as the phone's database gives it. */
const asyncReader = (db: PulseDataReader): AsyncPulseDataReader =>
  Object.fromEntries(
    Object.entries(db).map(([name, read]) => [
      name,
      async (...args: unknown[]) => (read as (...a: unknown[]) => unknown)(...args),
    ]),
  ) as unknown as AsyncPulseDataReader;

/** Today for `date`, looked at ten minutes after the last sync unless `now` says otherwise. */
const day = (story: Story, date: string, now = ts(story.until) + 600) => {
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  return buildDailyOverview(reader(story), date, TZ);
};

const run = (d: string): [string, string] => [`${d}T17:00`, `${d}T18:00`];

/** Awake from D0 07:00 to D2 04:00 (45 hours), then nine hours of sleep and normal nights. */
const FORTY_FIVE_HOURS: Story = {
  sleeps: [
    ...ordinaryNights(),
    { start: `${D2}T04:00`, end: `${D2}T13:00` },
    { start: `${D2}T23:30`, end: `${D3}T07:30` },
    { start: `${D3}T23:00`, end: `${D4}T07:00` },
  ],
  workouts: [run(D0)],
  until: `${D4}T20:00`,
};

afterEach(() => vi.useRealTimers());

describe('running strain', () => {
  it('equals the day’s effort after a full night', () => {
    const o = day(
      {
        sleeps: [...ordinaryNights(), { start: `${D0}T23:00`, end: `${D1}T07:00` }],
        workouts: [run(D0)],
        until: `${D1}T20:00`,
      },
      D1,
    );
    expect(o.runningStrain).toMatchObject({
      strainPct: o.strain.strainPct,
      strainIndex: o.strain.strainIndex,
      carriedIndex: 0,
      status: 'rested',
    });
  });

  it('keeps climbing through a night with no sleep instead of restarting at midnight', () => {
    const story: Story = {
      sleeps: ordinaryNights(),
      workouts: [run(D0), [`${D1}T10:00`, `${D1}T10:30`]],
      until: `${D1}T12:00`,
    };
    const before = day(story, D0);
    const after = day(story, D1);
    expect(after.runningStrain.status).toBe('awake');
    expect(after.runningStrain.strainPct).toBeGreaterThan(before.runningStrain.strainPct);
    expect(after.strain.strainPct).toBeLessThan(before.strain.strainPct);
    expect(after.runningStrain.awakeHours).toBeCloseTo(29, 0);
  });

  it('carries part of it after a short night, and less the longer the sleep', () => {
    const carried = (end: string) =>
      day(
        {
          sleeps: [...ordinaryNights(), { start: `${D1}T01:00`, end: `${D1}T${end}` }],
          workouts: [run(D0)],
          until: `${D1}T20:00`,
        },
        D1,
      ).runningStrain;
    const two = carried('03:00');
    const four = carried('05:00');
    const full = carried('08:30');
    expect(two.status).toBe('short_sleep');
    expect(two.carriedIndex).toBeGreaterThan(four.carriedIndex);
    expect(four.carriedIndex).toBeGreaterThan(0);
    expect(full.carriedIndex).toBe(0);
  });

  it('carries part of it after a long but broken night', () => {
    const o = day(
      {
        sleeps: [...ordinaryNights(), { start: `${D0}T23:00`, end: `${D1}T07:00`, poor: true }],
        workouts: [run(D0)],
        until: `${D1}T20:00`,
      },
      D1,
    );
    expect(o.runningStrain.status).toBe('poor_sleep');
    expect(o.runningStrain.carriedIndex).toBeGreaterThan(0);
  });

  it('does not carry when the band was off overnight', () => {
    const o = day(
      {
        sleeps: ordinaryNights(),
        workouts: [run(D0)],
        off: [[`${D0}T22:00`, `${D1}T08:00`]],
        until: `${D1}T20:00`,
      },
      D1,
    );
    expect(o.runningStrain).toMatchObject({
      status: 'not_worn',
      carriedIndex: 0,
      strainPct: o.strain.strainPct,
    });
    expect(o.recovery.carried).toBeUndefined();
  });

  it('still counts as awake when the band came off for an hour to charge', () => {
    const o = day(
      {
        sleeps: ordinaryNights(),
        workouts: [run(D0)],
        off: [[`${D1}T02:00`, `${D1}T03:15`]],
        until: `${D1}T12:00`,
      },
      D1,
    );
    expect(o.runningStrain.status).toBe('awake');
  });

  it('does not call it a missed night when the heart rate looks asleep but no sleep synced', () => {
    const o = day(
      {
        sleeps: [
          ...ordinaryNights(),
          { start: `${D0}T23:00`, end: `${D1}T07:00`, unsynced: true },
        ],
        workouts: [run(D0)],
        until: `${D1}T09:00`,
      },
      D1,
    );
    expect(o.runningStrain).toMatchObject({ status: 'unknown', carriedIndex: 0 });
    expect(o.recovery.carried).toBeUndefined();
  });

  it('does not guess when nothing has synced since before bed', () => {
    const o = day(
      { sleeps: ordinaryNights(), workouts: [run(D0)], until: `${D1}T00:30` },
      D1,
      ts(`${D1}T09:30`),
    );
    expect(o.runningStrain.status).toBe('unknown');
    expect(o.recovery.carried).toBeUndefined();
  });

  it('counts effort past midnight on the day it belongs to and clears it with a good sleep', () => {
    const story: Story = {
      sleeps: [...ordinaryNights(), { start: `${D1}T03:00`, end: `${D1}T11:00` }],
      workouts: [[`${D1}T00:00`, `${D1}T02:00`]],
      until: `${D1}T14:00`,
    };
    const shiftDay = day(story, D0);
    const next = day(story, D1);
    expect(shiftDay.runningStrain.strainPct).toBeGreaterThan(shiftDay.strain.strainPct + 20);
    expect(next.runningStrain.strainPct).toBeLessThan(next.strain.strainPct - 20);
  });

  it('drives the strain target', () => {
    const o = day({ ...FORTY_FIVE_HOURS, sleeps: ordinaryNights(), until: `${D1}T12:00` }, D1);
    expect(o.targetStrain.currentPct).toBe(Math.round(o.runningStrain.strainPct));
  });
});

describe('recovery without sleep', () => {
  it('keeps yesterday’s recovery just after midnight while still up', () => {
    const story = { sleeps: ordinaryNights(), until: `${D1}T00:30` };
    const y = day(story, D0).recovery.score as number;
    const r = day(story, D1).recovery;
    expect(r.carried?.fromDate).toBe(D0);
    expect(Math.abs((r.score as number) - y)).toBeLessThanOrEqual(6);
  });

  it('drops the longer the person stays awake', () => {
    const at = (until: string) =>
      day({ sleeps: ordinaryNights(), until }, D1).recovery.score as number;
    const y = day({ sleeps: ordinaryNights(), until: `${D1}T01:00` }, D0).recovery.score as number;
    expect(at(`${D1}T07:00`)).toBeLessThan(y);
    expect(at(`${D1}T15:00`)).toBeLessThan(at(`${D1}T07:00`));
    // 32 hours awake: 15.5 past a normal day, at the 40 hour time constant, then the sleep owed.
    expect(at(`${D1}T15:00`)).toBeGreaterThan(y * 0.5);
    expect(at(`${D1}T15:00`)).toBeLessThan(y * 0.68);
  });

  it('is not 100 after the first sleep that follows 45 hours awake, and climbs back after that', () => {
    const o = day(FORTY_FIVE_HOURS, D2);
    const control = day(
      {
        ...FORTY_FIVE_HOURS,
        sleeps: [
          ...ordinaryNights(),
          { start: `${D0}T23:00`, end: `${D1}T07:00` },
          ...FORTY_FIVE_HOURS.sleeps.slice(-3),
        ],
      },
      D2,
    );
    expect(o.recovery.sleepLossPenalty).toBeGreaterThanOrEqual(6);
    expect(o.recovery.score as number).toBeLessThan((control.recovery.score as number) - 5);
    expect(day(FORTY_FIVE_HOURS, D4).recovery.sleepLossPenalty as number).toBeLessThan(
      o.recovery.sleepLossPenalty as number,
    );
    expect(day(FORTY_FIVE_HOURS, D4).recovery.score as number).toBeGreaterThan(
      o.recovery.score as number,
    );
  });

  it('is paid back by sleeping much longer', () => {
    const wake = (end: string) =>
      day(
        {
          sleeps: [...ordinaryNights(), { start: `${D1}T23:00`, end: `${D2}T${end}` }],
          until: `${D2}T20:00`,
        },
        D2,
      ).recovery.sleepLossPenalty as number;
    expect(wake('07:00')).toBeGreaterThan(wake('11:00'));
  });

  it('takes nothing off when the band was off that night', () => {
    const o = day(
      {
        sleeps: [...ordinaryNights(), { start: `${D1}T23:00`, end: `${D2}T07:00` }],
        off: [[`${D0}T22:00`, `${D1}T09:00`]],
        until: `${D2}T20:00`,
      },
      D2,
    );
    expect(o.recovery.sleepLossPenalty ?? 0).toBe(0);
  });

  it('raises sleep need for the night after a missed night, and tonight’s bedtime plan', () => {
    const o = day(FORTY_FIVE_HOURS, D2);
    expect(o.sleep.sleepNeedMin).toBeGreaterThanOrEqual(DEFAULT_USER_PROFILE.baseSleepNeedMin + 90);
    const tonight = day({ sleeps: ordinaryNights(), until: `${D1}T12:00` }, D1);
    expect(tonight.bedtimePlan?.sleepNeedMin).toBe(DEFAULT_USER_PROFILE.baseSleepNeedMin + 90);
  });
});

/** Sleeps 23:00-09:00 every second night for `cycles` rounds, then `after` nights of 23:00-07:30. */
function everyOtherDay(cycles: number, after = 0): Story {
  const sleeps = ordinaryNights();
  for (let i = 1; i <= cycles; i++) {
    const wake = shift(D0, i * 2);
    sleeps.push({ start: `${shift(wake, -1)}T23:00`, end: `${wake}T09:00` });
  }
  const last = shift(D0, cycles * 2);
  for (let i = 1; i <= after; i++) {
    sleeps.push({ start: `${shift(last, i - 1)}T23:00`, end: `${shift(last, i)}T07:30` });
  }
  return { sleeps, until: `${shift(last, after)}T20:00` };
}
/** The same bedtime every night for `n` nights, `hours` long. */
function shortNights(n: number, hours: number): Story {
  const sleeps = ordinaryNights();
  for (let i = 1; i <= n; i++) {
    const d = shift(D0, i);
    sleeps.push({ start: `${d}T00:00`, end: `${d}T0${hours}:00` });
  }
  return { sleeps, until: `${shift(D0, n)}T20:00` };
}
const lossAt = (story: Story) => {
  const o = day(story, dateOf(ts(story.until)));
  return {
    off: o.recovery.sleepLossPenalty as number,
    score: o.recovery.score as number,
    maxTarget: o.targetStrain.maxPct,
    capacity: o.targetStrain.capacityPct as number,
  };
};

describe('sleeping every other day', () => {
  it('lowers recovery and exercise capacity round after round, then levels out', () => {
    const [c1, c2, c4, c9, c10] = [1, 2, 4, 9, 10].map((n) => lossAt(everyOtherDay(n)));
    expect(c2.off).toBeGreaterThan(c1.off);
    expect(c4.off).toBeGreaterThan(c2.off);
    expect(c4.score).toBeLessThan(c1.score);
    expect(c10.score).toBeLessThan(c4.score);
    expect(c4.capacity).toBeLessThan(c1.capacity);
    expect(c10.maxTarget).toBeLessThan(c1.maxTarget);
    // Levelled out: another two days change next to nothing, and it is well short of the cap.
    expect(Math.abs(c10.off - c9.off)).toBeLessThanOrEqual(1);
    expect(c10.off).toBeGreaterThan(20);
    expect(c10.off).toBeLessThan(45);
  });

  it('is not undone by three good nights, but clears within about two weeks', () => {
    const none = lossAt(everyOtherDay(7)).off;
    const one = lossAt(everyOtherDay(7, 1)).off;
    const three = lossAt(everyOtherDay(7, 3)).off;
    expect(one).toBeLessThan(none);
    expect(three).toBeLessThan(one);
    expect(three).toBeGreaterThanOrEqual(5);
    expect(lossAt(everyOtherDay(7, 16)).off).toBe(0);
  });

  it('lets one skipped night go much sooner than two weeks of them', () => {
    expect(lossAt(everyOtherDay(1, 3)).off).toBeLessThan(lossAt(everyOtherDay(7, 3)).off / 2);
  });
});

describe('short sleep night after night', () => {
  it('costs more the shorter the nights and the longer it goes on', () => {
    const week4 = lossAt(shortNights(7, 4));
    const week6 = lossAt(shortNights(7, 6));
    expect(week4.off).toBeGreaterThan(week6.off);
    expect(week6.off).toBeGreaterThan(0);
    expect(lossAt(shortNights(14, 4)).off).toBeGreaterThan(week4.off);
    // Six hours a night levels off: the second week adds less than the first.
    expect(lossAt(shortNights(14, 6)).off - week6.off).toBeLessThan(week6.off);
  });

  it('takes nothing off for one short night, which the sleep score already covers', () => {
    expect(lossAt(shortNights(1, 5)).off).toBe(0);
  });

  it('leaves someone who sleeps enough at full capacity', () => {
    const { off, capacity } = lossAt(shortNights(5, 8));
    expect(off).toBe(0);
    expect(capacity).toBe(100);
  });
});

describe('long hours awake before a short sleep', () => {
  it('a nap after 40 hours awake does not reset recovery like a night would', () => {
    const sleeps = [...ordinaryNights(), { start: `${D1}T23:00`, end: `${D2}T01:00` }];
    const nap = lossAt({ sleeps, until: `${D2}T08:00` });
    const night = lossAt({
      sleeps: [...ordinaryNights(), { start: `${D1}T23:00`, end: `${D2}T07:00` }],
      until: `${D2}T14:00`,
    });
    expect(nap.off).toBeGreaterThan(night.off);
    expect(nap.score).toBeLessThan(night.score - 20);
  });

  it('a short nap after a night awake never costs more than the lost night itself', () => {
    const awake = day({ sleeps: ordinaryNights(), until: `${D1}T10:00` }, D1).recovery.score!;
    const slept = (end: string) =>
      day(
        { sleeps: [...ordinaryNights(), { start: `${D1}T10:00`, end: `${D1}T${end}` }], until: `${D1}T20:00` },
        D1,
      ).recovery.score!;
    const scores = ['10:20', '11:00', '12:00', '14:00', '17:00'].map(slept);
    expect(scores[0]).toBeGreaterThan(awake - 20);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
  });

  it('a short afternoon nap does not restart the hours awake', () => {
    const at = (sleeps: Sleep[]) => day({ sleeps, until: `${D1}T12:00` }, D1);
    const plain = at(ordinaryNights());
    const napped = at([...ordinaryNights(), { start: `${D0}T16:00`, end: `${D0}T16:20` }]);
    expect(napped.runningStrain.awakeHours!).toBeGreaterThan(plain.runningStrain.awakeHours! - 1);
    expect(Math.abs(napped.recovery.score! - plain.recovery.score!)).toBeLessThanOrEqual(2);
  });

  it('lowers exercise capacity while still awake', () => {
    const at = (until: string) => lossAt({ sleeps: ordinaryNights(), until }).capacity;
    expect(at(`${D0}T20:00`)).toBe(100);
    // 30 hours awake: -3 % in Oliver 2009, -5.25 % for a whole night across Craven 2022.
    expect(at(`${D1}T13:00`)).toBeGreaterThanOrEqual(92);
    expect(at(`${D1}T13:00`)).toBeLessThanOrEqual(97);
  });
});

describe('a night the band was off', () => {
  it('keeps the sleep already owed but adds none for the unknown night', () => {
    const story = everyOtherDay(5);
    const last = shift(D0, 10);
    const worn = lossAt({
      ...story,
      sleeps: [...story.sleeps, { start: `${last}T23:00`, end: `${shift(last, 1)}T07:00` },
        { start: `${shift(last, 1)}T23:00`, end: `${shift(last, 2)}T07:00` }],
      until: `${shift(last, 2)}T20:00`,
    }).off;
    const off = lossAt({
      ...story,
      sleeps: [...story.sleeps, { start: `${shift(last, 1)}T23:00`, end: `${shift(last, 2)}T07:00` }],
      off: [[`${last}T21:00`, `${shift(last, 1)}T09:00`]],
      until: `${shift(last, 2)}T20:00`,
    }).off;
    expect(off).toBeGreaterThan(0);
    expect(Math.abs(off - worn)).toBeLessThanOrEqual(2);
  });
});

describe('how the user says they slept', () => {
  // A broken week keeps the score away from 100, so there is room to go up as well as down.
  const plain: Story = {
    sleeps: [...ordinaryNights().slice(0, -1), { start: '2026-06-13T23:00', end: `${D0}T06:30`, poor: true }],
    until: `${D0}T12:00`,
  };
  const recoveryWith = (story: Story, date: string, rating?: number) =>
    day(rating == null ? story : { ...story, ratings: { [date]: rating } }, date).recovery;

  it('moves recovery a few points either way, more for a bad night than a good one', () => {
    const base = recoveryWith(plain, D0).score!;
    expect(base).toBeLessThan(96);
    const moved = [1, 2, 3, 4, 5].map((n) => recoveryWith(plain, D0, n).score! - base);
    expect(moved).toEqual([-8, -4, 0, 2, 4]);
    expect(recoveryWith(plain, D0, 1).sleepRatingAdjustment).toBe(-8);
    expect(recoveryWith(plain, D0).sleepRatingAdjustment).toBe(0);
  });

  it('does not let a good feeling cancel lost sleep, which people underestimate', () => {
    const after45h = { ...FORTY_FIVE_HOURS, until: `${D2}T20:00` };
    const base = recoveryWith(after45h, D2);
    expect(base.sleepLossPenalty).toBeGreaterThan(0);
    expect(recoveryWith(after45h, D2, 5).score).toBe(base.score);
    expect(recoveryWith(after45h, D2, 1).score).toBe(base.score! - 8);
  });

  it('stays in the score that is carried through a night without sleep', () => {
    const awake: Story = { ...plain, until: `${D1}T12:00` };
    const base = day(awake, D1).recovery;
    const rated = day({ ...awake, ratings: { [D0]: 1 } }, D1).recovery;
    expect(base.carried?.fromDate).toBe(D0);
    expect(rated.score).toBeLessThan(base.score!);
    expect(rated.sleepRatingAdjustment).toBe(0);
  });
});

describe('a nap after a night awake, with something added to the score', () => {
  const nap = (minutes: number, extra: Partial<Story>) => {
    const end = new Date(Date.parse(`${D1}T09:00:00Z`) + minutes * 60000).toISOString().slice(0, 16);
    const sleeps = minutes > 0 ? [...ordinaryNights(), { start: `${D1}T09:00`, end }] : ordinaryNights();
    return day({ sleeps, until: `${D1}T20:00`, ...extra }, D1).recovery.score!;
  };

  it.each([
    ['a learned bonus', { offset: 8 }],
    ['a good answer', { ratings: { [D0]: 5, [D1]: 5 } }],
    ['both', { offset: 8, ratings: { [D0]: 5, [D1]: 5 } }],
  ])('never scores lower for sleeping longer: %s', (_name, extra) => {
    const scores = [180, 240, 270, 300, 330, 360, 420, 480].map((m) => nap(m, extra));
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
  });
});

describe('the phone build, which reads its data asynchronously', () => {
  it('gives the same rated scores as the server build', async () => {
    const story: Story = { ...FORTY_FIVE_HOURS, ratings: { [D0]: 1, [D2]: 1, [D3]: 4 } };
    vi.useFakeTimers();
    vi.setSystemTime((ts(story.until) + 600) * 1000);
    const db = reader(story);
    const phoneDb = asyncReader(db);
    const recovery = (r: ReturnType<typeof buildTrends>) => r.points.map((p) => p.recoveryScore);
    expect(recovery(await buildTrendsAsync(phoneDb, 7, D4, undefined, TZ))).toEqual(
      recovery(buildTrends(db, 7, D4, undefined, TZ)),
    );
    for (const d of [D1, D2, D3]) {
      const phone = await buildDailyOverviewAsync(phoneDb, d, TZ);
      const server = buildDailyOverview(db, d, TZ);
      expect(phone.recovery).toEqual(server.recovery);
      expect(phone.sleepRating).toBe(server.sleepRating);
    }
    expect((await buildDailyOverviewAsync(phoneDb, D2, TZ)).recovery.sleepRatingAdjustment).toBe(-8);
  });
});

describe('Today and Trends agree on carried values', () => {
  const stories: Record<string, Story> = {
    'sleeping every other day': everyOtherDay(8),
    '45 hours awake': FORTY_FIVE_HOURS,
    'rated nights': { ...FORTY_FIVE_HOURS, ratings: { [D0]: 1, [D2]: 5, [D3]: 2 } },
    'naps around a night awake': {
      sleeps: [
        ...ordinaryNights(),
        { start: `${D0}T16:00`, end: `${D0}T16:20` },
        { start: `${D1}T10:00`, end: `${D1}T10:20` },
        { start: `${D1}T23:00`, end: `${D2}T07:00` },
      ],
      until: `${D2}T20:00`,
    },
    'short nights': {
      sleeps: [
        ...ordinaryNights(),
        { start: `${D1}T03:00`, end: `${D1}T07:00` },
        { start: `${D2}T02:00`, end: `${D2}T07:00`, poor: true },
        { start: `${D2}T23:00`, end: `${D3}T07:00` },
      ],
      workouts: [run(D0), run(D1), run(D2)],
      until: `${D3}T20:00`,
    },
    'band off for a night': {
      sleeps: [...ordinaryNights(), { start: `${D1}T23:00`, end: `${D2}T07:00` }],
      workouts: [run(D0)],
      off: [[`${D0}T21:00`, `${D1}T09:00`]],
      until: `${D3}T02:00`,
    },
  };
  for (const [name, story] of Object.entries(stories)) {
    for (const days of [7, 60]) {
      it(`${name}, ${days} day range`, () => {
        vi.useFakeTimers();
        vi.setSystemTime((ts(story.until) + 600) * 1000);
        const db = reader(story);
        const end = dateOf(ts(story.until));
        const points = buildTrends(db, days, end, undefined, TZ).points;
        for (const p of points.slice(-7)) {
          const o = buildDailyOverview(db, p.date, TZ);
          expect({
            date: p.date,
            pct: p.runningStrainPct,
            index: p.runningStrainIndex,
            recovery: p.recoveryScore,
            zone: p.recoveryZone,
            sleep: p.sleepScore,
          }).toEqual({
            date: p.date,
            pct: o.runningStrain.strainPct,
            index: o.runningStrain.strainIndex,
            recovery: o.recovery.score,
            zone: o.recovery.zone,
            sleep: o.sleep.score,
          });
        }
      });
    }
  }
});
