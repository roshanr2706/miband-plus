import type { HeartRateSample } from '../domain/types.js';
import type {
  RecoveryTuningRow,
  StoredSleepRow,
  StoredWorkoutRow,
  UserProfileSettings,
} from '../storage/types.js';
import { buildDateList, formatDateInTz, getLocalHourInTz, getLocalMinutesOfDay, shiftIsoDate } from '../time/index.js';
import {
  collectDailyTzOffsets,
  extractHrvFromPrimaryEpisode,
  extractOvernightBreathRate,
  getEpisodeWindow,
  getOvernightEpisodeAvgHr,
  meanValidRhr,
  medianRecoverySpo2,
  resolveRecoveryHrDipPct,
  resolveRestingHr,
  resolveSleepRegularityForDate,
} from './dashboardHelpers.js';
import { localTimeToEpochSec } from './notifications.js';
import { calculateRecovery, recoveryZoneForScore, type RecoveryResult } from './recovery.js';
import { sleepRatingPoints } from './sleepRating.js';
import {
  calculateRecoverySleepScore,
  calculateSleepAnalysis,
  scoredConsistency,
  type SleepAnalysisResult,
  STAGE_TARGET_SHARE,
} from './sleep.js';
import {
  awakeRecoveryShare,
  excessSleepLoss,
  exerciseCapacityPct,
  restedState,
  sleepLossPoints,
  stepOrdinaryDay,
  stepSleepLoss,
} from './sleepLoss.js';
import { median } from './stats.js';
import {
  calculateDailyStrain,
  type CarryStatus,
  resolveStrainCeiling,
  type RunningStrain,
  strainFromTrimp,
  type StrainResult,
} from './strain.js';
import { calculateTravelStatus } from './travel.js';
import { tuningFor } from './tuningRows.js';

/** Days of history each date's running strain is worked out from, so Today and Trends agree. */
export const CARRY_LOOKBACK_DAYS = 7;
/** The same for sleep loss, which takes about a week to build or clear, so four weeks covers it. */
export const SLEEP_LOSS_LOOKBACK_DAYS = 28;
/** The longest run of dates without sleep a recovery score is carried across. */
export const CARRY_MAX_AWAKE_DATES = 3;
/** Extra days of history to load for the limits above. */
export const CARRY_EXTRA_DAYS = SLEEP_LOSS_LOOKBACK_DAYS + CARRY_MAX_AWAKE_DATES + 2;

/** A break in heart rate this long could hide a sleep, so the night counts as not worn. */
const NOT_WORN_GAP_SEC = 3 * 3600;
/** Heart rate at sleeping level for this long is probably a sleep that has not synced. */
const LOOKS_ASLEEP_SEC = 3 * 3600;
const LOOKS_ASLEEP_MARGIN_BPM = 5;
const BUCKET_SEC = 1800;

/** Sleep covering this share of base need counts as a full night (when it was good sleep). */
const FULL_PAYDOWN_NEED_SHARE = 0.9;

export interface CarryoverData {
  profile: UserProfileSettings;
  timeZone: string;
  todayInTz: string;
  nowHourInTz: number;
  sleepByDate: Map<string, StoredSleepRow[]>;
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>;
  rhrMap: Map<string, number>;
  hrByDate: Map<string, HeartRateSample[]>;
  workouts: StoredWorkoutRow[];
  overnightSpo2For: (date: string) => number[];
  maxHrFor: (date: string) => number;
  /** How the user said they felt each day (1–5). */
  sleepRatings?: Map<string, number>;
  /** What was learned from those answers, by the day it was worked out. */
  tunings?: RecoveryTuningRow[];
}

export interface Carryover {
  /** TRIMP that counts as 100 % strain on `date` for this person. */
  strainCeiling(date: string): number;
  /** What has been learned and is in use on `date`; null when nothing is. */
  tuning(date: string): { offset: number; lossScale: number } | null;
  runningStrain(date: string): RunningStrain;
  /** Yesterday's sleep debt for tonight's sleep need; a night spent awake counts in full. */
  priorSleepDebtMin(date: string): number;
  /** Points taken off `date`'s recovery for sleep lost over the past weeks. */
  sleepLossPenalty(date: string): number;
  /** Estimated exercise performance on `date` as a percent of rested (see `exerciseCapacityPct`). */
  capacityPct(date: string): number;
  /** `result` unchanged, or the last scored recovery run down by the hours awake. */
  applyToRecovery(date: string, result: RecoveryResult): RecoveryResult;
}

/**
 * Share (0–1) of what one night can clear that a sleep did clear: how long it was against 90 % of
 * base need, lowered by up to half when it held very little deep and REM sleep or was badly broken.
 * Base need is used, not the raised need, so a full night always has a share of 1.
 */
export function sleepPaydown(sleep: SleepAnalysisResult): { share: number; duration: number } {
  const duration = Math.min(
    1,
    sleep.durationMin / Math.max(180, sleep.baseSleepNeedMin * FULL_PAYDOWN_NEED_SHARE),
  );
  const staged = sleep.deepMin + sleep.lightMin + sleep.remMin;
  const stages =
    staged > 0
      ? 0.5 * Math.min(1, sleep.deepMin / (staged * STAGE_TARGET_SHARE.deep)) +
        0.5 * Math.min(1, sleep.remMin / (staged * STAGE_TARGET_SHARE.rem))
      : 1;
  const continuity =
    sleep.efficiency > 0 ? Math.max(0, Math.min(1, (sleep.efficiency - 75) / 20)) : 1;
  const quality =
    1 - 0.3 * (1 - Math.min(1, stages / 0.5)) - 0.2 * (1 - Math.min(1, continuity / 0.5));
  return { share: duration * quality, duration };
}

interface CarryState {
  running: RunningStrain;
  /** The date whose sleep ended the last known night. */
  lastSleepDate: string | null;
  /** Sleep loss at the last waking (see `excessSleepLoss`). */
  excess: number;
  /** The date before `lastSleepDate` with a known sleep, and the hours awake between the two. */
  before: { sleepDate: string; awakeHours: number } | null;
}

/**
 * Running strain and recovery across nights that were short, broken or skipped. Every date is
 * worked out from the days before it, one day at a time, so a date gives the same
 * values on Today and in Trends.
 */
export function createCarryover(data: CarryoverData): Carryover {
  const { profile, timeZone, sleepByDate, primaryEpisodeByDate, hrByDate } = data;
  const baseNeed = profile.baseSleepNeedMin;
  const rested = restedState(baseNeed);
  const memo = <T>(fn: (key: string) => T) => {
    const cache = new Map<string, T>();
    return (key: string): T => {
      if (!cache.has(key)) cache.set(key, fn(key));
      return cache.get(key) as T;
    };
  };

  const hrOf = (date: string) => hrByDate.get(date) ?? [];
  const sleepOf = memo((date) => calculateSleepAnalysis(sleepByDate.get(date) ?? [], baseNeed));
  const windowOf = memo((date) => {
    const ep = primaryEpisodeByDate.get(date);
    return ep ? getEpisodeWindow(ep) : null;
  });
  const lastWakeOf = memo((date) => Math.max(...(sleepByDate.get(date) ?? []).map((s) => s.endTime)));
  const midnightOf = memo((date) => localTimeToEpochSec(date, 0, timeZone));
  const lastHrOf = memo((date) => hrOf(date).reduce((t, s) => Math.max(t, s.timestamp), 0));
  const dailyRhr = memo((date) =>
    resolveRestingHr(date, data.rhrMap, sleepByDate.get(date) ?? []),
  );
  const rhrBaselineValues = (date: string) =>
    buildDateList(shiftIsoDate(date, -1), 60)
      .map(dailyRhr)
      .filter((v): v is number => v != null);
  const strainRhr = memo((date) => dailyRhr(date) ?? meanValidRhr(rhrBaselineValues(date)));

  const strainCeiling = memo((date) =>
    resolveStrainCeiling(data.workouts, date, {
      sex: profile.sex,
      maxHr: data.maxHrFor(date),
      restingHr: meanValidRhr(rhrBaselineValues(date)),
    }),
  );
  const tuning = memo((date) => {
    const row = tuningFor(data.tunings, date);
    return row?.active ? { offset: row.offset, lossScale: row.lossScale } : null;
  });

  const strainCache = new Map<string, StrainResult>();
  const strainOf = (date: string, maxHr: number, ceiling?: number): StrainResult => {
    const key = `${date}|${maxHr}|${ceiling ?? ''}`;
    let v = strainCache.get(key);
    if (!v) {
      v = scoreHr(hrOf(date), maxHr, date, ceiling);
      strainCache.set(key, v);
    }
    return v;
  };
  const scoreHr = (
    samples: HeartRateSample[],
    maxHr: number,
    rhrDate: string,
    ceilingTrimp?: number,
  ) =>
    calculateDailyStrain(samples, {
      age: profile.age,
      sex: profile.sex,
      customMaxHr: maxHr,
      restingHr: strainRhr(rhrDate),
      ceilingTrimp,
    });
  /** Load from `date`'s readings before its main sleep started (a late night). */
  const trimpBeforeSleep = (date: string, maxHr: number): number => {
    const win = windowOf(date);
    if (!win || win.startTime <= midnightOf(date)) return 0;
    return scoreHr(hrOf(date).filter((s) => s.timestamp < win.startTime), maxHr, date).rawTrimp;
  };

  /** What this person's heart rate averages asleep, from up to 7 recent nights. */
  const sleepingHrBefore = memo((date) => {
    const nights: number[] = [];
    for (let i = 1; i <= 14 && nights.length < 7; i++) {
      const v = getOvernightEpisodeAvgHr(sleepByDate.get(shiftIsoDate(date, -i)) ?? []);
      if (v != null) nights.push(v);
    }
    return nights.length > 0 ? median(nights) : null;
  });

  /** Why `date` has no sleep. Only `awake` carries anything. */
  const statusWithoutSleep = (date: string, lastWakeTs: number | null): CarryStatus => {
    const isToday = date === data.todayInTz;
    const lastHr = lastHrOf(date);
    if (lastHr === 0) return isToday ? 'unknown' : 'not_worn';
    if (isToday && data.nowHourInTz - getLocalHourInTz(lastHr, timeZone) >= 3) {
      // Hours without new data: they may have gone to bed since, unless a full day had passed.
      if (lastWakeTs == null || lastHr - lastWakeTs < 86400) return 'unknown';
    }
    const midnight = midnightOf(date);
    const from = Math.max(midnight - 6 * 3600, lastWakeTs ?? 0);
    const to = isToday ? Math.min(lastHr, midnight + 12 * 3600) : midnight + 12 * 3600;
    const samples = [...hrOf(shiftIsoDate(date, -1)), ...hrOf(date)]
      .filter((s) => s.timestamp >= from && s.timestamp <= to)
      .sort((a, b) => a.timestamp - b.timestamp);
    let prev = from;
    for (const t of [...samples.map((s) => s.timestamp), to]) {
      if (t - prev >= NOT_WORN_GAP_SEC) return 'not_worn';
      prev = t;
    }

    const sleepingHr = sleepingHrBefore(date);
    if (sleepingHr == null) return 'unknown';
    const buckets = new Map<number, number[]>();
    for (const s of samples) {
      const b = Math.floor((s.timestamp - from) / BUCKET_SEC);
      const list = buckets.get(b);
      if (list) list.push(s.bpm);
      else buckets.set(b, [s.bpm]);
    }
    let runStart: number | null = null;
    for (const [b, bpms] of buckets) {
      if ((median(bpms) as number) > sleepingHr + LOOKS_ASLEEP_MARGIN_BPM) {
        runStart = null;
        continue;
      }
      runStart ??= b;
      if ((b - runStart + 1) * BUCKET_SEC >= LOOKS_ASLEEP_SEC) return 'unknown';
    }
    return 'awake';
  };

  const stateOf = memo((target): CarryState => {
    const maxHr = data.maxHrFor(target);
    // One full night clears at most a load that scores 100 %. More takes longer, as after a
    // marathon (direction from Hynynen 2010 and Stanley 2013; the size is the app's own choice).
    const nightlyClearance = strainCeiling(target);
    let load = 0;
    let loss = rested;
    let missedDates = 0;
    let napHours = 0;
    let lastWakeTs: number | null = null;
    // Hours awake count from the main sleep less any later naps, so a short nap does not restart them.
    let awakeSinceTs: number | null = null;
    let lastSleepDate: string | null = null;
    let before: CarryState['before'] = null;
    let running!: RunningStrain;

    const loadFrom = shiftIsoDate(target, -CARRY_LOOKBACK_DAYS);
    for (const date of buildDateList(target, SLEEP_LOSS_LOOKBACK_DAYS + 1)) {
      const sleep = sleepOf(date);
      const countsLoad = date >= loadFrom;
      const dayTrimp = countsLoad ? strainOf(date, maxHr).rawTrimp : 0;
      let status: CarryStatus;
      let carried: number;
      let sinceWaking: number;
      if (sleep.hasOvernight) {
        const late = countsLoad ? Math.min(dayTrimp, trimpBeforeSleep(date, maxHr)) : 0;
        const paid = sleepPaydown(sleep);
        const beforeSleep = load + late;
        carried = beforeSleep - paid.share * Math.min(beforeSleep, nightlyClearance);
        sinceWaking = dayTrimp - late;
        status =
          paid.share < 0.995
            ? paid.duration < 1
              ? 'short_sleep'
              : 'poor_sleep'
            : beforeSleep > nightlyClearance
              ? 'heavy_load'
              : 'rested';

        const wakeTs = lastWakeOf(date);
        const win = windowOf(date);
        before =
          awakeSinceTs != null && lastSleepDate != null && win != null
            ? { sleepDate: lastSleepDate, awakeHours: (win.startTime - awakeSinceTs) / 3600 }
            : null;
        const mainMin = sleep.primaryDurationMin ?? sleep.durationMin;
        const laterNapSec =
          win != null && wakeTs > win.endTime ? Math.max(0, sleep.durationMin - mainMin) * 60 : 0;
        awakeSinceTs = Math.min(wakeTs, (win?.endTime ?? wakeTs) + laterNapSec);
        const cycleHours: number = lastWakeTs == null ? 24 : (wakeTs - lastWakeTs) / 3600;
        const asleepHours = napHours + sleep.durationMin / 60;
        loss = stepSleepLoss(loss, Math.max(0, cycleHours - asleepHours), asleepHours, baseNeed);
        napHours = 0;
        missedDates = 0;
        lastWakeTs = wakeTs;
        lastSleepDate = date;
      } else {
        status = statusWithoutSleep(date, lastWakeTs);
        if (status === 'awake') {
          carried = load;
          missedDates += 1;
          napHours += sleep.durationMin / 60;
        } else {
          carried = 0;
          // Nights known to be missed still count; the unknown one is taken as ordinary.
          const missedHours = missedDates * 24;
          loss = stepSleepLoss(loss, Math.max(0, missedHours - napHours), napHours, baseNeed);
          loss = stepOrdinaryDay(loss, baseNeed);
          napHours = 0;
          missedDates = 0;
          lastWakeTs = null;
          awakeSinceTs = null;
          lastSleepDate = null;
          before = null;
        }
        sinceWaking = dayTrimp;
      }
      load = carried + sinceWaking;

      if (date === target) {
        // The day lasts until bed, so effort after midnight stays with the day it belongs to.
        const next = shiftIsoDate(date, 1);
        const bed = windowOf(next)?.startTime;
        const tail =
          bed != null &&
          formatDateInTz(bed, timeZone) === next &&
          getLocalMinutesOfDay(bed, timeZone) < 720
            ? trimpBeforeSleep(next, maxHr)
            : 0;
        const { strainPct, strainIndex } =
          carried === 0 && tail === 0 && sinceWaking === dayTrimp
            ? strainOf(date, maxHr, strainCeiling(date))
            : strainFromTrimp(load + tail, strainCeiling(date));
        const lastHr = lastHrOf(date);
        running = {
          strainPct,
          strainIndex,
          carriedIndex: strainFromTrimp(carried, strainCeiling(date)).strainIndex,
          status,
          awakeHours:
            lastWakeTs != null && awakeSinceTs != null && lastHr > lastWakeTs
              ? Math.round(((lastHr - awakeSinceTs) / 3600) * 10) / 10
              : null,
          sleptMin: sleep.durationMin,
        };
      }
    }
    return { running, lastSleepDate, excess: excessSleepLoss(loss, rested), before };
  });

  const priorSleepDebtMin = (date: string): number => {
    const y = shiftIsoDate(date, -1);
    const sleep = sleepOf(y);
    if (sleep.hasOvernight) return sleep.debtMin;
    // Before 24 hours awake the night is not over yet, so it is not lost.
    const { status, awakeHours } = stateOf(y).running;
    return status === 'awake' && (awakeHours == null || awakeHours >= 24) ? baseNeed : 0;
  };

  const fullSleepLossPoints = (date: string): number =>
    sleepOf(date).hasOvernight ? sleepLossPoints(stateOf(date).excess) : 0;

  /**
   * A very short sleep already scores close to nothing, so the points for lost sleep stop where the
   * score would have been without it: a nap must not cost more than staying awake.
   */
  const sleepLossPenalty = memo((date): number => {
    const points = fullSleepLossPoints(date);
    const { before } = stateOf(date);
    if (points === 0 || before == null) return points;
    if (before.sleepDate < shiftIsoDate(date, -CARRY_MAX_AWAKE_DATES)) return points;
    const last = scoreMorning(before.sleepDate, fullSleepLossPoints(before.sleepDate)).baseScore;
    const unpenalised = scoreMorning(date, 0).baseScore;
    if (last == null || unpenalised == null) return points;
    const stayedAwake = Math.round(last * awakeRecoveryShare(before.awakeHours));
    return Math.min(points, Math.max(0, unpenalised - stayedAwake));
  });

  /** The morning score for a date with sleep, built from the same inputs as Today and Trends. */
  const scoreMorning = (date: string, lossPoints: number): RecoveryResult => {
    const sessions = sleepByDate.get(date) ?? [];
    const baselineDates = buildDateList(shiftIsoDate(date, -1), 60);
    const nights = baselineDates.map((d) => primaryEpisodeByDate.get(d));
    const present = (v: number | null | undefined): v is number => v != null;
    const debt = priorSleepDebtMin(date);
    const consistency = scoredConsistency(
      resolveSleepRegularityForDate(date, primaryEpisodeByDate, timeZone),
    );
    const episode = primaryEpisodeByDate.get(date);
    const travel = calculateTravelStatus(
      collectDailyTzOffsets([...baselineDates, date], sleepByDate, primaryEpisodeByDate, data.workouts),
      date,
    );
    return calculateRecovery({
      hrvMs: extractHrvFromPrimaryEpisode(episode).avg,
      restingHrBpm: dailyRhr(date),
      sleepScore: calculateRecoverySleepScore(
        sessions,
        baseNeed,
        debt,
        calculateSleepAnalysis(sessions, baseNeed, debt, 0, consistency, profile.age),
      ),
      spo2Avg: medianRecoverySpo2(data.overnightSpo2For(date)),
      baselineHrvValues: nights.map((ep) => extractHrvFromPrimaryEpisode(ep).avg).filter(present),
      baselineRhrValues: rhrBaselineValues(date),
      jetLagProtection: travel.active,
      breathRate: extractOvernightBreathRate(episode),
      baselineBreathRates: nights.map((ep) => extractOvernightBreathRate(ep)).filter(present),
      hrDipPct: resolveRecoveryHrDipPct(episode, hrOf(shiftIsoDate(date, -1)), hrOf(date)),
      sleepLossPenalty: lossPoints,
      sleepRating: data.sleepRatings?.get(date),
      tuning: tuning(date),
    });
  };
  const morningRecovery = memo((date) => scoreMorning(date, sleepLossPenalty(date)));

  return {
    strainCeiling,
    tuning,
    runningStrain: (date) => stateOf(date).running,
    priorSleepDebtMin,
    sleepLossPenalty,
    capacityPct: (date) => {
      const { running, excess } = stateOf(date);
      return exerciseCapacityPct(excess, running.awakeHours);
    },
    applyToRecovery(date, result) {
      const { running, lastSleepDate } = stateOf(date);
      if (running.status !== 'awake' || running.awakeHours == null || lastSleepDate == null) {
        return result;
      }
      if (lastSleepDate < shiftIsoDate(date, -CARRY_MAX_AWAKE_DATES)) return result;
      const base = morningRecovery(lastSleepDate);
      if (base.score == null) return result;
      const share = awakeRecoveryShare(running.awakeHours);
      const baseScore = Math.max(1, Math.round((base.baseScore ?? base.score) * share));
      const plain = Math.max(1, Math.round(base.score * share));
      const lossScale = tuning(date)?.lossScale ?? 1;
      const tuningAdjustment = -Math.round((lossScale - 1) * (base.score - plain));
      // Today's answer can lower a carried score; feeling fine cannot raise it (see sleepRatingPoints).
      const sleepRatingAdjustment = Math.min(0, sleepRatingPoints(data.sleepRatings?.get(date), 1));
      const score = Math.max(1, Math.min(100, plain + tuningAdjustment + sleepRatingAdjustment));
      return {
        ...result,
        score,
        zone: base.zone === 'calibrating' ? base.zone : recoveryZoneForScore(score),
        calibrating: base.calibrating,
        // There was no night to compare with the baselines.
        hrvComponent: null,
        rhrComponent: null,
        sleepComponent: null,
        breathComponent: null,
        hrDipComponent: null,
        hrvDeltaPct: null,
        rhrDeltaBpm: null,
        spo2Penalty: 0,
        sleepLossPenalty: 0,
        sleepRatingAdjustment,
        tuningAdjustment,
        baseScore,
        lossPoints: (base.lossPoints ?? 0) + (base.baseScore ?? base.score) - baseScore,
        notes: ['no_sleep'],
        carried: { fromDate: lastSleepDate, awakeHours: running.awakeHours },
      };
    },
  };
}
