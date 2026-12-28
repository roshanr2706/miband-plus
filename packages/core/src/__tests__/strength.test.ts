import { describe, expect, it } from 'vitest';
import {
  calculateDailyStrain,
  estimateOneRepMax,
  liftingTrimp,
  parseStrengthPayload,
  STRENGTH_EXERCISES,
  strengthSessionFromDb,
  summarizeStrength,
  MUSCLE_GROUPS,
  type StrengthSession,
} from '../index.js';

const NOW = 1_797_000_000;
const DAY = 86400;
const session = (date: string, startTime: number, exercises: StrengthSession['exercises']): StrengthSession => ({
  startTime,
  endTime: startTime + 3600,
  date,
  effort: 7,
  exercises,
});
const lift = (id: string, sets: Array<[number, number | null]>) => ({
  id,
  label: null,
  muscle: null,
  sets: sets.map(([reps, kg]) => ({ reps, kg })),
});

describe('strength log payload', () => {
  const body = {
    startTime: NOW - 3600,
    endTime: NOW,
    effort: 7,
    exercises: [{ id: 'squat', sets: [{ reps: 5, kg: 80 }, { reps: 5, kg: 0 }] }],
  };

  it('accepts built-in and own exercises', () => {
    const parsed = parseStrengthPayload(
      { ...body, exercises: [...body.exercises, { id: 'custom:x', label: ' Face Pull ', muscle: 'back', sets: [{ reps: 12 }] }] },
      'UTC',
      NOW,
    );
    expect(parsed?.session.exercises[0].sets).toEqual([{ reps: 5, kg: 80 }, { reps: 5, kg: null }]);
    expect(parsed?.session.exercises[1]).toMatchObject({ id: 'custom:face pull', label: 'Face Pull', muscle: 'back' });
    expect(parsed?.replaces).toBeNull();
  });

  it('rejects anything malformed', () => {
    const bad = [
      null,
      { ...body, startTime: NOW + 60, endTime: NOW + 120 },
      { ...body, endTime: body.startTime },
      { ...body, endTime: body.startTime + 7 * 3600 },
      { ...body, effort: 11 },
      { ...body, exercises: [] },
      { ...body, exercises: [{ id: 'squat', sets: [] }] },
      { ...body, exercises: [{ id: 'squat', sets: [{ reps: 0 }] }] },
      { ...body, exercises: [{ id: 'squat', sets: [{ reps: 5, kg: -1 }] }] },
      { ...body, exercises: [{ id: 'toString', sets: [{ reps: 5 }] }] },
      { ...body, exercises: [{ id: 'own', label: 'X', muscle: 'ear', sets: [{ reps: 5 }] }] },
    ];
    for (const b of bad) expect(parseStrengthPayload(b, 'UTC', NOW)).toBeNull();
  });

  it('keeps a session whose stored exercises cannot be read', () => {
    const row = { start_ts: 1, end_ts: 2, date: '2026-12-01', effort: null, exercises_json: '{' };
    expect(strengthSessionFromDb(row)).toMatchObject({ startTime: 1, exercises: [] });
  });
});

describe('strength summary', () => {
  it('counts sets fully for the muscles trained and half for helpers', () => {
    const r = summarizeStrength(
      [
        session('2026-12-20', NOW, [lift('bench_press', [[8, 60], [8, 60]])]),
        session('2026-12-10', NOW - 10 * DAY, [lift('bench_press', [[8, 60]])]),
      ],
      [],
      '2026-12-20',
    );
    expect(r.weeklySets).toEqual([
      { muscle: 'chest', sets: 2 },
      { muscle: 'triceps', sets: 1 },
      { muscle: 'shoulders', sets: 1 },
    ]);
  });

  it('finds records by estimated one-rep max, and bodyweight ones by reps', () => {
    expect(estimateOneRepMax({ reps: 1, kg: 100 })).toBe(100);
    expect(estimateOneRepMax({ reps: 6, kg: 100 })).toBe(120);
    expect(estimateOneRepMax({ reps: 20, kg: 50 })).toBeNull();
    const r = summarizeStrength(
      [
        session('2026-12-18', NOW - 2 * DAY, [lift('squat', [[5, 100]]), lift('pull_up', [[6, null], [9, null]])]),
        session('2026-12-20', NOW, [lift('squat', [[8, 95], [3, 100]])]),
      ],
      [],
      '2026-12-20',
    );
    const squat = r.records.find((x) => x.id === 'squat');
    expect(squat).toMatchObject({ best: { reps: 8, kg: 95 }, isNew: true, date: '2026-12-20' });
    const pull = r.records.find((x) => x.id === 'pull_up');
    expect(pull).toMatchObject({ best: { reps: 9, kg: null }, oneRepMaxKg: null, isNew: false });
    expect(r.sessions[0].date).toBe('2026-12-20');
    expect(r.recentExercises[0].id).toBe('squat');
  });

  it('offers a band strength workout until it is logged', () => {
    const w = { startTime: NOW, endTime: NOW + 1800, date: '2026-12-20', sportKey: 'strength_training', category: '' };
    expect(summarizeStrength([], [w as never], '2026-12-20').unlogged).toEqual({ startTime: NOW, endTime: NOW + 1800 });
    const logged = [session('2026-12-20', NOW + 60, [lift('squat', [[5, 100]])])];
    expect(summarizeStrength(logged, [w as never], '2026-12-20').unlogged).toBeNull();
  });

  it('only names known muscles', () => {
    for (const { main, also } of Object.values(STRENGTH_EXERCISES)) {
      for (const m of [...main, ...also]) expect(MUSCLE_GROUPS).toContain(m);
    }
  });
});

describe('lifting load in strain', () => {
  const opts = { age: 30, sex: 'male' as const, customMaxHr: 190, restingHr: 60 };
  const lifting = { startTime: NOW, endTime: NOW + 3600, effort: 7 };
  const hr = (bpm: number) => Array.from({ length: 60 }, (_, i) => ({ timestamp: NOW + i * 60, bpm }));

  it('tops heart rate load up to the effort, never double counts', () => {
    const felt = liftingTrimp(7, 60, 'male');
    const low = calculateDailyStrain(hr(100), { ...opts, strength: [lifting] });
    expect(low.rawTrimp).toBeCloseTo(felt, 0);
    expect(low.rawTrimp).toBeGreaterThan(calculateDailyStrain(hr(100), opts).rawTrimp);
    const high = calculateDailyStrain(hr(180), { ...opts, strength: [lifting] });
    expect(high.rawTrimp).toBe(calculateDailyStrain(hr(180), opts).rawTrimp);
  });

  it('adds nothing without an effort, and leaves cardio minutes alone', () => {
    const plain = calculateDailyStrain(hr(100), opts);
    expect(calculateDailyStrain(hr(100), { ...opts, strength: [{ ...lifting, effort: null }] })).toEqual(plain);
    expect(calculateDailyStrain(hr(100), { ...opts, strength: [lifting] }).zones).toEqual(plain.zones);
  });

  it('gives more load for harder and longer sessions', () => {
    expect(liftingTrimp(8, 60, 'male')).toBeCloseTo(2 * liftingTrimp(4, 60, 'male'), 6);
    expect(liftingTrimp(6, 60, 'male')).toBeCloseTo(2 * liftingTrimp(6, 30, 'male'), 6);
  });
});
