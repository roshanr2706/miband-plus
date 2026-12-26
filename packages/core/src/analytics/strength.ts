import type { StrengthExercise, StrengthSession, StrengthSet } from '../domain/types.js';
import {
  type AsyncPulseDataReader,
  DEFAULT_USER_ID,
  type PulseDataReader,
  type StoredWorkoutRow,
} from '../storage/types.js';
import { formatDateInTz, shiftIsoDate } from '../time/index.js';
import { round1 } from './stats.js';

export const MUSCLE_GROUPS = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** Built-in exercises: the muscles they train directly, then the ones they train along the way. */
export const STRENGTH_EXERCISES: Record<string, { main: MuscleGroup[]; also: MuscleGroup[] }> = {
  bench_press: { main: ['chest'], also: ['triceps', 'shoulders'] },
  incline_press: { main: ['chest'], also: ['shoulders', 'triceps'] },
  push_up: { main: ['chest'], also: ['triceps', 'shoulders'] },
  dip: { main: ['chest', 'triceps'], also: ['shoulders'] },
  chest_fly: { main: ['chest'], also: [] },
  overhead_press: { main: ['shoulders'], also: ['triceps'] },
  lateral_raise: { main: ['shoulders'], also: [] },
  pull_up: { main: ['back'], also: ['biceps'] },
  lat_pulldown: { main: ['back'], also: ['biceps'] },
  row: { main: ['back'], also: ['biceps'] },
  biceps_curl: { main: ['biceps'], also: [] },
  triceps_extension: { main: ['triceps'], also: [] },
  squat: { main: ['quads', 'glutes'], also: ['hamstrings'] },
  leg_press: { main: ['quads'], also: ['glutes'] },
  lunge: { main: ['quads', 'glutes'], also: ['hamstrings'] },
  leg_extension: { main: ['quads'], also: [] },
  deadlift: { main: ['hamstrings', 'glutes', 'back'], also: ['quads'] },
  romanian_deadlift: { main: ['hamstrings', 'glutes'], also: ['back'] },
  leg_curl: { main: ['hamstrings'], also: [] },
  hip_thrust: { main: ['glutes'], also: ['hamstrings'] },
  calf_raise: { main: ['calves'], also: [] },
  crunch: { main: ['core'], also: [] },
  plank: { main: ['core'], also: [] },
};

/** A set counts half for a muscle that only helps (Pelland et al. 2024). */
const HELPER_SET_SHARE = 0.5;
/** Repetition formulas for a one-rep max drift apart above about ten reps. */
const ONE_RM_MAX_REPS = 10;

export const STRENGTH_MAX_EXERCISES = 30;
export const STRENGTH_MAX_SETS = 30;
const STRENGTH_MAX_LENGTH_SEC = 6 * 3600;

function isMuscle(v: unknown): v is MuscleGroup {
  return (MUSCLE_GROUPS as readonly unknown[]).includes(v);
}

function parseSet(v: unknown): StrengthSet | null {
  if (!v || typeof v !== 'object') return null;
  const { reps, kg } = v as Record<string, unknown>;
  if (typeof reps !== 'number' || !Number.isInteger(reps) || reps < 1 || reps > 500) return null;
  if (kg != null && (typeof kg !== 'number' || !Number.isFinite(kg) || kg < 0 || kg > 1000)) return null;
  return { reps, kg: kg ? Math.round((kg as number) * 100) / 100 : null };
}

/** Reads stored or submitted exercises; null when any part is malformed. */
export function parseStrengthExercises(v: unknown): StrengthExercise[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > STRENGTH_MAX_EXERCISES) return null;
  const out: StrengthExercise[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object') return null;
    const { id, label, muscle, sets } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !Array.isArray(sets)) return null;
    if (sets.length === 0 || sets.length > STRENGTH_MAX_SETS) return null;
    const cleanSets = sets.map(parseSet);
    if (cleanSets.some((s) => s == null)) return null;
    const done = cleanSets as StrengthSet[];
    if (Object.prototype.hasOwnProperty.call(STRENGTH_EXERCISES, id)) {
      out.push({ id, label: null, muscle: null, sets: done });
      continue;
    }
    const name = typeof label === 'string' ? label.trim().slice(0, 40) : '';
    if (name === '' || !isMuscle(muscle)) return null;
    out.push({ id: `custom:${name.toLowerCase()}`, label: name, muscle, sets: done });
  }
  return out;
}

/**
 * Validates a `PUT /api/strength` body (`{ startTime, endTime, effort, exercises, replaces? }`).
 * `replaces` is the start time the session had before an edit. Null for anything malformed.
 */
export function parseStrengthPayload(
  body: unknown,
  timeZone: string,
  nowSec: number,
): { session: StrengthSession; replaces: number | null } | null {
  if (!body || typeof body !== 'object') return null;
  const { startTime, endTime, effort, exercises, replaces } = body as Record<string, unknown>;
  if (typeof startTime !== 'number' || typeof endTime !== 'number') return null;
  if (!Number.isInteger(startTime) || !Number.isInteger(endTime)) return null;
  if (startTime <= 946684800 || startTime > nowSec || endTime <= startTime) return null;
  if (endTime - startTime > STRENGTH_MAX_LENGTH_SEC) return null;
  if (
    effort != null &&
    (typeof effort !== 'number' || !Number.isInteger(effort) || effort < 1 || effort > 10)
  ) {
    return null;
  }
  if (replaces != null && (typeof replaces !== 'number' || !Number.isInteger(replaces))) return null;
  const parsed = parseStrengthExercises(exercises);
  if (!parsed) return null;
  return {
    session: {
      startTime,
      endTime,
      date: formatDateInTz(startTime, timeZone),
      effort: (effort as number | null | undefined) ?? null,
      exercises: parsed,
    },
    replaces: (replaces as number | null | undefined) ?? null,
  };
}

/** `strength_sessions` as SQLite returns it. */
export interface StrengthSessionDbRow {
  start_ts: number;
  end_ts: number;
  date: string;
  effort: number | null;
  exercises_json: string;
}

export function strengthSessionFromDb(r: StrengthSessionDbRow): StrengthSession {
  let exercises: StrengthExercise[] = [];
  try {
    exercises = parseStrengthExercises(JSON.parse(r.exercises_json)) ?? [];
  } catch {
    // Unreadable row: keep the session, without its exercises.
  }
  return {
    startTime: Number(r.start_ts),
    endTime: Number(r.end_ts),
    date: r.date,
    effort: r.effort == null ? null : Number(r.effort),
    exercises,
  };
}

/** Epley's estimate of the most the user could lift once; null for bodyweight or high-rep sets. */
export function estimateOneRepMax(set: StrengthSet): number | null {
  if (!set.kg || set.reps > ONE_RM_MAX_REPS) return null;
  return set.reps === 1 ? set.kg : round1(set.kg * (1 + set.reps / 30));
}

/** True when `a` beats `b`: by estimated one-rep max, then weight, then reps. */
function beats(a: StrengthSet, b: StrengthSet): boolean {
  const keys = (s: StrengthSet) => [estimateOneRepMax(s) ?? 0, s.kg ?? 0, s.reps];
  const [x, y] = [keys(a), keys(b)];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export interface StrengthRecord {
  id: string;
  label: string | null;
  best: StrengthSet;
  oneRepMaxKg: number | null;
  date: string;
  /** Set in the past 7 days, beating an earlier session. */
  isNew: boolean;
}

export interface StrengthResponse {
  /** Newest first. */
  sessions: StrengthSession[];
  records: StrengthRecord[];
  /** Hard sets per muscle over the past 7 days, most first; only muscles with some. */
  weeklySets: Array<{ muscle: MuscleGroup; sets: number }>;
  /** Exercises used so far, latest first, with their latest sets. */
  recentExercises: StrengthExercise[];
  /** A strength workout the band recorded in the past two days that has no log yet. */
  unlogged: { startTime: number; endTime: number } | null;
}

const RECENT_SESSIONS = 30;

/** True for a strength workout recorded by the band. */
export function isStrengthWorkout(w: Pick<StoredWorkoutRow, 'sportKey' | 'category'>): boolean {
  return /strength|weight|dumbbell|barbell|power_?lift/i.test(`${w.sportKey} ${w.category}`);
}

export function summarizeStrength(
  sessions: StrengthSession[],
  workouts: StoredWorkoutRow[],
  today: string,
): StrengthResponse {
  const ordered = [...sessions].sort((a, b) => a.startTime - b.startTime);
  const weekStart = shiftIsoDate(today, -6);
  const records = new Map<string, StrengthRecord>();
  const latest = new Map<string, StrengthExercise>();
  const sets = new Map<MuscleGroup, number>();
  for (const session of ordered) {
    const inWeek = session.date >= weekStart && session.date <= today;
    for (const ex of session.exercises) {
      latest.delete(ex.id);
      latest.set(ex.id, ex);
      const best = ex.sets.reduce((a, b) => (beats(b, a) ? b : a));
      const old = records.get(ex.id);
      if (!old || beats(best, old.best)) {
        records.set(ex.id, {
          id: ex.id,
          label: ex.label,
          best,
          oneRepMaxKg: estimateOneRepMax(best),
          date: session.date,
          isNew: inWeek && old != null,
        });
      }
      if (!inWeek) continue;
      const { main, also } = STRENGTH_EXERCISES[ex.id] ?? {
        main: isMuscle(ex.muscle) ? [ex.muscle] : [],
        also: [],
      };
      for (const m of main) sets.set(m, (sets.get(m) ?? 0) + ex.sets.length);
      for (const m of also) sets.set(m, (sets.get(m) ?? 0) + ex.sets.length * HELPER_SET_SHARE);
    }
  }
  const unlogged = workouts
    .filter(
      (w) =>
        w.date >= shiftIsoDate(today, -1) &&
        isStrengthWorkout(w) &&
        !ordered.some((s) => s.startTime < w.endTime && s.endTime > w.startTime),
    )
    .sort((a, b) => b.startTime - a.startTime)[0];
  const recentExercises = [...latest.values()].reverse();
  const order = new Map(recentExercises.map((e, i) => [e.id, i]));
  return {
    sessions: ordered.reverse().slice(0, RECENT_SESSIONS),
    records: [...records.values()].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)),
    weeklySets: [...sets.entries()]
      .map(([muscle, n]) => ({ muscle, sets: n }))
      .sort((a, b) => b.sets - a.sets),
    recentExercises,
    unlogged: unlogged ? { startTime: unlogged.startTime, endTime: unlogged.endTime } : null,
  };
}

const FIRST_DATE = '2000-01-01';

export function buildStrengthResponse(
  db: PulseDataReader,
  today: string,
  userId = DEFAULT_USER_ID,
): StrengthResponse {
  return summarizeStrength(
    db.getStrengthSessionsByDateRange?.(FIRST_DATE, today, userId) ?? [],
    db.getWorkoutsByDateRange(shiftIsoDate(today, -1), today, userId),
    today,
  );
}

export async function buildStrengthResponseAsync(
  db: AsyncPulseDataReader,
  today: string,
  userId = DEFAULT_USER_ID,
): Promise<StrengthResponse> {
  return summarizeStrength(
    (await db.getStrengthSessionsByDateRange?.(FIRST_DATE, today, userId)) ?? [],
    await db.getWorkoutsByDateRange(shiftIsoDate(today, -1), today, userId),
    today,
  );
}
