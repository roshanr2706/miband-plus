import type { StoredSleepRow, StoredWorkoutRow } from '../storage/types.js';
import { buildDateList, shiftIsoDate } from '../time/index.js';
import {
  collectDailyTzOffsets,
  extractHrvFromPrimaryEpisode,
  extractOvernightBreathRate,
  getOvernightEpisodeAvgHr,
  medianRecoverySpo2,
  resolveRestingHrReading,
} from './dashboardHelpers.js';
import { calculateHealthMonitor, type HealthMonitorResult } from './healthMonitor.js';
import { MIN_BASELINE_NIGHTS, type RecoveryInput } from './recovery.js';
import { calculateTravelStatus, type TravelStatusResult } from './travel.js';

/** Days before a night that its personal baselines are built from (Quer et al. 2021 used up to 60). */
export const VITALS_BASELINE_DAYS = 60;

/** How far back the health monitor looks for the night before (app's own choice). */
const PREVIOUS_NIGHT_MAX_DAYS = 3;

export interface NightlyVitalsData {
  sleepByDate: Map<string, StoredSleepRow[]>;
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>;
  rhrMap: Map<string, number>;
  workouts: StoredWorkoutRow[];
  /** SpO2 readings (%) during the date's main sleep. */
  overnightSpo2For: (date: string) => number[];
}

/** The body measurements of one night and their baselines, named as `calculateRecovery` takes them. */
export type RecoveryVitals = Pick<
  RecoveryInput,
  | 'hrvMs'
  | 'restingHrBpm'
  | 'breathRate'
  | 'sleepHrBpm'
  | 'spo2Avg'
  | 'baselineHrvValues'
  | 'baselineRhrValues'
  | 'baselineBreathRates'
  | 'baselineSleepHrValues'
  | 'baselineSpo2Values'
  | 'jetLagProtection'
> & { baselineBreathRates: number[]; baselineSpo2Values: number[] };

export interface NightlyVitals {
  travelFor(date: string): TravelStatusResult;
  recoveryVitalsFor(date: string): RecoveryVitals;
  /** Resting HR of the 60 days before `date`, from the source of the latest one. */
  restingHrBaselineFor(date: string): number[];
  /** Health monitor of the last recorded night before `date`, judged on its own baselines. */
  previousNightHealthFor(date: string): HealthMonitorResult | null;
}

const present = <T>(v: T | null): v is T => v != null;

/**
 * Overnight measurements for any date with the baselines of the 60 days before it (never the date
 * itself). Today, Trends and the carried recovery all read them here, so a date gets the same
 * values everywhere.
 */
export function createNightlyVitals(data: NightlyVitalsData): NightlyVitals {
  const { sleepByDate, primaryEpisodeByDate } = data;
  const memo = <T>(fn: (date: string) => T) => {
    const cache = new Map<string, T>();
    return (date: string): T => {
      if (!cache.has(date)) cache.set(date, fn(date));
      return cache.get(date) as T;
    };
  };

  const nightOf = memo((date) => {
    const episode = primaryEpisodeByDate.get(date);
    const sessions = sleepByDate.get(date) ?? [];
    return {
      hrvMs: extractHrvFromPrimaryEpisode(episode).avg,
      breathRate: extractOvernightBreathRate(episode),
      restingHr: resolveRestingHrReading(date, data.rhrMap, sessions),
      sleepHrBpm: getOvernightEpisodeAvgHr(sessions),
      spo2: medianRecoverySpo2(data.overnightSpo2For(date)),
    };
  });
  const baselineDatesFor = (date: string) =>
    buildDateList(shiftIsoDate(date, -1), VITALS_BASELINE_DAYS);

  const travelFor = memo((date) =>
    calculateTravelStatus(
      collectDailyTzOffsets(
        [...baselineDatesFor(date), date],
        sleepByDate,
        primaryEpisodeByDate,
        data.workouts,
      ),
      date,
    ),
  );

  // One person's resting HR differs by several bpm between sources, so a night is only ever
  // compared with nights from its own source. Without one tonight, the latest night's is shown.
  const restingHrBaselineFor = (date: string): number[] => {
    const prior = baselineDatesFor(date).map((d) => nightOf(d).restingHr).filter(present);
    const source = (nightOf(date).restingHr ?? prior[prior.length - 1])?.source;
    return prior.filter((r) => r.source === source).map((r) => r.bpm);
  };

  const recoveryVitalsFor = memo((date): RecoveryVitals => {
    const night = nightOf(date);
    const prior = baselineDatesFor(date).map(nightOf);
    const sameSource = restingHrBaselineFor(date);
    const priorSleepHr = prior.map((n) => n.sleepHrBpm).filter(present);
    // Too few nights from tonight's source: compare the average sleeping HR with its own nights,
    // which is still one source against itself, so a sick night is seen after a band change too.
    const useSleepHr =
      night.sleepHrBpm != null &&
      sameSource.length < MIN_BASELINE_NIGHTS &&
      priorSleepHr.length >= MIN_BASELINE_NIGHTS;
    return {
      hrvMs: night.hrvMs,
      restingHrBpm: useSleepHr ? night.sleepHrBpm : (night.restingHr?.bpm ?? null),
      sleepHrBpm: night.sleepHrBpm,
      breathRate: night.breathRate,
      spo2Avg: night.spo2,
      baselineHrvValues: prior.map((n) => n.hrvMs).filter(present),
      baselineRhrValues: useSleepHr ? priorSleepHr : sameSource,
      baselineBreathRates: prior.map((n) => n.breathRate).filter(present),
      baselineSleepHrValues: priorSleepHr,
      baselineSpo2Values: prior.map((n) => n.spo2).filter(present),
      jetLagProtection: travelFor(date).active,
    };
  });

  const previousNightHealthFor = (date: string): HealthMonitorResult | null => {
    for (let i = 1; i <= PREVIOUS_NIGHT_MAX_DAYS; i++) {
      const prior = shiftIsoDate(date, -i);
      const night = nightOf(prior);
      const hasReading =
        night.hrvMs != null ||
        night.restingHr != null ||
        night.breathRate != null ||
        night.spo2 != null;
      if (!hasReading) continue;
      const v = recoveryVitalsFor(prior);
      return calculateHealthMonitor({
        hrvMs: v.hrvMs,
        restingHrBpm: v.restingHrBpm,
        overnightSpo2Median: v.spo2Avg,
        breathRate: v.breathRate,
        baselineHrvValues: v.baselineHrvValues,
        baselineRhrValues: v.baselineRhrValues,
        baselineSpo2Values: v.baselineSpo2Values,
        baselineBreathRateValues: v.baselineBreathRates,
        jetLagProtection: v.jetLagProtection,
      });
    }
    return null;
  };

  return { travelFor, recoveryVitalsFor, restingHrBaselineFor, previousNightHealthFor };
}
