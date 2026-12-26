import type { ActivityLabel, DetectedActivityKind, HeartRateSample } from '../domain/types.js';
import type { HrZoneMethod } from '../storage/types.js';
import { formatDateInTz } from '../time/index.js';
import { calculateDailyStrain, estimateMaxHr, type HrZonesMinutes } from './strain.js';

/** Minimum length of a detected activity. */
export const ACTIVITY_MIN_DURATION_SEC = 10 * 60;
/** Heart rate must reach this share of heart rate reserve (Karvonen) to count as activity. */
export const ACTIVITY_HRR_FRAC = 0.5;
/** Dips below the threshold (or missing minutes) shorter than this do not end an activity. */
export const ACTIVITY_MAX_DIP_SEC = 3 * 60;
/** Average cadence (steps/min over the whole activity) from which it is labelled running. */
export const ACTIVITY_RUNNING_STEPS_PER_MIN = 135;
/** Average cadence from which it is labelled walking; below this it is cycling or gym cardio. */
export const ACTIVITY_WALKING_STEPS_PER_MIN = 60;
/** Share of an activity's minutes the band must rate as active for `bandConfirmed`. */
export const ACTIVITY_BAND_CONFIRM_FRAC = 0.5;

/** What the steps suggest. `cardio` = few steps, so likely cycling or gym cardio. */
export type DetectedActivityGuess = 'walking' | 'running' | 'cardio';
/** Types a user can pick for a detected activity. */
export const ACTIVITY_KINDS: readonly DetectedActivityKind[] = [
  'walking',
  'running',
  'cycling',
  'cardio',
  'other',
];

export interface DetectedActivity {
  /** Epoch seconds, start of the first minute at or above the threshold. */
  startTime: number;
  /** Epoch seconds, end of the last minute at or above the threshold. */
  endTime: number;
  durationMin: number;
  avgBpm: number | null;
  peakBpm: number | null;
  /** Strain of this stretch alone, same 0–21 scale and model as the daily strain. */
  strainIndex: number;
  rawTrimp: number;
  zones: HrZonesMinutes;
  /** Steps inside the activity (`null` when no step data covers it). */
  steps: number | null;
  stepsPerMin: number | null;
  guess: DetectedActivityGuess;
  /** The user's chosen type, else the guess. */
  kind: DetectedActivityKind;
  /** True once the user confirmed or picked a type. */
  confirmed: boolean;
  /** How hard it felt to the user, 1–10 (absent or `null`: not rated). */
  effort?: number | null;
  /** The user's own note (absent or `null`: none). */
  note?: string | null;
  /** Minutes inside the activity that the band itself rated as active (`null`: no such data that day). */
  bandActiveMinutes: number | null;
  /** True when the band rated at least half of the activity's minutes as active. */
  bandConfirmed: boolean | null;
}

export interface DetectActivitiesInput {
  hrSamples: HeartRateSample[];
  /** Resting HR the threshold is built on (the same baseline the stress model uses). */
  restingHrBpm: number | null;
  /** Resting HR for the per-activity strain (the same one daily strain uses). */
  strainRestingHrBpm?: number | null;
  age: number;
  sex: 'male' | 'female' | 'other';
  customMaxHr?: number | null;
  strainCeiling?: number;
  zoneMethod?: HrZoneMethod;
  /** Sleep and logged workouts: minutes inside these are never part of an activity. */
  sleepIntervals?: Array<{ startTime: number; endTime: number }>;
  workouts?: Array<{ startTime: number; endTime: number }>;
  minuteSteps?: Array<{ ts: number; steps: number }>;
  hourlySteps?: Array<{ ts: number; steps: number }>;
  /** Minute starts the band rated as active (`intensity`); `undefined` when not available. */
  activeMinuteTs?: number[];
}

function insideAny(ts: number, intervals: Array<{ startTime: number; endTime: number }>): boolean {
  for (const iv of intervals) if (ts >= iv.startTime && ts < iv.endTime) return true;
  return false;
}

function stepsInRange(
  input: DetectActivitiesInput,
  start: number,
  end: number,
): number | null {
  if (input.minuteSteps && input.minuteSteps.length > 0) {
    let sum = 0;
    for (const m of input.minuteSteps) if (m.ts >= start && m.ts < end) sum += m.steps;
    return sum;
  }
  if (input.hourlySteps && input.hourlySteps.length > 0) {
    // Hourly totals only: spread each hour's steps evenly (rough).
    let sum = 0;
    let covered = false;
    for (const h of input.hourlySteps) {
      const overlap = Math.min(end, h.ts + 3600) - Math.max(start, h.ts);
      if (overlap > 0) {
        covered = true;
        sum += (h.steps * overlap) / 3600;
      }
    }
    return covered ? Math.round(sum) : null;
  }
  return null;
}

function guessActivityKind(stepsPerMin: number | null): DetectedActivityGuess {
  if (stepsPerMin == null) return 'cardio';
  if (stepsPerMin >= ACTIVITY_RUNNING_STEPS_PER_MIN) return 'running';
  if (stepsPerMin >= ACTIVITY_WALKING_STEPS_PER_MIN) return 'walking';
  return 'cardio';
}

/**
 * Finds exercise the user did not log: stretches of at least 10 minutes with per-minute heart
 * rate at or above 50% of heart rate reserve, where dips (or missing minutes) shorter than
 * 3 minutes do not break a stretch. Minutes during sleep or a logged workout are skipped.
 *
 * Needs heart rate about once a minute; bands that sample every 5–10 minutes never produce a
 * stretch. Strength training often keeps heart rate below the threshold, so it is rarely found.
 */
export function detectActivities(input: DetectActivitiesInput): DetectedActivity[] {
  const rhr = input.restingHrBpm;
  if (rhr == null || !Number.isFinite(rhr) || rhr < 30 || rhr > 120) return [];
  const maxHr = estimateMaxHr(input.age, input.customMaxHr);
  const hrr = maxHr - rhr;
  if (!Number.isFinite(hrr) || hrr < 40) return [];
  const threshold = rhr + ACTIVITY_HRR_FRAC * hrr;

  const excluded = [...(input.sleepIntervals ?? []), ...(input.workouts ?? [])].filter(
    (iv) => Number.isFinite(iv.startTime) && Number.isFinite(iv.endTime) && iv.endTime > iv.startTime,
  );

  // Per-minute mean HR outside sleep and workouts.
  const perMinute = new Map<number, { sum: number; n: number }>();
  for (const s of input.hrSamples) {
    if (!Number.isFinite(s.timestamp) || s.timestamp <= 0) continue;
    if (!Number.isFinite(s.bpm) || s.bpm < 30 || s.bpm > 230) continue;
    const minute = Math.floor(s.timestamp / 60) * 60;
    if (insideAny(minute, excluded)) continue;
    const acc = perMinute.get(minute);
    if (acc) {
      acc.sum += s.bpm;
      acc.n += 1;
    } else perMinute.set(minute, { sum: s.bpm, n: 1 });
  }
  const highMinutes = [...perMinute.entries()]
    .filter(([, a]) => a.sum / a.n >= threshold)
    .map(([m]) => m)
    .sort((a, b) => a - b);

  const spans: Array<{ start: number; end: number }> = [];
  let cur: { start: number; lastHigh: number } | null = null;
  for (const m of highMinutes) {
    // Next high minute within the dip allowance: up to 2 low/missing minutes in between.
    if (cur && m - cur.lastHigh <= ACTIVITY_MAX_DIP_SEC) {
      cur.lastHigh = m;
      continue;
    }
    if (cur) spans.push({ start: cur.start, end: cur.lastHigh + 60 });
    cur = { start: m, lastHigh: m };
  }
  if (cur) spans.push({ start: cur.start, end: cur.lastHigh + 60 });

  const activeSet = input.activeMinuteTs ? new Set(input.activeMinuteTs) : null;
  const result: DetectedActivity[] = [];
  for (const span of spans) {
    if (span.end - span.start < ACTIVITY_MIN_DURATION_SEC) continue;
    const samples = input.hrSamples.filter(
      (s) => s.timestamp >= span.start && s.timestamp < span.end,
    );
    const strain = calculateDailyStrain(samples, {
      age: input.age,
      sex: input.sex,
      customMaxHr: input.customMaxHr,
      restingHr: input.strainRestingHrBpm ?? rhr,
      ceilingTrimp: input.strainCeiling,
      zoneMethod: input.zoneMethod,
    });
    const durationMin = Math.round((span.end - span.start) / 60);
    const steps = stepsInRange(input, span.start, span.end);
    const stepsPerMin = steps != null && durationMin > 0 ? Math.round(steps / durationMin) : null;
    let bandActiveMinutes: number | null = null;
    if (activeSet) {
      bandActiveMinutes = 0;
      for (let m = span.start; m < span.end; m += 60) if (activeSet.has(m)) bandActiveMinutes += 1;
    }
    const guess = guessActivityKind(stepsPerMin);
    result.push({
      startTime: span.start,
      endTime: span.end,
      durationMin,
      avgBpm: strain.avgBpm,
      peakBpm: strain.peakBpm,
      strainIndex: strain.strainIndex,
      rawTrimp: strain.rawTrimp,
      zones: strain.zones,
      steps,
      stepsPerMin,
      guess,
      kind: guess,
      confirmed: false,
      bandActiveMinutes,
      bandConfirmed:
        bandActiveMinutes == null
          ? null
          : bandActiveMinutes >= ACTIVITY_BAND_CONFIRM_FRAC * durationMin,
    });
  }
  return result;
}

/**
 * Applies stored user choices: a label belongs to the detected activity it overlaps by at least
 * half of the shorter of the two (so a span that shifts slightly after a later sync keeps its
 * label). Dismissed activities are removed; confirmed or renamed ones take the chosen type.
 */
export function applyActivityLabels(
  activities: DetectedActivity[],
  labels: ActivityLabel[],
): DetectedActivity[] {
  if (labels.length === 0) return activities;
  const out: DetectedActivity[] = [];
  for (const a of activities) {
    let best: ActivityLabel | null = null;
    let bestOverlap = 0;
    for (const l of labels) {
      const overlap = Math.min(a.endTime, l.endTime) - Math.max(a.startTime, l.startTime);
      const shorter = Math.min(a.endTime - a.startTime, l.endTime - l.startTime);
      if (overlap > 0 && overlap >= shorter / 2 && overlap > bestOverlap) {
        best = l;
        bestOverlap = overlap;
      }
    }
    if (!best) {
      out.push(a);
      continue;
    }
    if (best.dismissed) continue;
    out.push({
      ...a,
      kind: best.kind ?? a.kind,
      confirmed: true,
      effort: best.effort ?? null,
      note: best.note ?? null,
    });
  }
  return out;
}

/**
 * Type guard: true when `value` is one of `ACTIVITY_KINDS` (used to validate labels sent by clients).
 */
export function isActivityKind(value: unknown): value is DetectedActivityKind {
  return typeof value === 'string' && (ACTIVITY_KINDS as readonly string[]).includes(value);
}

/**
 * Validates a `PUT /api/activities/label` body
 * (`{ startTime, endTime, kind?, dismissed?, effort?, note? }`) and
 * dates it by `startTime` in `timeZone`. Returns `null` for anything malformed.
 */
export function parseActivityLabelPayload(
  body: unknown,
  timeZone: string,
): ActivityLabel | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const startTime = b.startTime;
  const endTime = b.endTime;
  if (typeof startTime !== 'number' || typeof endTime !== 'number') return null;
  if (!Number.isInteger(startTime) || !Number.isInteger(endTime)) return null;
  if (startTime <= 946684800 || endTime <= startTime || endTime - startTime > 86400) return null;
  if (b.kind != null && !isActivityKind(b.kind)) return null;
  if (b.dismissed != null && typeof b.dismissed !== 'boolean') return null;
  if (
    b.effort != null &&
    (typeof b.effort !== 'number' || !Number.isInteger(b.effort) || b.effort < 1 || b.effort > 10)
  ) {
    return null;
  }
  if (b.note != null && typeof b.note !== 'string') return null;
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, ACTIVITY_NOTE_MAX) : '';
  return {
    startTime,
    endTime,
    date: formatDateInTz(startTime, timeZone),
    kind: (b.kind as DetectedActivityKind | null | undefined) ?? null,
    dismissed: b.dismissed === true,
    effort: (b.effort as number | null | undefined) ?? null,
    note: note.length > 0 ? note : null,
  };
}

/** Longest note kept for an activity, in characters. */
export const ACTIVITY_NOTE_MAX = 500;
