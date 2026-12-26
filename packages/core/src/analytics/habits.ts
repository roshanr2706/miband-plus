import type { AsyncPulseDataReader, HabitDefinition, PulseDataReader } from '../storage/types.js';
import { DEFAULT_HABITS, DEFAULT_USER_ID } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import type { TrendPoint } from './dashboardHelpers.js';
import { buildTrends, buildTrendsAsync } from './trends.js';
import { benjaminiHochberg, compareGroupsPValue, groupDifference, type HabitDay } from './habitStats.js';
import { mean } from './stats.js';

/** Logged days needed before any impact is shown (about 3 weeks). */
export const HABIT_MIN_LOGGED_DAYS = 21;
/** Each side of a comparison (days with / without the habit) needs at least this many days. */
export const HABIT_MIN_GROUP_DAYS = 4;
/** How far back the journal is analysed. */
export const HABIT_LOOKBACK_DAYS = 90;
/** Journal days returned for display (most recent first in the UI). */
export const HABIT_RECENT_LOG_DAYS = 14;

/** Share of shown effects that may be false on average (Benjamini-Hochberg). App's own choice. */
export const HABIT_FALSE_DISCOVERY_RATE = 0.1;

export type HabitMetricKey = 'restingHrBpm' | 'sleepScore' | 'recoveryScore';
export const HABIT_METRICS: readonly HabitMetricKey[] = ['restingHrBpm', 'sleepScore', 'recoveryScore'];

export interface HabitMetricImpact {
  metric: HabitMetricKey;
  /** Mean next-day value after days with the habit minus after days without it. */
  delta: number | null;
  withMean: number | null;
  withoutMean: number | null;
  withDays: number;
  withoutDays: number;
  /**
   * |delta| ÷ pooled SD (Cohen's d) bucketed; `none` below 0.2 or when the difference is not
   * clearer than chance.
   */
  strength: 'none' | 'small' | 'moderate' | 'strong' | null;
  /** True when the change is in the bad direction (higher resting HR, lower sleep/recovery). */
  worse: boolean | null;
}

export interface HabitImpact {
  habit: HabitDefinition;
  status: 'collecting' | 'ready';
  /** Days logged with / without this habit (within the lookback). */
  daysWith: number;
  daysWithout: number;
  metrics: HabitMetricImpact[];
}

export interface HabitsResponse {
  habits: HabitDefinition[];
  /** Recent journal entries, newest last: the day the habits happened and which were done. */
  log: Array<{ date: string; done: string[] }>;
  loggedDays: number;
  minLoggedDays: number;
  impact: HabitImpact[];
}

/** The user's habit list from their profile, or `DEFAULT_HABITS` when they have never edited it. */
export function resolveHabits(profileHabits: HabitDefinition[] | undefined): HabitDefinition[] {
  return profileHabits ?? DEFAULT_HABITS;
}

type HabitPoint = Pick<TrendPoint, HabitMetricKey | 'restingHrSource'>;

/** Where resting HR came from on most of `points`; its sources run at different levels. */
function mainRestingHrSource(points: HabitPoint[]): HabitPoint['restingHrSource'] {
  const counts = new Map<HabitPoint['restingHrSource'], number>();
  for (const p of points) {
    if (p.restingHrBpm != null) counts.set(p.restingHrSource, (counts.get(p.restingHrSource) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * Compares the morning after days with a habit to the morning after logged days without it:
 * next-day resting HR (from its most common source only), sleep score (the night that followed) and
 * recovery. Shown only after `HABIT_MIN_LOGGED_DAYS` logged days and with `HABIT_MIN_GROUP_DAYS` on
 * each side, and only when it is clearer than chance: a t-test per comparison (`compareGroupsPValue`), then the
 * false-discovery rule over every comparison on the card. This is an association in the user's
 * own data, not proof of cause.
 */
export function analyzeHabitImpact(
  habits: HabitDefinition[],
  logByDate: Map<string, Record<string, boolean>>,
  pointsByDate: Map<string, HabitPoint>,
): { loggedDays: number; impact: HabitImpact[] } {
  const loggedDates = [...logByDate.keys()].sort();
  const loggedDays = loggedDates.length;
  const mornings = loggedDates.flatMap((d) => pointsByDate.get(shiftIsoDate(d, 1)) ?? []);
  const rhrSource = mainRestingHrSource(mornings);
  /** Every comparison with enough days, for the false-discovery rule after the loop. */
  const tested: Array<{ metric: HabitMetricImpact; p: number }> = [];
  const impact = habits.map((habit): HabitImpact => {
    const withDates: string[] = [];
    const withoutDates: string[] = [];
    for (const d of loggedDates) {
      const entry = logByDate.get(d)!;
      if (entry[habit.id] === true) withDates.push(d);
      else if (entry[habit.id] === false) withoutDates.push(d);
    }
    const ready =
      loggedDays >= HABIT_MIN_LOGGED_DAYS &&
      withDates.length >= HABIT_MIN_GROUP_DAYS &&
      withoutDates.length >= HABIT_MIN_GROUP_DAYS;
    const metrics = HABIT_METRICS.map((metric): HabitMetricImpact => {
      const daysFor = (dates: string[], done: boolean): HabitDay[] =>
        dates.flatMap((date) => {
          const point = pointsByDate.get(shiftIsoDate(date, 1));
          if (metric === 'restingHrBpm' && point?.restingHrSource !== rhrSource) return [];
          const value = point?.[metric];
          return value != null && Number.isFinite(value) ? [{ date, done, value }] : [];
        });
      const daysW = daysFor(withDates, true);
      const daysWo = daysFor(withoutDates, false);
      const w = daysW.map((d) => d.value);
      const wo = daysWo.map((d) => d.value);
      const mw = mean(w);
      const mwo = mean(wo);
      const diff = groupDifference(w, wo);
      const enough = ready && w.length >= HABIT_MIN_GROUP_DAYS && wo.length >= HABIT_MIN_GROUP_DAYS;
      if (!enough || mw == null || mwo == null || !diff) {
        return {
          metric,
          delta: null,
          withMean: null,
          withoutMean: null,
          withDays: w.length,
          withoutDays: wo.length,
          strength: null,
          worse: null,
        };
      }
      const { delta, pooledSd } = diff;
      // No spread inside the groups leaves nothing to compare the difference with.
      const d = pooledSd > 0 ? Math.abs(delta) / pooledSd : 0;
      const strength = d >= 0.8 ? 'strong' : d >= 0.5 ? 'moderate' : d >= 0.2 ? 'small' : 'none';
      const result: HabitMetricImpact = {
        metric,
        delta: Math.round(delta * 10) / 10,
        withMean: Math.round(mw * 10) / 10,
        withoutMean: Math.round(mwo * 10) / 10,
        withDays: w.length,
        withoutDays: wo.length,
        strength,
        worse: strength === 'none' ? false : metric === 'restingHrBpm' ? delta > 0 : delta < 0,
      };
      tested.push({ metric: result, p: compareGroupsPValue([...daysW, ...daysWo]) });
      return result;
    });
    return {
      habit,
      status: ready ? 'ready' : 'collecting',
      daysWith: withDates.length,
      daysWithout: withoutDates.length,
      metrics,
    };
  });
  const passes = benjaminiHochberg(tested.map((c) => c.p), HABIT_FALSE_DISCOVERY_RATE);
  tested.forEach(({ metric }, i) => {
    if (passes[i]) return;
    metric.strength = 'none';
    metric.worse = false;
  });
  return { loggedDays, impact };
}

function assemble(
  habits: HabitDefinition[],
  logByDate: Map<string, Record<string, boolean>>,
  points: TrendPoint[],
  endDate: string,
): HabitsResponse {
  const pointsByDate = new Map(points.map((p) => [p.date, p]));
  const { loggedDays, impact } = analyzeHabitImpact(habits, logByDate, pointsByDate);
  const recentStart = shiftIsoDate(endDate, -(HABIT_RECENT_LOG_DAYS - 1));
  const log = [...logByDate.entries()]
    .filter(([d]) => d >= recentStart)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, entry]) => ({
      date,
      done: Object.entries(entry)
        .filter(([, v]) => v)
        .map(([id]) => id),
    }));
  return { habits, log, loggedDays, minLoggedDays: HABIT_MIN_LOGGED_DAYS, impact };
}

/** Habit list, recent journal and impact for the `HABIT_LOOKBACK_DAYS` ending on `endDate`. */
export function buildHabitsResponse(
  db: PulseDataReader,
  endDate: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): HabitsResponse {
  const habits = resolveHabits(db.getUserProfile(userId).habits);
  const logStart = shiftIsoDate(endDate, -HABIT_LOOKBACK_DAYS);
  const logByDate = db.getHabitLogByDateRange?.(logStart, endDate, userId) ?? new Map();
  const points =
    logByDate.size >= HABIT_MIN_LOGGED_DAYS
      ? buildTrends(db, HABIT_LOOKBACK_DAYS, endDate, userId, timeZone).points
      : [];
  return assemble(habits, logByDate, points, endDate);
}

/**
 * Async variant of `buildHabitsResponse` for readers whose queries return promises (the mobile SQLite store).
 */
export async function buildHabitsResponseAsync(
  db: AsyncPulseDataReader,
  endDate: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): Promise<HabitsResponse> {
  const habits = resolveHabits((await db.getUserProfile(userId)).habits);
  const logStart = shiftIsoDate(endDate, -HABIT_LOOKBACK_DAYS);
  const logByDate = db.getHabitLogByDateRange
    ? await db.getHabitLogByDateRange(logStart, endDate, userId)
    : new Map<string, Record<string, boolean>>();
  const points =
    logByDate.size >= HABIT_MIN_LOGGED_DAYS
      ? (await buildTrendsAsync(db, HABIT_LOOKBACK_DAYS, endDate, userId, timeZone)).points
      : [];
  return assemble(habits, logByDate, points, endDate);
}

/**
 * Validates a `PUT /api/habits/log` body `{ date, done: string[] }` against the user's habit
 * list. Returns the full entry (every habit marked done or not) or `null` when malformed or the
 * date is after `today`.
 */
export function parseHabitLogPayload(
  body: unknown,
  habits: HabitDefinition[],
  today: string,
): { date: string; entry: Record<string, boolean> } | null {
  if (!body || typeof body !== 'object') return null;
  const { date, done } = body as Record<string, unknown>;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return null;
  if (!Array.isArray(done) || done.some((x) => typeof x !== 'string')) return null;
  const ids = new Set(habits.map((h) => h.id));
  if (done.some((x) => !ids.has(x as string))) return null;
  const entry: Record<string, boolean> = {};
  for (const h of habits) entry[h.id] = done.includes(h.id);
  return { date, entry };
}
