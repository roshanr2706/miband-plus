import type { AsyncPulseDataReader, PulseDataReader, StoredSleepRow, StoredWorkoutRow, UserProfileSettings } from '../storage/types.js';
import { DEFAULT_USER_ID } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import type { TrendPoint } from './dashboardHelpers.js';
import {
  dedupeWorkoutRows,
  extractEpisodeTzOffsetMin,
  getEpisodeWindow,
  getPrimaryOvernightEpisode,
} from './dashboardHelpers.js';
import { calculateCardioFitness } from './fitness.js';
import { calculateSleepRegularity, dedupeStoredSleepRows } from './sleep.js';
import { buildTrends, buildTrendsAsync } from './trends.js';
import { clamp, mean, round1 } from './stats.js';

/** Weekly points in the trend. */
export const BODY_AGE_WEEKS = 8;
/** Largest total adjustment from the lifestyle factors (years, either way). */
export const BODY_AGE_MAX_ADJUST_YEARS = 8;
/** Body age stays within this many years of real age. */
export const BODY_AGE_MAX_GAP_YEARS = 12;
/**
 * Share of the fitness-age gap carried into the base. Fitness age comes from VO2 max alone and
 * can sit 15+ years from real age; half weight leaves room for the other four factors.
 */
export const BODY_AGE_FITNESS_WEIGHT = 0.5;
/** Resting HR: one year per 5 bpm away from 60 bpm, at most ±3 years. */
export const BODY_AGE_RHR_REF_BPM = 60;
export const BODY_AGE_RHR_BPM_PER_YEAR = 5;
/** Days of trend data fetched (8 weeks plus most of a 60-day resting HR baseline). */
const TREND_DAYS = 90;

export type BodyAgeFactor = 'restingHr' | 'sleepRegularity' | 'steps' | 'cardio';

export interface BodyAgeContribution {
  factor: BodyAgeFactor;
  /** The input (bpm, 0–100 score, steps/day, minutes/week); `null` when missing. */
  value: number | null;
  /** Years added (+) or taken off (−). */
  years: number;
}

export interface BodyAgeEstimate {
  /** Week end date (local). */
  date: string;
  bodyAge: number;
  /** Starting point: real age, moved halfway towards fitness age when there is one. */
  base: number;
  baseSource: 'fitness_age' | 'age';
  contributions: BodyAgeContribution[];
  /** Factors with data (0–4). */
  factorsAvailable: number;
}

export interface BodyAgeResponse {
  actualAge: number;
  /** Newest last; weeks without any data are left out. */
  weeks: BodyAgeEstimate[];
  current: BodyAgeEstimate | null;
  /** Always true: body age is an estimate, not a measurement. */
  isEstimate: true;
}

/** Years for each factor; documented so the estimate stays explainable. */
export function factorYears(factor: BodyAgeFactor, value: number): number {
  switch (factor) {
    case 'restingHr':
      return clamp((value - BODY_AGE_RHR_REF_BPM) / BODY_AGE_RHR_BPM_PER_YEAR, -3, 3);
    case 'sleepRegularity':
      // 70 is neutral; ±1 year per 15 points, at most ±2.
      return clamp((70 - value) / 15, -2, 2);
    case 'steps':
      // 7,000/day is neutral; +2 at 3,000 or fewer, −1.5 at 10,000 or more.
      return value > 7000 ? -clamp((value - 7000) / 2000, 0, 1.5) : clamp((7000 - value) / 2000, 0, 2);
    case 'cardio':
      // 75 min/week is neutral; −1 at 150, −2 at 225+, +1 at none.
      return clamp(1 - value / 75, -2, 1);
  }
}

/** Combines fitness age (or real age) with the four lifestyle factors. */
export function estimateBodyAge(input: {
  date: string;
  actualAge: number;
  fitnessAge: number | null;
  restingHrBpm: number | null;
  sleepRegularityScore: number | null;
  avgSteps: number | null;
  weeklyCardioMin: number | null;
}): BodyAgeEstimate {
  const base =
    input.fitnessAge == null
      ? input.actualAge
      : round1(input.actualAge + BODY_AGE_FITNESS_WEIGHT * (input.fitnessAge - input.actualAge));
  const values: Record<BodyAgeFactor, number | null> = {
    restingHr: input.restingHrBpm,
    sleepRegularity: input.sleepRegularityScore,
    steps: input.avgSteps,
    cardio: input.weeklyCardioMin,
  };
  const contributions = (Object.keys(values) as BodyAgeFactor[]).map((factor) => {
    const value = values[factor];
    return {
      factor,
      value: value == null ? null : Math.round(value),
      years: value == null ? 0 : round1(factorYears(factor, value)),
    };
  });
  const adjust = clamp(
    contributions.reduce((s, c) => s + c.years, 0),
    -BODY_AGE_MAX_ADJUST_YEARS,
    BODY_AGE_MAX_ADJUST_YEARS,
  );
  return {
    date: input.date,
    bodyAge: round1(
      clamp(
        base + adjust,
        Math.max(15, input.actualAge - BODY_AGE_MAX_GAP_YEARS),
        input.actualAge + BODY_AGE_MAX_GAP_YEARS,
      ),
    ),
    base,
    baseSource: input.fitnessAge != null ? 'fitness_age' : 'age',
    contributions,
    factorsAvailable: contributions.filter((c) => c.value != null).length,
  };
}

function assemble(
  profile: UserProfileSettings,
  today: string,
  points: TrendPoint[],
  sleepRows: StoredSleepRow[],
  workouts: StoredWorkoutRow[],
  timeZone: string,
): BodyAgeResponse {
  const byDate = new Map(points.map((p) => [p.date, p]));
  const nightsByDate = new Map<string, { date: string; startTime: number; endTime: number; tzOffsetMin: number | null }>();
  const rowsByDate = new Map<string, StoredSleepRow[]>();
  for (const r of dedupeStoredSleepRows(sleepRows)) {
    const list = rowsByDate.get(r.date) ?? [];
    list.push(r);
    rowsByDate.set(r.date, list);
  }
  for (const [d, rows] of rowsByDate) {
    const ep = getPrimaryOvernightEpisode(rows);
    if (ep) nightsByDate.set(d, { date: d, ...getEpisodeWindow(ep), tzOffsetMin: extractEpisodeTzOffsetMin(ep) });
  }
  const range = (end: string, days: number) =>
    Array.from({ length: days }, (_, i) => shiftIsoDate(end, i - days + 1));

  const weeks: BodyAgeEstimate[] = [];
  for (let w = BODY_AGE_WEEKS - 1; w >= 0; w--) {
    const end = shiftIsoDate(today, -7 * w);
    const week = range(end, 7)
      .map((d) => byDate.get(d))
      .filter((p): p is TrendPoint => p != null);
    if (week.length === 0) continue;
    const rhrs = week.map((p) => p.restingHrBpm).filter((v): v is number => v != null);
    const steps = week.filter((p) => p.steps > 0).map((p) => p.steps);
    const regularity = calculateSleepRegularity(
      range(end, 14)
        .map((d) => nightsByDate.get(d))
        .filter((n): n is NonNullable<typeof n> => n != null),
      timeZone,
    );
    const baselineRhr = mean(
      range(end, 60)
        .map((d) => byDate.get(d)?.restingHrBpm)
        .filter((v): v is number => v != null),
    );
    const fitness = calculateCardioFitness({
      age: profile.age,
      sex: profile.sex,
      customMaxHr: profile.customMaxHr,
      weightKg: profile.weightKg,
      restingHrBaseline: baselineRhr,
      workouts: workouts.filter((x) => x.date >= shiftIsoDate(end, -60) && x.date <= end),
    });
    const est = estimateBodyAge({
      date: end,
      actualAge: profile.age,
      fitnessAge: fitness.fitnessAge,
      restingHrBpm: mean(rhrs),
      sleepRegularityScore: regularity?.score ?? null,
      avgSteps: mean(steps),
      // A week without the band has no cardio reading; it is not a week with no cardio.
      weeklyCardioMin:
        week.length === 7 && week.some((p) => p.hasHrData !== false)
          ? week.reduce((s, p) => s + p.aerobicMin, 0)
          : null,
    });
    if (est.factorsAvailable > 0 || est.baseSource === 'fitness_age') weeks.push(est);
  }
  return {
    actualAge: profile.age,
    weeks,
    current: weeks.length > 0 && weeks[weeks.length - 1].date === today ? weeks[weeks.length - 1] : null,
    isEstimate: true,
  };
}

/**
 * Body age: a weekly estimate built from fitness age (or real age when there is none), adjusted
 * by resting HR, sleep regularity, steps and cardio minutes. Uses Trends values so it matches
 * the rest of the app. An estimate for motivation, not a medical measure.
 */
export function buildBodyAge(
  db: PulseDataReader,
  today: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): BodyAgeResponse {
  const profile = db.getUserProfile(userId);
  const start = shiftIsoDate(today, -TREND_DAYS);
  const points = buildTrends(db, TREND_DAYS, today, userId, timeZone).points;
  const sleepRows = db.getSleepSessionsByDateRange(shiftIsoDate(start, -1), today, userId);
  const workouts = dedupeWorkoutRows(db.getWorkoutsByDateRange(start, today, userId));
  return assemble(profile, today, points, sleepRows, workouts, timeZone);
}

/**
 * Async variant of `buildBodyAge` for readers whose queries return promises (the mobile SQLite store).
 */
export async function buildBodyAgeAsync(
  db: AsyncPulseDataReader,
  today: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): Promise<BodyAgeResponse> {
  const profile = await db.getUserProfile(userId);
  const start = shiftIsoDate(today, -TREND_DAYS);
  const points = (await buildTrendsAsync(db, TREND_DAYS, today, userId, timeZone)).points;
  const sleepRows = await db.getSleepSessionsByDateRange(shiftIsoDate(start, -1), today, userId);
  const workouts = dedupeWorkoutRows(await db.getWorkoutsByDateRange(start, today, userId));
  return assemble(profile, today, points, sleepRows, workouts, timeZone);
}
