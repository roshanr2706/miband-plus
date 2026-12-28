import type { HealthMonitorResult } from './healthMonitor.js';
import type { RecoveryResult } from './recovery.js';
import type { SleepAnalysisResult } from './sleep.js';
import type { TargetStrainGuidance } from './trainingLoad.js';

/** SDs from the person's own usual before HRV or resting HR is named as a reason (app's own choice). */
export const SUMMARY_VITALS_MIN_Z = 1.0;
/** Thresholds for the other reasons. */
export const SUMMARY_SLEEP_DEBT_MIN = 60;
export const SUMMARY_GOOD_SLEEP_SCORE = 85;
export const SUMMARY_AWAKE_HOURS = 20;
export const SUMMARY_MAX_REASONS = 2;

export type SummaryCode =
  | 'learning'
  | 'calibrating'
  | 'recovery_green'
  | 'recovery_yellow'
  | 'recovery_red'
  | 'hrv_low'
  | 'hrv_high'
  | 'rhr_high'
  | 'rhr_low'
  | 'sleep_short'
  | 'sleep_good'
  | 'awake_long'
  | 'advice_rest'
  | 'advice_train'
  | 'advice_easy'
  | 'advice_done';

/** One plain-words sentence: a code the app translates, plus the numbers it needs. */
export interface SummaryLine {
  code: SummaryCode;
  values: Record<string, number>;
}

export interface DailySummary {
  headline: SummaryLine | null;
  /** At most two reasons, biggest first. */
  reasons: SummaryLine[];
  advice: SummaryLine | null;
}

/** The parts of the daily overview the rules read. */
export interface SummaryInput {
  recovery: RecoveryResult;
  sleep: SleepAnalysisResult;
  targetStrain: TargetStrainGuidance;
  healthMonitor: HealthMonitorResult;
}

/**
 * Rule-based plain-words summary of the day from values the app already shows: a headline from
 * recovery, up to two reasons (HRV or resting HR off baseline, a long time awake, short or good
 * sleep) and one piece of advice from the health monitor and today's strain target. Deterministic and offline.
 */
export function buildDailySummary(o: SummaryInput): DailySummary {
  const r = o.recovery;
  // Before there is a Recovery score the headline only says so when the usual levels are still being
  // learned; the reasons and advice below don't wait for it.
  let headline: SummaryLine | null = null;
  if (r.score == null && r.zone === 'calibrating') {
    headline = { code: 'learning', values: {} };
  } else if (r.zone === 'pending' || r.score == null) {
    headline = null;
  } else if (r.calibrating || r.zone === 'calibrating') {
    headline = { code: 'calibrating', values: { score: Math.round(r.score) } };
  } else {
    headline = { code: `recovery_${r.zone}` as SummaryCode, values: { score: Math.round(r.score) } };
  }

  // Candidate reasons with a weight so the strongest come first.
  const candidates: Array<SummaryLine & { weight: number }> = [];
  const hrvSds = Math.abs(r.hrvZScore ?? 0);
  if (r.hrvDeltaPct != null && hrvSds >= SUMMARY_VITALS_MIN_Z) {
    const pct = Math.round(Math.abs(r.hrvDeltaPct));
    candidates.push({
      code: r.hrvDeltaPct < 0 ? 'hrv_low' : 'hrv_high',
      values: { pct },
      weight: hrvSds,
    });
  }
  const rhrSds = Math.abs(r.rhrZScore ?? 0);
  if (r.rhrDeltaBpm != null && rhrSds >= SUMMARY_VITALS_MIN_Z) {
    const bpm = Math.round(Math.abs(r.rhrDeltaBpm));
    candidates.push({
      code: r.rhrDeltaBpm > 0 ? 'rhr_high' : 'rhr_low',
      values: { bpm },
      weight: rhrSds,
    });
  }
  if (r.carried && r.carried.awakeHours >= SUMMARY_AWAKE_HOURS) {
    candidates.push({
      code: 'awake_long',
      values: { hours: Math.round(r.carried.awakeHours) },
      weight: r.carried.awakeHours / 8,
    });
  }
  if (o.sleep.hasOvernight) {
    if (o.sleep.debtMin >= SUMMARY_SLEEP_DEBT_MIN) {
      candidates.push({
        code: 'sleep_short',
        values: { debtMin: Math.round(o.sleep.debtMin) },
        weight: o.sleep.debtMin / SUMMARY_SLEEP_DEBT_MIN,
      });
    } else if (o.sleep.score != null && o.sleep.score >= SUMMARY_GOOD_SLEEP_SCORE) {
      candidates.push({ code: 'sleep_good', values: { score: Math.round(o.sleep.score) }, weight: 0.9 });
    }
  }
  const reasons = candidates
        .sort((a, b) => b.weight - a.weight)
        .slice(0, SUMMARY_MAX_REASONS)
        .map(({ code, values }) => ({ code, values }));

  let advice: SummaryLine | null = null;
  const t = o.targetStrain;
  if (o.healthMonitor.recommendRest) {
    advice = { code: 'advice_rest', values: {} };
  } else {
    if (t.progressStatus !== 'below') {
      advice = { code: 'advice_done', values: { strain: Math.round(t.currentPct) } };
    } else if (headline?.code === 'recovery_red') {
      advice = { code: 'advice_easy', values: { max: Math.round(t.maxPct) } };
    } else {
      advice = { code: 'advice_train', values: { min: Math.round(t.minPct), max: Math.round(t.maxPct) } };
    }
  }

  return { headline, reasons, advice };
}
