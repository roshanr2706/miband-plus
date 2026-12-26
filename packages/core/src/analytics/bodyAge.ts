import type { AsyncPulseDataReader, PulseDataReader, StoredSleepRow, StoredWorkoutRow, UserProfileSettings } from '../storage/types.js';
import { DEFAULT_USER_ID } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import type { TrendPoint, TrendsResponse } from './dashboardHelpers.js';
import {
  dedupeWorkoutRows,
  extractEpisodeTzOffsetMin,
  getEpisodeWindow,
  getPrimaryOvernightEpisode,
} from './dashboardHelpers.js';
import { calculateCardioFitness } from './fitness.js';
import { calculateSleepRegularity, dedupeStoredSleepRows } from './sleep.js';
import { friendVo2 } from './friendNorms.js';
import { resolveEffectiveMaxHrForDate } from './strain.js';
import { buildTrends, buildTrendsAsync } from './trends.js';
import { clamp, interpolateLinear, mean, round1 } from './stats.js';

/** Weekly points in the trend. */
export const BODY_AGE_WEEKS = 8;
/** Largest total distance from real age in years, VO2 max included (app's own choice). */
export const BODY_AGE_MAX_ADJUST_YEARS = 8;
/**
 * Youngest body age shown (or real age when that is lower). App's own choice: the studies behind
 * the factors are on adults.
 */
const BODY_AGE_MIN_YEARS = 15;
/**
 * Years per mL/kg/min of VO2 max: 10 × ln(0.89) / 3.5. The mortality hazard ratio of 0.89 per MET
 * is from a pooled review (PMC11103301), 10 × ln(hazard ratio) is Spiegelhalter 2016.
 */
export const BODY_AGE_YEARS_PER_VO2 = -0.33;
/** Largest effect of VO2 max, years either way (app's own choice). */
const BODY_AGE_VO2_MAX_YEARS = 5;
/** Neutral resting HR: the mean was 65.5 bpm in 92,457 adults with a wearable (PMC7001906). */
export const BODY_AGE_RHR_REF_BPM = 65;
/** Years per bpm: 10 × ln(1.09) / 10, from a risk ratio of 1.09 per 10 bpm (PMC4754196). */
export const BODY_AGE_YEARS_PER_BPM = 0.086;
/** Neutral regularity score. App's own choice: its score is not the index the study used. */
const REGULARITY_NEUTRAL = 70;
/**
 * Years by average steps a day. From hazard ratios of 1 / 0.60 / 0.55 / 0.47 at medians of
 * 3,553 / 5,801 / 7,842 / 10,901 steps (PubMed 35247352), set to 0 at 7,000. Low step counts partly
 * reflect existing illness, so the top value is an upper bound.
 */
const STEPS_YEARS = { at: [3500, 5800, 7000, 7800, 10900], years: [5.5, 0.5, 0, -0.4, -1.9] } as const;
/**
 * Years by weekly minutes at 60 % of heart rate reserve or more. From risk ratios of
 * 0.77 / 0.69 / 0.66 at 4.375 / 8.75 / 17.5 MET hours a week against none (Oxford pooled analysis,
 * link in docs/algorithms.md), set to 0 at 75 minutes.
 */
const CARDIO_YEARS = { at: [0, 37.5, 75, 150], years: [3.7, 1.1, 0, -0.4] } as const;
/** Finished days with data a week needs before steps or cardio are judged (app's own choice: over half). */
export const BODY_AGE_MIN_WEEK_DAYS = 4;
/** Days of trend data fetched (8 weeks plus most of a 60-day resting HR baseline). */
const TREND_DAYS = 90;
/** Days of workouts fetched: 8 weeks plus a year in which a high heart rate counts towards max HR. */
const WORKOUT_DAYS = 365 + 7 * BODY_AGE_WEEKS;

export type BodyAgeFactor = 'restingHr' | 'sleepRegularity' | 'steps' | 'cardio';

export interface BodyAgeContribution {
  factor: BodyAgeFactor;
  /** The input (bpm, 0–100 score, steps/day, minutes/week); `null` when missing. */
  value: number | null;
  /** Years added (+) or taken off (−). Steps and cardio carry half each when both are known. */
  years: number;
}

export interface BodyAgeEstimate {
  /** Week end date (local). */
  date: string;
  bodyAge: number;
  /** Starting point: real age, moved by how far VO2 max is from the median when there is one. */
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

/** Years a factor is worth on its own. */
export function factorYears(factor: BodyAgeFactor, value: number): number {
  switch (factor) {
    case 'restingHr':
      return clamp((value - BODY_AGE_RHR_REF_BPM) * BODY_AGE_YEARS_PER_BPM, -1.5, 3);
    case 'sleepRegularity':
      // Size of effect from a study of sleep regularity and mortality (PMC10782501): about +2.9
      // years for the least regular fifth, −0.7 for the most regular.
      return value < REGULARITY_NEUTRAL
        ? Math.min(3, (REGULARITY_NEUTRAL - value) / 15)
        : (REGULARITY_NEUTRAL - value) / 40;
    case 'steps':
      return interpolateLinear(STEPS_YEARS.at, STEPS_YEARS.years, value);
    case 'cardio':
      return interpolateLinear(CARDIO_YEARS.at, CARDIO_YEARS.years, value);
  }
}

export interface BodyAgeInput {
  date: string;
  actualAge: number;
  sex: UserProfileSettings['sex'];
  /** Calibrated VO2 max; `null` when no outdoor workout qualified. */
  vo2Max: number | null;
  restingHrBpm: number | null;
  sleepRegularityScore: number | null;
  avgSteps: number | null;
  weeklyCardioMin: number | null;
}

/** Combines real age, VO2 max and the four lifestyle factors. */
export function estimateBodyAge(input: BodyAgeInput): BodyAgeEstimate {
  const vo2Years =
    input.vo2Max == null
      ? 0
      : round1(
          clamp(
            BODY_AGE_YEARS_PER_VO2 * (input.vo2Max - friendVo2(input.actualAge, input.sex, 50)),
            -BODY_AGE_VO2_MAX_YEARS,
            BODY_AGE_VO2_MAX_YEARS,
          ),
        );
  const values: Record<BodyAgeFactor, number | null> = {
    restingHr: input.restingHrBpm,
    sleepRegularity: input.sleepRegularityScore,
    steps: input.avgSteps,
    cardio: input.weeklyCardioMin,
  };
  // Steps and cardio measure the same behaviour, so together they count once (app's own choice).
  const activityShare = input.avgSteps != null && input.weeklyCardioMin != null ? 0.5 : 1;
  const contributions = (Object.keys(values) as BodyAgeFactor[]).map((factor) => {
    const value = values[factor];
    const share = factor === 'steps' || factor === 'cardio' ? activityShare : 1;
    return {
      factor,
      value: value == null ? null : Math.round(value),
      years: value == null ? 0 : round1(factorYears(factor, value) * share),
    };
  });
  const adjust = clamp(
    contributions.reduce((s, c) => s + c.years, vo2Years),
    -BODY_AGE_MAX_ADJUST_YEARS,
    BODY_AGE_MAX_ADJUST_YEARS,
  );
  return {
    date: input.date,
    bodyAge: round1(
      Math.max(Math.min(BODY_AGE_MIN_YEARS, input.actualAge), input.actualAge + adjust),
    ),
    base: round1(input.actualAge + vo2Years),
    baseSource: input.vo2Max != null ? 'fitness_age' : 'age',
    contributions,
    factorsAvailable: contributions.filter((c) => c.value != null).length,
  };
}

function assemble(
  profile: UserProfileSettings,
  today: string,
  trends: TrendsResponse,
  sleepRows: StoredSleepRow[],
  workouts: StoredWorkoutRow[],
  timeZone: string,
): BodyAgeResponse {
  const byDate = new Map(trends.points.map((p) => [p.date, p]));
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
    // Today is still filling up: its steps are left out and it is not one of the days needed.
    const finished = week.filter((p) => p.date !== today);
    const steps = finished.filter((p) => p.steps > 0).map((p) => p.steps);
    const wornDays = finished.filter((p) => p.hasHrData !== false).length;
    const regularity = calculateSleepRegularity(
      range(end, 14)
        .map((d) => nightsByDate.get(d))
        .filter((n): n is NonNullable<typeof n> => n != null),
      timeZone,
    );
    const vo2Max =
      end === today
        ? trends.cardioFitness.vo2Max // the value on the fitness card
        : calculateCardioFitness({
            age: profile.age,
            sex: profile.sex,
            customMaxHr: resolveEffectiveMaxHrForDate(profile.age, profile.customMaxHr, workouts, end),
            weightKg: profile.weightKg,
            restingHrBaseline: mean(
              range(shiftIsoDate(end, -1), 60)
                .map((d) => byDate.get(d)?.restingHrBpm)
                .filter((v): v is number => v != null),
            ),
            workouts: workouts.filter((x) => x.date >= shiftIsoDate(end, -60) && x.date <= end),
          }).vo2Max;
    const est = estimateBodyAge({
      date: end,
      actualAge: profile.age,
      sex: profile.sex,
      vo2Max,
      restingHrBpm: mean(rhrs),
      sleepRegularityScore: regularity?.score ?? null,
      avgSteps: steps.length >= BODY_AGE_MIN_WEEK_DAYS ? mean(steps) : null,
      // A week with the band mostly off has no cardio reading; it is not a week with no cardio.
      weeklyCardioMin:
        week.length === 7 && wornDays >= BODY_AGE_MIN_WEEK_DAYS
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
 * Body age: a weekly estimate that starts from real age and is adjusted by VO2 max (when there is
 * one), resting HR, sleep regularity, steps and cardio minutes. Uses Trends values so it matches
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
  const trends = buildTrends(db, TREND_DAYS, today, userId, timeZone);
  const sleepRows = db.getSleepSessionsByDateRange(shiftIsoDate(start, -1), today, userId);
  const workouts = dedupeWorkoutRows(db.getWorkoutsByDateRange(shiftIsoDate(today, -WORKOUT_DAYS), today, userId));
  return assemble(profile, today, trends, sleepRows, workouts, timeZone);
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
  const trends = await buildTrendsAsync(db, TREND_DAYS, today, userId, timeZone);
  const sleepRows = await db.getSleepSessionsByDateRange(shiftIsoDate(start, -1), today, userId);
  const workouts = dedupeWorkoutRows(await db.getWorkoutsByDateRange(shiftIsoDate(today, -WORKOUT_DAYS), today, userId));
  return assemble(profile, today, trends, sleepRows, workouts, timeZone);
}
