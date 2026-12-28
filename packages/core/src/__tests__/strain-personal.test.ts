import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AsyncPulseDataReader,
  buildDailyOverview,
  buildDailyOverviewAsync,
  buildTrends,
  buildTrendsAsync,
  buildWeeklyPlan,
  DEFAULT_USER_PROFILE,
  type HeartRateSample,
  type PulseDataReader,
  shiftIsoDate,
  type StoredSleepRow,
  type StoredWorkoutRow,
  strainFromTrimp,
  summarizeDayHr,
  type UserProfileSettings,
} from '../index.js';

// Made-up people only. END is a Friday; "now" is the next day, so END is a finished day.
const TZ = 'UTC';
const END = '2026-09-18';
const at = (date: string, h: number) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000) + h * 3600;

interface Day {
  /** Minutes of a 150 bpm session at 17:00. */
  train?: number;
  /** Heart rate of the session, if not 150. */
  bpm?: number;
  /** Band off all day, or worn only from 9:00 for this many hours (no sleep recorded). */
  off?: boolean;
  onlyHours?: number;
  /** Band on only for the session. */
  onlySession?: boolean;
  noRhr?: boolean;
  sleepMin?: number;
}

interface Person {
  /** Oldest first, ending on END. */
  days: Day[];
  profile?: Partial<UserProfileSettings>;
  workouts?: StoredWorkoutRow[];
}

function reader(p: Person): PulseDataReader {
  const hr = new Map<string, HeartRateSample[]>();
  const sleep: StoredSleepRow[] = [];
  p.days.forEach((day, i) => {
    const date = shiftIsoDate(END, i - p.days.length + 1);
    if (day.off) return;
    const samples: HeartRateSample[] = [];
    const start = at(date, day.onlySession ? 17 : day.onlyHours != null ? 9 : 0);
    const end = day.onlySession
      ? start + (day.train ?? 0) * 60
      : day.onlyHours != null
        ? start + day.onlyHours * 3600
        : at(date, 24);
    const session = [at(date, 17), at(date, 17) + (day.train ?? 0) * 60];
    for (let t = start; t < end; t += 60) {
      const bpm = t >= session[0] && t < session[1] ? (day.bpm ?? 150) : t < at(date, 7) ? 52 : 74;
      samples.push({ timestamp: t, bpm });
    }
    hr.set(date, samples);
    if (day.onlyHours != null || day.onlySession) return;
    const durationMin = day.sleepMin ?? 450;
    const wake = at(date, 7);
    sleep.push({
      date,
      startTime: wake - durationMin * 60,
      endTime: wake,
      durationMin,
      deepMin: Math.round(durationMin * 0.2),
      remMin: Math.round(durationMin * 0.23),
      lightMin: Math.round(durationMin * 0.57),
      awakeMin: 10,
      efficiency: 94,
      stages: [],
      avgHrvMs: null,
      minHrvMs: null,
      maxHrvMs: null,
      hrvAnalysisTimeSec: null,
      avgHr: day.noRhr ? null : 54,
      restHr: day.noRhr ? 0 : 50 + (i % 3),
      inBedStartTs: null,
      inBedEndTs: null,
      breathRate: null,
      breathQuality: null,
      tzOffsetMin: 0,
    } as StoredSleepRow);
  });
  const pick = <T>(m: Map<string, T>, s: string, e: string) =>
    new Map([...m].filter(([d]) => d >= s && d <= e));
  return {
    getHeartRateByDateRange: (s, e) => pick(hr, s, e),
    getRestingHrRange: () => new Map(),
    getSleepSessionsByDateRange: (s, e) => sleep.filter((r) => r.date >= s && r.date <= e),
    getSpO2ByDateRange: () => new Map(),
    getSpO2SamplesByTimestampRange: () => [],
    getStepsByDateRange: () => new Map(),
    getCaloriesByDateRange: () => new Map(),
    getWorkoutsByDateRange: (s, e) => (p.workouts ?? []).filter((w) => w.date >= s && w.date <= e),
    getUserProfile: () => ({ ...DEFAULT_USER_PROFILE, ...p.profile }),
  };
}

const repeat = (n: number, day: (i: number) => Day): Day[] => Array.from({ length: n }, (_, i) => day(i));
const today = (p: Person, date = END) => buildDailyOverview(reader(p), date, TZ);
const SESSION: Day = { train: 60 };

/** Trains hard most days, about 150 TRIMP a day. */
const ATHLETE = repeat(100, () => ({ train: 95 }));
/** A short walk now and then. */
const UNTRAINED = repeat(100, (i) => ({ train: i % 5 === 0 ? 20 : 0 }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${shiftIsoDate(END, 1)}T12:00:00Z`));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('days without the band', () => {
  it('does not take a few hours of wear for a day of rest', () => {
    const worn = today({ days: [...ATHLETE, SESSION] });
    const briefly = today({
      days: [...ATHLETE, ...repeat(10, () => ({ onlyHours: 4 })), SESSION],
    });
    expect(briefly.trainingLoad.chronicTrimp28d).toBeGreaterThan(worn.trainingLoad.chronicTrimp28d * 0.95);
    expect(briefly.trainingLoad.status).not.toBe('undertraining');
    // The short day still shows its own effort.
    const shortDay = today({ days: [...ATHLETE, { onlyHours: 9, train: 30 }] });
    expect(shortDay.strain.rawTrimp).toBeGreaterThan(30);
  });

  it('keeps the training load of someone who wears the band under ten hours a day', () => {
    // Four sessions a week of 30 to 70 minutes at 140 to 157 bpm, band on for nothing else.
    const workoutsOnly = today({
      days: repeat(119, (i) =>
        [0, 2, 4, 5].includes(i % 7)
          ? { onlySession: true, train: 30 + ((i * 13) % 41), bpm: 140 + ((i * 7) % 18) }
          : { off: true },
      ),
    });
    expect(workoutsOnly.trainingLoad).toMatchObject({ wornDays: 16, calibrating: false });
    expect(workoutsOnly.trainingLoad.chronicTrimp28d).toBeGreaterThan(50);
    expect(workoutsOnly.trainingLoad.chronicTrimp28d).toBeLessThan(110);
    expect(workoutsOnly.trainingLoad.acwr).toBeGreaterThan(0.7);
    expect(workoutsOnly.trainingLoad.acwr).toBeLessThan(1.4);

    // 9:00 to 18:45, training every second day.
    const office = today({ days: repeat(119, (i) => ({ onlyHours: 9.75, train: i % 2 ? 0 : 50 })) });
    expect(office.trainingLoad.calibrating).toBe(false);
  });

  it('leaves days without the band out of the load, however long the gap', () => {
    const p = { days: [...ATHLETE, ...repeat(21, () => ({ off: true })), ...repeat(14, () => ({ train: 95 }))] };
    const { trainingLoad } = today(p);
    expect(trainingLoad.calibrating).toBe(false);
    // Same training before and after the gap: nothing is rising fast.
    expect(trainingLoad.acwr).toBeCloseTo(1, 1);
  });

  it('copes with no data at all and with one night', () => {
    const none = today({ days: [{ off: true }] });
    expect(none.strain.strainPct).toBe(0);
    expect(none.trainingLoad.wornDays).toBe(0);
    const one = today({ days: [{}] });
    expect(Number.isFinite(one.runningStrain.strainPct)).toBe(true);
  });

  it('works for a child, an older woman and someone with nothing filled in', () => {
    for (const profile of [
      { age: 11, sex: 'female' as const },
      { age: 78, sex: 'female' as const },
      { age: 30, sex: 'other' as const, weightKg: null, heightCm: null },
    ]) {
      const o = today({ days: [...repeat(60, (i) => ({ train: (i % 3) * 20 })), SESSION], profile });
      expect(o.strain.strainPct).toBeGreaterThan(0);
      expect(o.strain.strainPct).toBeLessThanOrEqual(100);
    }
  });
});

describe('a load too heavy for one night', () => {
  const FULL: Day = { sleepMin: 480 };
  /** Running strain on each of the `mornings` days after a long session, all with full nights. */
  const after = (days: Day[], session: Day, mornings: number, rest: Day = FULL, workouts: StoredWorkoutRow[] = []) => {
    const p = { days: [...days, session, ...repeat(mornings, () => rest)], workouts };
    return [
      today(p, shiftIsoDate(END, -mornings)),
      ...repeat(mornings, () => ({})).map((_, i) => today(p, shiftIsoDate(END, i + 1 - mornings))),
    ];
  };

  it('clears an ordinary hard day in one full night, as before', () => {
    const [day, morning] = after(UNTRAINED, { train: 120, ...FULL }, 1);
    expect(day.strain.rawTrimp).toBeLessThan(240);
    expect(day.strain.strainPct).toBeGreaterThan(85);
    expect(morning.runningStrain).toMatchObject({ status: 'rested', carriedIndex: 0 });
    expect(morning.runningStrain.strainPct).toBe(morning.strain.strainPct);
  });

  it('leaves the part above one full scale for the next night', () => {
    const [day, first, second] = after(UNTRAINED, { train: 220, ...FULL }, 2);
    expect(day.strain.rawTrimp).toBeGreaterThan(300);
    expect(first.runningStrain.status).toBe('heavy_load');
    expect(first.runningStrain.carriedIndex).toBe(
      strainFromTrimp(day.strain.rawTrimp - 240).strainIndex,
    );
    expect(second.runningStrain).toMatchObject({ status: 'rested', carriedIndex: 0 });
  });

  it('clears more per night for someone whose logged workouts raised their ceiling', () => {
    const long = [-30, -12].map((d) => ({
      date: shiftIsoDate(END, d),
      startTime: at(shiftIsoDate(END, d), 8),
      endTime: at(shiftIsoDate(END, d), 13),
      durationSec: 5 * 3600,
      avgHr: 150,
      maxHr: 165,
      sportKey: 'road_cycling',
      category: 'cycling',
      zonesSec: { warmup: 0, fatBurn: 0, aerobic: 18_000, anaerobic: 0, extreme: 0 },
    })) as unknown as StoredWorkoutRow[];
    const [day, first] = after(ATHLETE, { train: 220, ...FULL }, 1, FULL, long);
    expect(first.runningStrain).toMatchObject({ status: 'rested', carriedIndex: 0 });
    expect(day.strain.rawTrimp).toBeGreaterThan(300);
  });

  it('takes several mornings for an ultra, then ends', () => {
    const [day, ...mornings] = after(UNTRAINED, { train: 300, bpm: 180, ...FULL }, 5);
    expect(day.strain.rawTrimp).toBeGreaterThan(800);
    const carried = mornings.map((m) => m.runningStrain.carriedIndex);
    expect(carried[1]).toBeGreaterThan(0);
    expect(carried[4]).toBe(0);
    expect([...carried].sort((a, b) => b - a)).toEqual(carried);
  });

  it('still blames a short night when the night was short', () => {
    const [, first] = after(UNTRAINED, { train: 300, ...FULL }, 1, { sleepMin: 240 });
    expect(first.runningStrain.status).toBe('short_sleep');
  });
});

describe('Today and Trends agree on a personal ceiling', () => {
  /** Changing load, gaps, short days, missing resting HR, short nights, a max HR and a ceiling that rise. */
  const MIXED: Person = {
    days: repeat(190, (i) => {
      if (i % 37 > 32) return { off: true };
      if (i % 50 === 20) return { train: 290, bpm: 175 };
      if (i % 11 === 5) return { onlyHours: 4 + (i % 7), train: i % 2 ? 30 : 0 };
      return {
        train: Math.max(10, i - 50) * (i % 3 === 0 ? 0 : 1),
        noRhr: i % 9 === 4,
        sleepMin: i % 8 === 0 ? 260 : 450,
      };
    }),
    workouts: [-60, -20].map((d) => ({
      date: shiftIsoDate(END, d),
      startTime: at(shiftIsoDate(END, d), 17),
      endTime: at(shiftIsoDate(END, d), 18),
      durationSec: 3600,
      avgHr: d === -60 ? 185 : 178,
      maxHr: 197,
      sportKey: 'indoor_cycling',
      category: 'cycling',
      zonesSec: { warmup: 0, fatBurn: 0, aerobic: 3600, anaerobic: 0, extreme: 0 },
    })) as unknown as StoredWorkoutRow[],
  };
  const summed = (db: PulseDataReader): PulseDataReader => ({
    ...db,
    getDayHrSummaryByDateRange: (s, e) =>
      [...db.getHeartRateByDateRange(s, e)].map(([d, hr]) => summarizeDayHr(d, hr)),
  });
  const asyncReader = (db: PulseDataReader): AsyncPulseDataReader =>
    Object.fromEntries(
      Object.entries(db).map(([name, read]) => [
        name,
        async (...args: unknown[]) => (read as (...a: unknown[]) => unknown)(...args),
      ]),
    ) as unknown as AsyncPulseDataReader;

  it('gives the same values for every date in 90 days', () => {
    const db = reader(MIXED);
    const trends = buildTrends(db, 90, END, 'default', TZ);
    for (const p of trends.points) {
      const o = buildDailyOverview(db, p.date, TZ);
      expect({
        date: p.date,
        strain: p.strainPct,
        index: p.strainIndex,
        running: p.runningStrainPct,
        trimp: p.rawTrimp,
        sleep: p.sleepScore,
        recovery: p.recoveryScore,
      }).toEqual({
        date: p.date,
        strain: o.strain.strainPct,
        index: o.strain.strainIndex,
        running: o.runningStrain.strainPct,
        trimp: o.strain.rawTrimp,
        sleep: o.sleep.score,
        recovery: o.recovery.score,
      });
    }
    expect(trends.trainingLoad).toEqual(buildDailyOverview(db, END, TZ).trainingLoad);
    expect(trends.trainingLoad).toEqual(buildTrends(db, 7, END, 'default', TZ).trainingLoad);
  }, 60_000);

  it('is the same from a database that sums up heart rate, and from the async builders', async () => {
    const raw = reader(MIXED);
    const db = summed(raw);
    const fromRaw = [buildDailyOverview(raw, END, TZ), buildTrends(raw, 30, END, 'default', TZ)];
    expect([buildDailyOverview(db, END, TZ), buildTrends(db, 30, END, 'default', TZ)]).toEqual(fromRaw);
    const phone = asyncReader(db);
    expect([
      await buildDailyOverviewAsync(phone, END, TZ),
      await buildTrendsAsync(phone, 30, END, 'default', TZ),
    ]).toEqual(fromRaw);
  }, 60_000);

  it('counts the same lifting load on every date, also before the raw readings start', async () => {
    const raw = reader(MIXED);
    const lifts = [-120, -70, -45, -20, -3, 0].map((d) => ({
      startTime: at(shiftIsoDate(END, d), 12),
      endTime: at(shiftIsoDate(END, d), 13),
      date: shiftIsoDate(END, d),
      effort: 9,
      exercises: [],
    }));
    const lifted = { ...summed(raw), getStrengthSessionsByDateRange: (s: string, e: string) => lifts.filter((l) => l.date >= s && l.date <= e) };
    const trends = buildTrends(lifted, 90, END, 'default', TZ);
    const plain = buildTrends(raw, 90, END, 'default', TZ);
    expect(trends.points.filter((p, i) => p.rawTrimp !== plain.points[i].rawTrimp).map((p) => p.date)).toEqual(
      lifts.slice(1).map((l) => l.date),
    );
    for (const { date } of lifts) {
      const today = buildDailyOverview(lifted, date, TZ);
      const point = trends.points.find((p) => p.date === date);
      if (point) expect([point.rawTrimp, point.strainPct]).toEqual([today.strain.rawTrimp, today.strain.strainPct]);
    }
    expect(trends.trainingLoad).not.toEqual(plain.trainingLoad);
    expect(trends.trainingLoad).toEqual(buildDailyOverview(lifted, END, TZ).trainingLoad);
    expect((await buildTrendsAsync(asyncReader(lifted), 90, END, 'default', TZ)).trainingLoad).toEqual(trends.trainingLoad);
  }, 60_000);

  it('does not load months of raw heart rate when the database sums it up', () => {
    const raw = reader(MIXED);
    const starts: string[] = [];
    const db = summed(raw);
    const counted: PulseDataReader = {
      ...db,
      getHeartRateByDateRange: (s, e) => {
        starts.push(s);
        return raw.getHeartRateByDateRange(s, e);
      },
    };
    buildDailyOverview(counted, END, TZ);
    expect(starts).toHaveLength(1);
    expect(starts[0] >= shiftIsoDate(END, -35)).toBe(true);
  });
});

describe('weekly plan', () => {
  it('leaves barely worn days out of the average strain but keeps their cardio minutes', () => {
    // Monday to Thursday are finished; Tuesday the band was on for three idle hours.
    vi.setSystemTime(new Date(`${END}T22:00:00Z`));
    const days = [...repeat(60, () => ({ train: 40 })), { train: 40 }, { onlyHours: 3 }, { train: 40 }, { train: 40 }, { train: 40 }];
    const week = buildWeeklyPlan(reader({ days }), END, 'default', TZ).thisWeek;
    const full = buildWeeklyPlan(
      reader({ days: days.map((d) => (d.onlyHours ? { train: 40 } : d)) }),
      END,
      'default',
      TZ,
    ).thisWeek;
    expect(week.avgStrainPct).toBeCloseTo(full.avgStrainPct as number, 0);
    // 40 vigorous minutes count double, on four days.
    expect(week.cardioMin).toBe(4 * 80);
  });
});
