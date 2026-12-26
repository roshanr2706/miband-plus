import type { HeartRateSample } from '../domain/types.js';
import { shiftIsoDate } from '../time/index.js';
import { median } from './stats.js';

/** Minutes of vigorous effort in ordinary life, such as stairs or running for a bus. */
export interface ShortBursts {
  count: number;
  minutes: number;
}

type MinuteSteps = ReadonlyArray<{ ts: number; steps: number }>;
type Interval = { startTime: number; endTime: number };

/** Vigorous starts at 60 % of heart rate reserve (ACSM). */
const VIGOROUS_HRR = 0.6;
/** Steps per minute that are vigorous whatever the heart rate says (Tudor-Locke 2018). */
const VIGOROUS_CADENCE = 130;
/** Heart rate lags the effort, so steps up to two minutes earlier explain it. */
const HR_LAG_MINUTES = 2;
/** Without about this many steps, a high heart rate may be stress and not movement. */
const MOVING_STEPS = 20;
/** Longer efforts are exercise, which detected activities already show. */
const BURST_MAX_MINUTES = 9;

function bpmPerMinute(samples: HeartRateSample[]): Map<number, number> {
  const acc = new Map<number, { sum: number; n: number }>();
  for (const s of samples) {
    if (!(s.bpm >= 30 && s.bpm <= 230)) continue;
    const m = Math.floor(s.timestamp / 60) * 60;
    const a = acc.get(m) ?? { sum: 0, n: 0 };
    a.sum += s.bpm;
    a.n += 1;
    acc.set(m, a);
  }
  return new Map([...acc].map(([m, a]) => [m, a.sum / a.n]));
}

/**
 * Counts vigorous minutes outside sleep and exercise. Null without per-minute steps, because heart
 * rate alone cannot tell stairs from stress.
 */
export function calculateShortBursts(input: {
  hrSamples: HeartRateSample[];
  minuteSteps: MinuteSteps | undefined;
  maxHr: number;
  restingHr: number | null;
  /** Sleep, workouts and detected activities. */
  exclude: Interval[];
}): ShortBursts | null {
  const { minuteSteps, restingHr, maxHr } = input;
  if (!minuteSteps || minuteSteps.length === 0 || restingHr == null) return null;
  const threshold = restingHr + VIGOROUS_HRR * Math.max(40, maxHr - restingHr);
  const steps = new Map(minuteSteps.map((m) => [m.ts, m.steps]));
  const vigorous = new Set<number>();
  for (const [m, n] of steps) if (n >= VIGOROUS_CADENCE) vigorous.add(m);
  for (const [m, bpm] of bpmPerMinute(input.hrSamples)) {
    if (bpm < threshold) continue;
    let moved = 0;
    for (let i = 0; i <= HR_LAG_MINUTES; i++) moved += steps.get(m - i * 60) ?? 0;
    if (moved >= MOVING_STEPS) vigorous.add(m);
  }
  const minutes = [...vigorous]
    .filter((m) => !input.exclude.some((iv) => m + 60 > iv.startTime && m < iv.endTime))
    .sort((a, b) => a - b);
  const out: ShortBursts = { count: 0, minutes: 0 };
  let length = 0;
  minutes.forEach((m, i) => {
    length = i > 0 && m - minutes[i - 1] === 60 ? length + 1 : 1;
    const ends = minutes[i + 1] !== m + 60;
    if (ends && length <= BURST_MAX_MINUTES) {
      out.count += 1;
      out.minutes += length;
    }
  });
  return out;
}

export interface WalkingHrWeek {
  /** Last date of the 7 days. */
  weekEnd: string;
  bpm: number;
  minutes: number;
}

export interface WalkingHrTrend {
  /** The user's usual walking pace, in steps per minute. */
  cadence: number;
  /** Oldest first; weeks with too little walking are left out. */
  weeks: WalkingHrWeek[];
  /** Latest two weeks against the first two; null with fewer than four weeks. */
  changeBpm: number | null;
}

const WALK_MIN_CADENCE = 80;
/** Only minutes within this many steps of the usual pace are compared. */
const WALK_CADENCE_BAND = 10;
/** Heart rate needs about three minutes to settle, so the first two of a walk are left out. */
const WALK_SETTLE_MINUTES = 2;
/** Fewer minutes than this in a week is too little to compare. */
const WALK_MIN_WEEK_MINUTES = 10;

const isWalking = (steps: number | undefined) =>
  steps != null && steps >= WALK_MIN_CADENCE && steps < VIGOROUS_CADENCE;

/**
 * Heart rate at the user's usual walking pace, week by week. A lower heart rate at the same pace
 * generally means better fitness. Heat, hills, caffeine and illness move it too, so it is a trend
 * to watch and not a score.
 */
export function calculateWalkingHrTrend(
  dates: string[],
  hrByDate: Map<string, HeartRateSample[]>,
  minuteStepsByDate: Map<string, Array<{ ts: number; steps: number }>> | undefined,
): WalkingHrTrend | null {
  if (!minuteStepsByDate || dates.length === 0) return null;
  const minutes: Array<{ date: string; cadence: number; bpm: number }> = [];
  for (const date of dates) {
    const daySteps = minuteStepsByDate.get(date);
    if (!daySteps || daySteps.length === 0) continue;
    const steps = new Map(daySteps.map((m) => [m.ts, m.steps]));
    const bpms = bpmPerMinute(hrByDate.get(date) ?? []);
    for (const [ts, cadence] of steps) {
      const bpm = bpms.get(ts);
      if (bpm == null || !isWalking(cadence)) continue;
      let settled = true;
      for (let i = 1; i <= WALK_SETTLE_MINUTES; i++) settled &&= isWalking(steps.get(ts - i * 60));
      if (settled) minutes.push({ date, cadence, bpm });
    }
  }
  const usual = median(minutes.map((m) => m.cadence));
  if (usual == null) return null;
  const samePace = minutes.filter((m) => Math.abs(m.cadence - usual) <= WALK_CADENCE_BAND);
  const weeks: WalkingHrWeek[] = [];
  const first = dates[0];
  for (let end = dates[dates.length - 1]; shiftIsoDate(end, -6) >= first; end = shiftIsoDate(end, -7)) {
    const start = shiftIsoDate(end, -6);
    const bpms = samePace.filter((m) => m.date >= start && m.date <= end).map((m) => m.bpm);
    if (bpms.length < WALK_MIN_WEEK_MINUTES) continue;
    weeks.unshift({ weekEnd: end, bpm: Math.round(median(bpms) as number), minutes: bpms.length });
  }
  if (weeks.length === 0) return null;
  const avg = (xs: WalkingHrWeek[]) => xs.reduce((s, w) => s + w.bpm, 0) / xs.length;
  return {
    cadence: Math.round(usual),
    weeks,
    changeBpm: weeks.length >= 4 ? Math.round(avg(weeks.slice(-2)) - avg(weeks.slice(0, 2))) : null,
  };
}
