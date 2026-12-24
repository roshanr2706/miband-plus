import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDailyOverview,
  buildTrends,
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
  };
}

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
    expect(at(`${D1}T15:00`)).toBe(Math.round(y / 2));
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
    expect(o.recovery.sleepLossPenalty).toBeGreaterThanOrEqual(15);
    expect(o.recovery.score as number).toBeLessThan((control.recovery.score as number) - 15);
    expect(day(FORTY_FIVE_HOURS, D4).recovery.sleepLossPenalty).toBe(0);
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

describe('Today and Trends agree on carried values', () => {
  const stories: Record<string, Story> = {
    '45 hours awake': FORTY_FIVE_HOURS,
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
