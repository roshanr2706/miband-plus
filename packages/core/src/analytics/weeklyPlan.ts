import type { AsyncPulseDataReader, PulseDataReader, StoredSleepRow, WeeklyTargets } from '../storage/types.js';
import { DEFAULT_USER_ID, DEFAULT_WEEKLY_TARGETS } from '../storage/types.js';
import { getLocalMinutesWithOffset, shiftIsoDate } from '../time/index.js';
import type { TrendPoint } from './dashboardHelpers.js';
import {
  extractEpisodeTzOffsetMin,
  getEpisodeWindow,
  getPrimaryOvernightEpisode,
} from './dashboardHelpers.js';
import { circularStdMin, dedupeStoredSleepRows } from './sleep.js';
import { buildTrends, buildTrendsAsync } from './trends.js';

/** Nights needed before bedtime consistency is judged. */
export const WEEKLY_MIN_BEDTIME_NIGHTS = 3;
/** Bedtime consistency is judged on this many of the latest nights with sleep. */
export const WEEKLY_BEDTIME_NIGHTS = 7;
/** How many days back those nights may lie, so skipped nights don't shrink the count. */
export const WEEKLY_BEDTIME_LOOKBACK_DAYS = 14;

export interface WeekSummary {
  /** Monday and Sunday of the week (local dates). */
  weekStart: string;
  weekEnd: string;
  /** Days of the week up to and including today (7 for a finished week). */
  daysElapsed: number;
  /** Cardio minutes on the WHO scale (vigorous minutes count twice), summed. */
  cardioMin: number;
  /**
   * Mean daily strain (%) over the week's finished days; today counts only if it is the only day.
   * Days the band was off or on too briefly are left out; `null` when that leaves none.
   */
  avgStrainPct: number | null;
  /** Circular standard deviation of bedtimes (minutes); `null` below 3 nights. */
  bedtimeSpreadMin: number | null;
  /** Nights with sleep in this week. */
  nights: number;
  /** Nights the bedtime spread is judged on: the latest ones up to 7, whichever week they are in. */
  bedtimeNights: number;
  avgSleepScore: number | null;
  avgRecovery: number | null;
  met: { cardio: boolean; strain: boolean | null; bedtime: boolean | null };
}

export interface WeeklyPlanResponse {
  targets: WeeklyTargets;
  thisWeek: WeekSummary;
  lastWeek: WeekSummary;
  /** True on Sunday: the app shows the week as a recap. */
  isRecapDay: boolean;
}

/** Monday of the ISO week containing `date`. */
export function weekStartOf(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return shiftIsoDate(date, -((dow + 6) % 7));
}

function avg(xs: number[]): number | null {
  return xs.length > 0 ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;
}

/** Local bedtime (minutes after midnight) of the main overnight sleep ending on each date. */
export function bedtimesByDate(sleepRows: StoredSleepRow[], timeZone: string): Map<string, number> {
  const byDate = new Map<string, StoredSleepRow[]>();
  for (const r of dedupeStoredSleepRows(sleepRows)) {
    const list = byDate.get(r.date) ?? [];
    list.push(r);
    byDate.set(r.date, list);
  }
  const out = new Map<string, number>();
  for (const [date, rows] of byDate) {
    const ep = getPrimaryOvernightEpisode(rows);
    if (!ep) continue;
    const { startTime } = getEpisodeWindow(ep);
    out.set(date, getLocalMinutesWithOffset(startTime, extractEpisodeTzOffsetMin(ep), timeZone));
  }
  return out;
}

/**
 * Summarises one Monday–Sunday week against the targets. `today` caps the week: days after it
 * are not counted. Pure, so Today/Trends values are reused rather than recomputed.
 */
export function summarizeWeek(
  weekStart: string,
  today: string,
  points: Map<string, TrendPoint>,
  bedtimes: Map<string, number>,
  targets: WeeklyTargets,
): WeekSummary {
  const weekEnd = shiftIsoDate(weekStart, 6);
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = shiftIsoDate(weekStart, i);
    if (d > today) break;
    dates.push(d);
  }
  const pts = dates.map((d) => points.get(d)).filter((p): p is TrendPoint => p != null);
  const cardioMin = Math.round(pts.reduce((s, p) => s + p.cardioMin, 0));
  const finished = pts.filter((p) => p.date < today);
  const strainPts = (finished.length > 0 ? finished : pts).filter(
    (p) => p.hasHrData !== false && (p.worn !== false || p.date === today),
  );
  const avgStrainPct = avg(strainPts.map((p) => p.strainPct));
  const nights = dates.filter((d) => bedtimes.has(d)).length;
  // Always the latest 7 nights up to today (or the end of a finished week). Counting only the
  // week's own nights would restart every Monday, and a skipped night would set it back further.
  const beds: number[] = [];
  const lastDate = weekEnd < today ? weekEnd : today;
  for (let i = 0; i < WEEKLY_BEDTIME_LOOKBACK_DAYS && beds.length < WEEKLY_BEDTIME_NIGHTS; i++) {
    const bed = bedtimes.get(shiftIsoDate(lastDate, -i));
    if (bed != null) beds.push(bed);
  }
  const bedtimeSpreadMin =
    beds.length >= WEEKLY_MIN_BEDTIME_NIGHTS ? Math.round(circularStdMin(beds).stdMin) : null;
  return {
    weekStart,
    weekEnd,
    daysElapsed: dates.length,
    cardioMin,
    avgStrainPct,
    bedtimeSpreadMin,
    nights,
    bedtimeNights: beds.length,
    avgSleepScore: avg(pts.map((p) => p.sleepScore).filter((v): v is number => v != null)),
    avgRecovery: avg(pts.map((p) => p.recoveryScore).filter((v): v is number => v != null)),
    met: {
      cardio: cardioMin >= targets.cardioMin,
      strain: avgStrainPct == null ? null : avgStrainPct >= targets.avgStrainPct,
      bedtime: bedtimeSpreadMin == null ? null : bedtimeSpreadMin <= targets.bedtimeSpreadMin,
    },
  };
}

function assemble(
  today: string,
  targets: WeeklyTargets,
  points: TrendPoint[],
  sleepRows: StoredSleepRow[],
  timeZone: string,
): WeeklyPlanResponse {
  const byDate = new Map(points.map((p) => [p.date, p]));
  const beds = bedtimesByDate(sleepRows, timeZone);
  const thisStart = weekStartOf(today);
  const lastStart = shiftIsoDate(thisStart, -7);
  return {
    targets,
    thisWeek: summarizeWeek(thisStart, today, byDate, beds, targets),
    lastWeek: summarizeWeek(lastStart, today, byDate, beds, targets),
    isRecapDay: shiftIsoDate(thisStart, 6) === today,
  };
}

/** First sleep date to load: the bedtime look-back before the end of last week, and one day spare. */
function bedtimeFetchStart(today: string): string {
  const lastWeekEnd = shiftIsoDate(weekStartOf(today), -1);
  return shiftIsoDate(lastWeekEnd, -WEEKLY_BEDTIME_LOOKBACK_DAYS);
}

/** This week's progress and last week's result against the user's weekly targets. */
export function buildWeeklyPlan(
  db: PulseDataReader,
  today: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): WeeklyPlanResponse {
  const targets = db.getUserProfile(userId).weeklyTargets ?? DEFAULT_WEEKLY_TARGETS;
  const sleepStart = bedtimeFetchStart(today);
  const points = buildTrends(db, 14, today, userId, timeZone).points;
  const sleepRows = db.getSleepSessionsByDateRange(sleepStart, today, userId);
  return assemble(today, targets, points, sleepRows, timeZone);
}

/**
 * Async variant of `buildWeeklyPlan` for readers whose queries return promises (the mobile SQLite store).
 */
export async function buildWeeklyPlanAsync(
  db: AsyncPulseDataReader,
  today: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): Promise<WeeklyPlanResponse> {
  const targets = (await db.getUserProfile(userId)).weeklyTargets ?? DEFAULT_WEEKLY_TARGETS;
  const sleepStart = bedtimeFetchStart(today);
  const points = (await buildTrendsAsync(db, 14, today, userId, timeZone)).points;
  const sleepRows = await db.getSleepSessionsByDateRange(sleepStart, today, userId);
  return assemble(today, targets, points, sleepRows, timeZone);
}
