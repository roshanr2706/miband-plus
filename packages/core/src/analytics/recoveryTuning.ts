import type { AsyncPulseDataReader, PulseDataReader, RecoveryTuningRow } from '../storage/types.js';
import { DEFAULT_USER_ID } from '../storage/types.js';
import { shiftIsoDate } from '../time/index.js';
import type { TrendPoint } from './dashboardHelpers.js';
import { median } from './stats.js';
import { buildTrends, buildTrendsAsync } from './trends.js';
import { TUNING_LOOKBACK_DAYS, TUNING_MIN_ANSWERS, tuningFor, tuningStart } from './tuningRows.js';

/** The most the score can be shifted, and the most the lost-sleep points can be scaled. */
export const TUNING_MAX_OFFSET = 8;
export const TUNING_LOSS_SCALE_MIN = 0.7;
export const TUNING_LOSS_SCALE_MAX = 1.3;

/** The recovery score each answer stands for, awful to great. This app's own scale. */
const FEELING_SCORE = [25, 45, 65, 80, 92] as const;

/** Spread of one answer around the score it stands for, and how far people plausibly differ. */
const ANSWER_NOISE = 15;
const OFFSET_PRIOR = 5;
const LOSS_SCALE_PRIOR = 0.2;

/** Answers the first check trains on before it starts predicting the next one. */
const CHECK_START = 10;
/** The learned score has to predict answers this much better than the plain one to be switched on. */
const CHECK_MIN_GAIN = 0.05;

/** Days a heart rate is compared with, and how many of them are needed. */
const HR_BASELINE_DAYS = 28;
const HR_BASELINE_MIN = 7;
const HR_MIN_SD = 2.5;

export interface TuningRecord {
  date: string;
  /** How the user felt, 1–5. */
  feeling: number;
  /** Recovery before the answer and before anything learned. */
  base: number;
  /** Points of `base` taken off for lost sleep. */
  lossPoints: number;
  /** Resting and daytime heart rate were both no higher than usual. */
  hrSteady: boolean;
}

export interface TuningFit {
  offset: number;
  lossScale: number;
}

/**
 * How far the answer is from the score. Feeling better than the score only counts when heart rate
 * agrees, because people short of sleep mostly do not notice it; feeling worse always counts.
 */
function gap(r: TuningRecord): number {
  const g = FEELING_SCORE[r.feeling - 1] - r.base;
  return g > 0 && !r.hrSteady ? 0 : g;
}

/**
 * Least squares for `gap = offset − (lossScale − 1) × lossPoints`, pulled towards "no change"
 * (a normal prior on both), so few or noisy answers move it little.
 */
export function fitTuning(records: readonly TuningRecord[]): TuningFit {
  const noise = ANSWER_NOISE ** 2;
  let a = noise / OFFSET_PRIOR ** 2;
  let b = 0;
  let c = noise / LOSS_SCALE_PRIOR ** 2;
  let u = 0;
  let v = 0;
  for (const r of records) {
    const x = -r.lossPoints;
    const g = gap(r);
    a += 1;
    b += x;
    c += x * x;
    u += g;
    v += x * g;
  }
  const det = a * c - b * b;
  const offset = (c * u - b * v) / det;
  const change = (a * v - b * u) / det;
  return {
    offset: Math.max(-TUNING_MAX_OFFSET, Math.min(TUNING_MAX_OFFSET, offset)),
    lossScale: Math.max(TUNING_LOSS_SCALE_MIN, Math.min(TUNING_LOSS_SCALE_MAX, 1 + change)),
  };
}

/**
 * Predicts each answer from only the answers before it, with and without learning, and returns the
 * share of the error that learning removes (negative when it makes things worse).
 */
export function tuningGain(records: readonly TuningRecord[]): number {
  let plain = 0;
  let learned = 0;
  for (let i = CHECK_START; i < records.length; i++) {
    const r = records[i];
    const fit = fitTuning(records.slice(0, i));
    const g = gap(r);
    plain += Math.abs(g);
    learned += Math.abs(g - (fit.offset - (fit.lossScale - 1) * r.lossPoints));
  }
  return plain > 0 ? 1 - learned / plain : 0;
}

/**
 * Whether answers rise and fall with the score. Always giving the same answer, or a random one,
 * says nothing about how recovery works, however well a shift would fit it. `strict` asks for a
 * correlation that chance alone gives less than once in 20 tries (Fisher's z).
 */
function answersFollowScore(records: readonly TuningRecord[], strict: boolean): boolean {
  const n = records.length;
  if (n < 4) return false;
  const mx = records.reduce((s, r) => s + r.base, 0) / n;
  const my = records.reduce((s, r) => s + r.feeling, 0) / n;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const r of records) {
    xx += (r.base - mx) ** 2;
    yy += (r.feeling - my) ** 2;
    xy += (r.base - mx) * (r.feeling - my);
  }
  if (xx === 0 || yy === 0) return false;
  const corr = xy / Math.sqrt(xx * yy);
  return strict ? Math.atanh(Math.min(0.999, corr)) * Math.sqrt(n - 3) > 1.645 : corr > 0;
}

/** Whether `value` is no more than one SD above the median of the 28 days before it. */
function isSteady(points: readonly TrendPoint[], i: number, pick: (p: TrendPoint) => number | null | undefined) {
  const value = pick(points[i]);
  if (value == null) return null;
  const before = points
    .slice(Math.max(0, i - HR_BASELINE_DAYS), i)
    .map(pick)
    .filter((v): v is number => v != null);
  if (before.length < HR_BASELINE_MIN) return null;
  const mid = median(before) as number;
  const mad = median(before.map((v) => Math.abs(v - mid))) as number;
  return value <= mid + Math.max(HR_MIN_SD, 1.4826 * mad);
}

export function tuningRecords(
  points: readonly TrendPoint[],
  feelings: Map<string, number>,
): TuningRecord[] {
  const out: TuningRecord[] = [];
  points.forEach((p, i) => {
    const feeling = feelings.get(p.date);
    if (feeling == null || p.recoveryBase == null || p.recoveryZone === 'calibrating') return;
    const day = isSteady(points, i, (q) => q.dayRestingHrBpm);
    const night = isSteady(points, i, (q) => q.restingHrBpm);
    out.push({
      date: p.date,
      feeling,
      base: p.recoveryBase,
      lossPoints: p.recoveryLossPoints ?? 0,
      // No daytime reading means no agreement; a night without sleep has no resting heart rate.
      hrSteady: day === true && night !== false,
    });
  });
  return out;
}

/** What to store for `date`, learned only from the days before it. */
export function learnTuning(
  date: string,
  records: readonly TuningRecord[],
  previous: RecoveryTuningRow | null,
): RecoveryTuningRow {
  const past = records.filter((r) => r.date < date);
  const fit = fitTuning(past);
  const gain = tuningGain(past);
  // Once on, it stays on until it no longer helps, so the score does not flip from day to day.
  const needed = previous?.active ? 0 : CHECK_MIN_GAIN;
  return {
    date,
    offset: Math.round(fit.offset * 10) / 10,
    lossScale: Math.round(fit.lossScale * 100) / 100,
    active:
      past.length >= TUNING_MIN_ANSWERS &&
      gain >= needed &&
      answersFollowScore(past, !previous?.active),
    reset: false,
  };
}

const answersSince = (feelings: Map<string, number>, start: string, date: string) =>
  new Map([...feelings].filter(([d]) => d >= start && d < date));

/** Today's learned row, or null when it is already stored or there are too few answers. */
function planTuning(
  db: PulseDataReader,
  today: string,
  timeZone: string,
  userId = DEFAULT_USER_ID,
): RecoveryTuningRow | null {
  const from = shiftIsoDate(today, -TUNING_LOOKBACK_DAYS);
  const rows = db.getRecoveryTuningByDateRange?.(from, today, userId);
  if (!rows || rows.some((r) => r.date === today)) return null;
  const feelings = answersSince(
    db.getSleepRatingsByDateRange?.(from, today, userId) ?? new Map(),
    tuningStart(rows, today),
    today,
  );
  if (feelings.size < TUNING_MIN_ANSWERS && !tuningFor(rows, today)?.active) return null;
  const { points } = buildTrends(db, TUNING_LOOKBACK_DAYS, today, userId, timeZone);
  return learnTuning(today, tuningRecords(points, feelings), tuningFor(rows, today));
}

/** `planTuning` for the phone's asynchronous database. */
async function planTuningAsync(
  db: AsyncPulseDataReader,
  today: string,
  timeZone: string,
  userId = DEFAULT_USER_ID,
): Promise<RecoveryTuningRow | null> {
  const from = shiftIsoDate(today, -TUNING_LOOKBACK_DAYS);
  const rows = await db.getRecoveryTuningByDateRange?.(from, today, userId);
  if (!rows || rows.some((r) => r.date === today)) return null;
  const feelings = answersSince(
    (await db.getSleepRatingsByDateRange?.(from, today, userId)) ?? new Map(),
    tuningStart(rows, today),
    today,
  );
  if (feelings.size < TUNING_MIN_ANSWERS && !tuningFor(rows, today)?.active) return null;
  const { points } = await buildTrendsAsync(db, TUNING_LOOKBACK_DAYS, today, userId, timeZone);
  return learnTuning(today, tuningRecords(points, feelings), tuningFor(rows, today));
}

/**
 * Works out and stores today's row if it is missing. Call it before building Today or Trends. A
 * day's row is written once, so past scores stay as they were shown.
 */
export function updateRecoveryTuning(
  db: PulseDataReader & { saveRecoveryTuning(row: RecoveryTuningRow, userId?: string): void },
  today: string,
  timeZone: string,
  userId = DEFAULT_USER_ID,
): void {
  const row = planTuning(db, today, timeZone, userId);
  if (row) db.saveRecoveryTuning(row, userId);
}

/** `updateRecoveryTuning` for the phone. Returns whether a row was stored. */
export async function updateRecoveryTuningAsync(
  db: AsyncPulseDataReader & { saveRecoveryTuning(row: RecoveryTuningRow): Promise<void> },
  today: string,
  timeZone: string,
): Promise<boolean> {
  const row = await planTuningAsync(db, today, timeZone);
  if (row) await db.saveRecoveryTuning(row);
  return row != null;
}

/** The row that forgets everything learned so far. */
export function resetTuningRow(today: string): RecoveryTuningRow {
  return { date: today, offset: 0, lossScale: 1, active: false, reset: true };
}
