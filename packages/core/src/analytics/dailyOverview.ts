import type { StressSample } from '../domain/types.js';
import {
  type AsyncPulseDataReader,
  DEFAULT_USER_ID,
  type PulseDataReader,
  type StoredSleepRow,
} from '../storage/types.js';
import { buildDateList, shiftIsoDate } from '../time/index.js';
import {
  attachWorkoutVo2Estimates,
  attachWorkoutZones,
  averageSpo2,
  buildPrimaryOvernightMap,
  type DailyOverview,
  type DailySnapshot,
  dedupeWorkoutRows,
  downsampleHr,
  extractHrvFromPrimaryEpisode,
  extractSleepEnvelopeIntervalsForDate,
  extractSleepIntervalsForDate,
  getEpisodeWindow,
  groupSleepRowsByDate,
  isPartialDayForHr,
  latestBandDataAt,
  latestRestingHr,
  meanValidRhr,
  mergeEpisodeStages,
  resolveActiveCalories,
  resolveDetectedActivitiesForDate,
  resolveRestingHr,
  summarizeXiaomiActivity,
  xiaomiActivityWindowStart,
  resolveSleepRegularityForDate,
  summarizeWorkoutSpO2,
  usualRestingHrBpm,
  type WorkoutSummary,
} from './dashboardHelpers.js';
import { planBedtime } from './bedtimePlanner.js';
import { createCarryover } from './carryover.js';
import { buildDailySummary } from './dailySummary.js';
import { calculateBmrKcal, totalBurnKcal } from './energy.js';
import { calculateShortBursts } from './dailyLife.js';
import { calculateCardioFitness, trustedVo2Max } from './fitness.js';
import { calculateHealthMonitor } from './healthMonitor.js';
import { loadDayHrSummaries, loadDayHrSummariesAsync } from './hrSummary.js';
import { createLoadHistory } from './loadHistory.js';
import { createNightlyVitals } from './nightlyVitals.js';
import {
  assembleDailySpo2FromBatch,
  planDailyQueryWindow,
} from './queryPlanner.js';
import { checkLongRun } from './longRun.js';
import { calculateRecovery } from './recovery.js';
import { TUNING_MIN_ANSWERS, tuningFor, tuningStart } from './tuningRows.js';
import {
  calculateOvernightHrDip,
  calculateRecoverySleepScore,
  calculateSleepAnalysis,
  evaluateBreathStatus,
  scoredConsistency,
  type SleepAnalysisResult,
} from './sleep.js';
import { resolveSleepHabits, resolveUsualWakeMin } from './sleepHabits.js';
import { calculateDailyStrain, resolveEffectiveMaxHrForDate } from './strain.js';
import { resolveDailyStress } from './stress.js';
import {
  calculateTargetStrain,
  calculateTrainingLoad,
  TRAINING_LOAD_EWMA_DAYS,
} from './trainingLoad.js';

/**
 * Builds the whole Today screen payload from a `DailySnapshot` that already holds every row the
 * day needs (see `planDailyQueryWindow` for the date ranges). Pure: no I/O, so the sync and async
 * entry points share it. Recovery, strain, sleep, stress, energy, training load, fitness, health
 * monitor, travel and the coaching extras (bedtime plan, summary, notifications) are each computed
 * by their own module; this function wires the inputs together and applies the 60-day baselines.
 */
export function computeDailyOverview(snapshot: DailySnapshot): DailyOverview {
  const {
    effectiveDate,
    timeZone,
    todayInTz,
    nowHourInTz,
    profile,
    sleepRows,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    hrSummaries,
    spo2Map,
    overnightSpo2Vals,
    baselineOvernightSpo2ByDate,
    todayStressSamples,
    stepsMap,
    todayHourlySteps,
    todayMinuteSteps,
    activeMinutesByDate,
    standHoursByDate,
    sleepRatings,
    recoveryTunings,
    strengthSessions,
    activityLabels,
    caloriesMap,
    allRecentWorkouts,
    carryWorkouts = allRecentWorkouts,
    todayWorkouts,
  } = snapshot;
  const yesterday = shiftIsoDate(effectiveDate, -1);
  const strengthOn = (date: string) => strengthSessions?.filter((s) => s.date === date);

  // One max HR for every calculation on this date: a custom value, else the observed workout max
  // when it beats the age formula, else the age formula (see resolveEffectiveMaxHr). It is passed
  // as `customMaxHr` below because every downstream estimateMaxHr() call honours that field.
  // Trends resolves the same value per date, which keeps Today and Trends identical.
  const effectiveMaxHr = resolveEffectiveMaxHrForDate(
    profile.age,
    profile.customMaxHr,
    carryWorkouts,
    effectiveDate,
  );
  const hrProfile = { ...profile, customMaxHr: effectiveMaxHr };

  // Rolling 60-day baseline windows (excluding targetDate itself), shared identically with buildTrends.
  const baselineDates = buildDateList(shiftIsoDate(effectiveDate, -1), 60);
  const overnightSpo2For = (date: string) =>
    date === effectiveDate ? overnightSpo2Vals : (baselineOvernightSpo2ByDate?.get(date) ?? []);
  const nightlyVitals = createNightlyVitals({
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    workouts: carryWorkouts,
    overnightSpo2For,
  });
  const travelStatus = nightlyVitals.travelFor(effectiveDate);
  const vitals = nightlyVitals.recoveryVitalsFor(effectiveDate);
  const baselineRhrValues: number[] = [];
  const dailyRhrCache = new Map<string, number | null>();
  for (const date of baselineDates) {
    const sessions = sleepByDate.get(date) ?? [];
    const rhr = resolveRestingHr(date, rhrMap, sessions);
    dailyRhrCache.set(date, rhr);
    if (rhr != null) baselineRhrValues.push(rhr);
  }
  const rhrBaselineMean = meanValidRhr(baselineRhrValues);
  // Fitness and stress use the usual resting HR over every source, as Trends does; only Recovery
  // and the health monitor compare tonight with nights from one source.
  const usualRestingHr = usualRestingHrBpm(baselineRhrValues);

  const maxHrFor = (date: string) =>
    resolveEffectiveMaxHrForDate(profile.age, profile.customMaxHr, carryWorkouts, date);
  // Past loads and which days the band was worn, for training load.
  const loadHistory = createLoadHistory({
    profile,
    summaries: hrSummaries,
    restingHrFor: (date) =>
      dailyRhrCache.get(date) ?? resolveRestingHr(date, rhrMap, sleepByDate.get(date) ?? []),
    maxHrFor,
  });

  // Strain, sleep debt and recovery left over from short, broken or skipped nights.
  const carryover = createCarryover({
    profile,
    timeZone,
    todayInTz,
    nowHourInTz,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    workouts: carryWorkouts,
    overnightSpo2For,
    maxHrFor,
    sleepRatings,
    tunings: recoveryTunings,
    strengthSessions,
  });
  const strainCeiling = carryover.strainCeiling(effectiveDate);

  // Yesterday strain for dynamic Sleep Need
  const yHr = hrByDate.get(yesterday) ?? [];
  const yRhr = dailyRhrCache.get(yesterday) ?? null;
  const yStrain = calculateDailyStrain(yHr, {
    age: profile.age,
    sex: profile.sex,
    customMaxHr: effectiveMaxHr,
    restingHr: yRhr ?? rhrBaselineMean,
    zoneMethod: profile.hrZoneMethod,
    strength: strengthOn(yesterday),
    ceilingTrimp: strainCeiling,
  });
  const runningStrain = carryover.runningStrain(effectiveDate);
  const priorSleepDebtMin = carryover.priorSleepDebtMin(effectiveDate);

  const todaySessions = sleepByDate.get(effectiveDate) ?? [];
  const todayHr = hrByDate.get(effectiveDate) ?? [];
  const primaryEpisode = primaryEpisodeByDate.get(effectiveDate) ?? null;
  const todayHrv = extractHrvFromPrimaryEpisode(primaryEpisode);
  const todayRhr = resolveRestingHr(effectiveDate, rhrMap, todaySessions);
  const effectiveTodayRhr = todayRhr ?? rhrBaselineMean;
  // 14-day Sleep Regularity (circular bedtime/wake SD + Social Jetlag); its score is the
  // consistency part of the sleep score.
  const sleepRegularity = resolveSleepRegularityForDate(effectiveDate, sleepByDate, timeZone);
  const baseTodaySleep = calculateSleepAnalysis(
    todaySessions,
    profile.baseSleepNeedMin,
    priorSleepDebtMin,
    yStrain.strainPct,
    scoredConsistency(sleepRegularity),
    profile.age,
  );
  const breathEval = evaluateBreathStatus(
    baseTodaySleep.breathRate ?? null,
    baseTodaySleep.breathQuality ?? null,
    vitals.baselineBreathRates,
  );
  const fallbackSleep = [...todaySessions].sort((a, b) => b.durationMin - a.durationMin)[0] ?? null;
  const sleepStages = primaryEpisode ? mergeEpisodeStages(primaryEpisode) : (fallbackSleep?.stages ?? []);
  const sleepWindow = primaryEpisode
    ? getEpisodeWindow(primaryEpisode)
    : fallbackSleep
      ? { startTime: fallbackSleep.startTime, endTime: fallbackSleep.endTime }
      : null;
  const hrDip =
    baseTodaySleep.hasOvernight && sleepWindow
      ? calculateOvernightHrDip([...yHr, ...todayHr], sleepWindow.startTime, sleepWindow.endTime)
      : null;
  const todaySleep: SleepAnalysisResult = {
    ...baseTodaySleep,
    breathRateBaseline: breathEval.breathRateBaseline,
    breathStatus: breathEval.breathStatus,
    regularity: sleepRegularity,
    hrDip,
  };

  // Display prefers overnight SpO2 (daytime fallback); Recovery and the health monitor use the
  // overnight median only (see `medianRecoverySpo2`).
  const todaySpo2Vals = spo2Map.get(effectiveDate) ?? [];
  const spo2Avg =
    overnightSpo2Vals.length > 0 ? averageSpo2(overnightSpo2Vals) : averageSpo2(todaySpo2Vals);

  const todayStrain = calculateDailyStrain(todayHr, {
    age: profile.age,
    sex: profile.sex,
    customMaxHr: effectiveMaxHr,
    restingHr: effectiveTodayRhr,
    zoneMethod: profile.hrZoneMethod,
    strength: strengthOn(effectiveDate),
    ceilingTrimp: strainCeiling,
  });

  const morningRecovery = calculateRecovery({
    ...vitals,
    // Sleep scored without yesterday's strain bonus (see calculateRecoverySleepScore); the Sleep
    // card above still shows the strain-adjusted need and score.
    sleepScore: calculateRecoverySleepScore(
      todaySessions,
      profile.baseSleepNeedMin,
      priorSleepDebtMin,
      baseTodaySleep,
      scoredConsistency(sleepRegularity),
      profile.age,
    ),
    sleepLossPenalty: carryover.sleepLossPenalty(effectiveDate),
    fullSleepLoss: carryover.fullSleepLossPoints(effectiveDate),
    sleepRating: sleepRatings?.get(effectiveDate),
    tuning: carryover.tuning(effectiveDate),
  });
  const todayRecovery = carryover.applyToRecovery(effectiveDate, morningRecovery);

  const healthMonitor = calculateHealthMonitor({
    hrvMs: todayHrv.avg,
    restingHrBpm: vitals.restingHrBpm,
    overnightSpo2Median: vitals.spo2Avg,
    breathRate: todaySleep.breathRate ?? null,
    baselineHrvValues: vitals.baselineHrvValues,
    baselineRhrValues: vitals.baselineRhrValues,
    baselineSpo2Values: vitals.baselineSpo2Values,
    baselineBreathRateValues: vitals.baselineBreathRates,
    jetLagProtection: travelStatus.active,
    previousNight: nightlyVitals.previousNightHealthFor(effectiveDate),
  });

  // 56-day EWMA lookback for converged 7d/28d Training Load Balance & Recovery-guided Target Strain
  const loadEntries = loadHistory.loadEntries(effectiveDate, TRAINING_LOAD_EWMA_DAYS, {
    strain: todayStrain,
    hasHr: todayHr.length > 0,
    isPartialDay: isPartialDayForHr(effectiveDate, todayInTz, todayHr, nowHourInTz),
  });
  const trainingLoad = {
    ...calculateTrainingLoad(loadEntries),
    longRun: checkLongRun(allRecentWorkouts, effectiveDate),
  };
  const targetStrain = calculateTargetStrain({
    recoveryScore: todayRecovery.score,
    recoveryZone: todayRecovery.zone,
    currentStrainPct: runningStrain.strainPct,
    trainingLoad,
    healthAlert: healthMonitor.recommendRest,
    capacityPct: carryover.capacityPct(effectiveDate),
  });

  const cardioFitness = calculateCardioFitness({
    age: profile.age,
    sex: profile.sex,
    customMaxHr: effectiveMaxHr,
    weightKg: profile.weightKg,
    restingHrBaseline: usualRestingHr ?? todayRhr,
    workouts: allRecentWorkouts,
  });

  const enrichedTodayWorkouts = attachWorkoutZones(
    attachWorkoutVo2Estimates(todayWorkouts, hrProfile, () => cardioFitness.restingHrUsed),
    hrByDate,
    () => ({ maxHr: todayStrain.maxHrUsed, restingHr: todayStrain.restingHrUsed }),
    profile.hrZoneMethod,
  );
  const calibratedVo2 = trustedVo2Max(cardioFitness);
  const workoutKcalFallback = todayWorkouts.reduce((sum, w) => sum + (w.calories ?? 0), 0);
  const todaySleepIntervals = extractSleepIntervalsForDate(effectiveDate, sleepByDate);
  const todaySteps = stepsMap.get(effectiveDate) ?? 0;
  const { kcal: activeCalories, source: caloriesSource } = resolveActiveCalories(
    todayHr,
    hrProfile,
    effectiveTodayRhr,
    Math.max(caloriesMap.get(effectiveDate) ?? 0, workoutKcalFallback),
    calibratedVo2,
    todaySleepIntervals,
    todaySteps,
    todayWorkouts,
    { minuteSteps: todayMinuteSteps, hourlySteps: todayHourlySteps, labels: activityLabels },
  );
  const bmrCalories = calculateBmrKcal(profile);
  const totalCalories = totalBurnKcal(bmrCalories, activeCalories);

  const todaySleepEnvelopes = extractSleepEnvelopeIntervalsForDate(effectiveDate, sleepByDate);
  const stressWorkouts = allRecentWorkouts.filter(
    (w) => w.date === effectiveDate || w.date === yesterday,
  );
  const exercise = [
    ...stressWorkouts,
    ...(strengthOn(yesterday) ?? []),
    ...(strengthOn(effectiveDate) ?? []),
  ];
  const stressBaselineRhr = usualRestingHr ?? todayRhr;
  const detected = resolveDetectedActivitiesForDate({
    date: effectiveDate,
    dayHr: todayHr,
    prevDayHr: yHr,
    sleepIntervals: todaySleepIntervals,
    workouts: exercise,
    thresholdRhr: stressBaselineRhr,
    strainRhr: effectiveTodayRhr,
    strainCeiling,
    profile: { ...profile, customMaxHr: effectiveMaxHr },
    minuteSteps: todayMinuteSteps,
    hourlySteps: todayHourlySteps,
    activeMinutesByDate,
    labels: activityLabels,
  });
  const shortBursts = calculateShortBursts({
    hrSamples: todayHr,
    minuteSteps: todayMinuteSteps,
    maxHr: effectiveMaxHr,
    restingHr: effectiveTodayRhr,
    exclude: [
      ...todaySleepIntervals,
      ...exercise,
      ...detected.listed,
    ],
  });
  const { stress: todayStress, series: stressSeries } = resolveDailyStress({
    preference: profile.stressSource,
    deviceSamples: todayStressSamples,
    sleepIntervals: todaySleepIntervals,
    sleepEnvelopes: todaySleepEnvelopes,
    hrSamples: todayHr,
    baselineRhrBpm: stressBaselineRhr,
    age: profile.age,
    customMaxHr: effectiveMaxHr,
    workouts: [...exercise, ...detected.stressExclusions],
    hourlySteps: todayHourlySteps,
    minuteSteps: todayMinuteSteps ?? [],
  });

  const sevenDayStart = shiftIsoDate(effectiveDate, -6);
  const recentWorkouts7d = allRecentWorkouts.filter(
    (w) => w.date >= sevenDayStart && w.date <= effectiveDate,
  ).length;
  const hasRecentHrv = sleepRows.some((s) => s.avgHrvMs != null);

  // Tonight's bedtime, only when viewing today (a past day has no "tonight").
  const bedtimePlan =
    effectiveDate === todayInTz
      ? planBedtime({
          forDate: shiftIsoDate(effectiveDate, 1),
          baseSleepNeedMin: profile.baseSleepNeedMin,
          // The debt tomorrow's sleep will be scored with, so plan and score ask for the same.
          debtMin: carryover.priorSleepDebtMin(shiftIsoDate(effectiveDate, 1)),
          strainPct: todayStrain.strainPct,
          usualWakeMin: resolveUsualWakeMin(effectiveDate, sleepByDate, timeZone),
          plannedWake: profile.plannedWake ?? null,
          ...resolveSleepHabits(effectiveDate, primaryEpisodeByDate),
        })
      : null;

  const tuningRow = tuningFor(recoveryTunings, effectiveDate);
  const learnFrom = tuningStart(recoveryTunings, effectiveDate);
  const learning = {
    answers: [...(sleepRatings?.keys() ?? [])].filter((d) => d >= learnFrom && d <= effectiveDate)
      .length,
    needed: TUNING_MIN_ANSWERS,
    active: tuningRow?.active ?? false,
    offset: tuningRow?.offset ?? 0,
    lossScale: tuningRow?.lossScale ?? 1,
  };

  return {
    date: effectiveDate,
    recovery: todayRecovery,
    healthMonitor,
    travelStatus,
    strain: todayStrain,
    runningStrain,
    sleep: todaySleep,
    bedtimePlan,
    stress: todayStress,
    targetStrain,
    trainingLoad,
    cardioFitness,
    workouts: enrichedTodayWorkouts,
    detectedActivities: detected.listed,
    shortBursts,
    hasRecentWorkouts: allRecentWorkouts.length > 0,
    recentWorkouts7d,
    hasRecentHrv,
    hrvMs: todayHrv.avg,
    hrvRange: todayHrv.range,
    restingHrBpm: todayRhr,
    lastRestingHr: todayRhr == null ? latestRestingHr(dailyRhrCache) : null,
    lastBandDataAt: effectiveDate === todayInTz ? latestBandDataAt(hrByDate, sleepRows) : null,
    spo2Avg,
    steps: todaySteps,
    ...summarizeXiaomiActivity(effectiveDate, activeMinutesByDate, standHoursByDate),
    activeCalories,
    caloriesSource,
    bmrCalories,
    totalCalories,
    stepGoal: profile.stepGoal,
    sleepStages,
    sleepWindow,
    sleepRating: sleepRatings?.get(effectiveDate) ?? null,
    learning,
    heartRateSeries: downsampleHr(todayHr),
    hourlyStepsSeries: todayHourlySteps,
    stressSeries,
    summary: buildDailySummary({
      recovery: todayRecovery,
      sleep: todaySleep,
      targetStrain,
      healthMonitor,
    }),
  };
}

/** The main sleep's time span on each of `dates` that has one. */
function nightWindows(
  dates: string[],
  primaryEpisodeByDate: Map<string, StoredSleepRow[]>,
): Array<{ date: string; startTime: number; endTime: number }> {
  return dates.flatMap((date) => {
    const episode = primaryEpisodeByDate.get(date);
    return episode ? [{ date, ...getEpisodeWindow(episode) }] : [];
  });
}

/**
 * Today screen for `targetDate` (YYYY-MM-DD in `timeZone`; empty means today) from a synchronous
 * reader such as the server's SQLite store. Loads the rows `planDailyQueryWindow` asks for, then
 * calls `computeDailyOverview`.
 */
export function buildDailyOverview(
  db: PulseDataReader,
  targetDate: string,
  timeZone: string,
  userId = DEFAULT_USER_ID,
): DailyOverview {
  const win = planDailyQueryWindow(targetDate, timeZone);
  const profile = db.getUserProfile(userId);

  const sleepRows = db.getSleepSessionsByDateRange(win.sleepFetchStart, win.sleepFetchEnd, userId);
  const rhrMap = db.getRestingHrRange(win.historyStart, win.hrFetchEnd, userId);
  const hrByDate = db.getHeartRateByDateRange(win.hrFetchStart, win.hrFetchEnd, userId);
  const strengthSessions = db.getStrengthSessionsByDateRange?.(
    win.hrSummaryStart,
    win.hrFetchEnd,
    userId,
  );
  const hrSummaries = loadDayHrSummaries(db, win, hrByDate, win.effectiveDate, userId, strengthSessions);
  const spo2Map = db.getSpO2ByDateRange(win.effectiveDate, win.effectiveDate, userId);
  const stressMap =
    db.getStressByDateRange?.(win.effectiveDate, win.effectiveDate, userId) ??
    new Map<string, StressSample[]>();
  const stepsMap = db.getStepsByDateRange(win.effectiveDate, win.effectiveDate, userId);
  const hourlyStepsMap =
    db.getHourlyStepsByDateRange?.(win.effectiveDate, win.effectiveDate, userId) ??
    new Map<string, Array<{ ts: number; steps: number }>>();
  const minuteStepsMap =
    db.getMinuteStepsByDateRange?.(win.effectiveDate, win.effectiveDate, userId) ??
    new Map<string, Array<{ ts: number; steps: number }>>();
  const activityStart = xiaomiActivityWindowStart(win.effectiveDate);
  const activeMinutesByDate = db.getActiveMinutesByDateRange?.(activityStart, win.effectiveDate, userId);
  const standHoursByDate = db.getStandHoursByDateRange?.(activityStart, win.effectiveDate, userId);
  const sleepRatings = db.getSleepRatingsByDateRange?.(win.historyStart, win.effectiveDate, userId);
  const recoveryTunings = db.getRecoveryTuningByDateRange?.(
    win.historyStart,
    win.effectiveDate,
    userId,
  );
  const activityLabels =
    db.getActivityLabelsByDateRange?.(shiftIsoDate(win.effectiveDate, -1), win.effectiveDate, userId) ??
    [];
  const caloriesMap = db.getCaloriesByDateRange(win.effectiveDate, win.effectiveDate, userId);
  const carryWorkouts = dedupeWorkoutRows(
    db.getWorkoutsByDateRange(win.workoutStart, win.effectiveDate, userId),
  );
  const allRecentWorkouts = carryWorkouts.filter((w) => w.date >= win.baselineStart);

  const sleepByDate = groupSleepRowsByDate(sleepRows);
  const primaryEpisodeByDate = buildPrimaryOvernightMap(sleepByDate);

  const primaryOvernightEp = primaryEpisodeByDate.get(win.effectiveDate);
  const overnightWindow = primaryOvernightEp ? getEpisodeWindow(primaryOvernightEp) : null;
  const rawTodayWorkouts = allRecentWorkouts.filter((w) => w.date === win.effectiveDate);

  let overnightSpo2Vals: number[];
  let baselineOvernightSpo2ByDate: Map<string, number[]> | undefined;
  let todayWorkouts: WorkoutSummary[];
  if (db.getSpO2SamplesWithTimestampsByDateRange) {
    const batchedSpo2 = db.getSpO2SamplesWithTimestampsByDateRange(
      win.spo2BatchStart,
      win.spo2BatchEnd,
      userId,
    );
    ({ overnightSpo2Vals, baselineOvernightSpo2ByDate, todayWorkouts } = assembleDailySpo2FromBatch(
      batchedSpo2,
      overnightWindow,
      win.spo2Dates,
      primaryEpisodeByDate,
      rawTodayWorkouts,
    ));
  } else {
    overnightSpo2Vals = overnightWindow
      ? db.getSpO2SamplesByTimestampRange(overnightWindow.startTime, overnightWindow.endTime, userId)
      : [];
    baselineOvernightSpo2ByDate = new Map();
    for (const { date, startTime, endTime } of nightWindows(win.spo2Dates, primaryEpisodeByDate)) {
      baselineOvernightSpo2ByDate.set(
        date,
        db.getSpO2SamplesByTimestampRange(startTime, endTime, userId),
      );
    }
    todayWorkouts = rawTodayWorkouts.map((w) =>
      summarizeWorkoutSpO2(
        w,
        db.getSpO2SamplesByTimestampRange(w.startTime - 1800, w.endTime + 1800, userId),
      ),
    );
  }

  // Scope sleepRows for hasRecentHrv strictly to [baselineStart, effectiveDate]
  const baselineSleepRows = sleepRows.filter(
    (s) => s.date >= win.baselineStart && s.date <= win.effectiveDate,
  );

  return computeDailyOverview({
    effectiveDate: win.effectiveDate,
    timeZone,
    todayInTz: win.todayInTz,
    nowHourInTz: win.nowHourInTz,
    profile,
    sleepRows: baselineSleepRows,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    hrSummaries,
    spo2Map,
    overnightSpo2Vals,
    baselineOvernightSpo2ByDate,
    todayStressSamples: stressMap.get(win.effectiveDate) ?? [],
    stepsMap,
    todayHourlySteps: hourlyStepsMap.get(win.effectiveDate) ?? [],
    todayMinuteSteps: minuteStepsMap.get(win.effectiveDate) ?? [],
    activeMinutesByDate,
    standHoursByDate,
    sleepRatings,
    recoveryTunings,
    strengthSessions,
    activityLabels,
    caloriesMap,
    allRecentWorkouts,
    carryWorkouts,
    todayWorkouts,
  });
}

/**
 * Async variant of `buildDailyOverview` for readers whose queries return promises (the mobile
 * SQLite store). Issues the queries in parallel; the result is identical for the same data.
 */
export async function buildDailyOverviewAsync(
  db: AsyncPulseDataReader,
  targetDate: string,
  timeZone: string,
  userId = DEFAULT_USER_ID,
): Promise<DailyOverview> {
  const win = planDailyQueryWindow(targetDate, timeZone);
  const rawHr = db.getHeartRateByDateRange(win.hrFetchStart, win.hrFetchEnd, userId);
  const strengthRows = db.getStrengthSessionsByDateRange?.(
    win.hrSummaryStart,
    win.hrFetchEnd,
    userId,
  );

  const [
    profile,
    sleepRows,
    rhrMap,
    hrByDate,
    spo2Map,
    stressMap,
    stepsMap,
    hourlyStepsMap,
    minuteStepsMap,
    activeMinutesByDate,
    standHoursByDate,
    caloriesMap,
    rawCarryWorkouts,
    hrSummaries,
  ] = await Promise.all([
    db.getUserProfile(userId),
    db.getSleepSessionsByDateRange(win.sleepFetchStart, win.sleepFetchEnd, userId),
    db.getRestingHrRange(win.historyStart, win.hrFetchEnd, userId),
    rawHr,
    db.getSpO2ByDateRange(win.effectiveDate, win.effectiveDate, userId),
    db.getStressByDateRange
      ? db.getStressByDateRange(win.effectiveDate, win.effectiveDate, userId)
      : Promise.resolve(new Map<string, StressSample[]>()),
    db.getStepsByDateRange(win.effectiveDate, win.effectiveDate, userId),
    db.getHourlyStepsByDateRange
      ? db.getHourlyStepsByDateRange(win.effectiveDate, win.effectiveDate, userId)
      : Promise.resolve(new Map<string, Array<{ ts: number; steps: number }>>()),
    db.getMinuteStepsByDateRange
      ? db.getMinuteStepsByDateRange(win.effectiveDate, win.effectiveDate, userId)
      : Promise.resolve(new Map<string, Array<{ ts: number; steps: number }>>()),
    db.getActiveMinutesByDateRange
      ? db.getActiveMinutesByDateRange(
          xiaomiActivityWindowStart(win.effectiveDate),
          win.effectiveDate,
          userId,
        )
      : Promise.resolve(undefined),
    db.getStandHoursByDateRange
      ? db.getStandHoursByDateRange(
          xiaomiActivityWindowStart(win.effectiveDate),
          win.effectiveDate,
          userId,
        )
      : Promise.resolve(undefined),
    db.getCaloriesByDateRange(win.effectiveDate, win.effectiveDate, userId),
    db.getWorkoutsByDateRange(win.workoutStart, win.effectiveDate, userId),
    loadDayHrSummariesAsync(db, win, rawHr, win.effectiveDate, userId, strengthRows),
  ]);
  const carryWorkouts = dedupeWorkoutRows(rawCarryWorkouts);
  const allRecentWorkouts = carryWorkouts.filter((w) => w.date >= win.baselineStart);
  const activityLabels = db.getActivityLabelsByDateRange
    ? await db.getActivityLabelsByDateRange(
        shiftIsoDate(win.effectiveDate, -1),
        win.effectiveDate,
        userId,
      )
    : [];
  const strengthSessions = await strengthRows;
  const recoveryTunings = await db.getRecoveryTuningByDateRange?.(
    win.historyStart,
    win.effectiveDate,
    userId,
  );
  const sleepRatings = await db.getSleepRatingsByDateRange?.(
    win.historyStart,
    win.effectiveDate,
    userId,
  );

  const sleepByDate = groupSleepRowsByDate(sleepRows);
  const primaryEpisodeByDate = buildPrimaryOvernightMap(sleepByDate);

  const primaryOvernightEp = primaryEpisodeByDate.get(win.effectiveDate);
  const overnightWindow = primaryOvernightEp ? getEpisodeWindow(primaryOvernightEp) : null;
  const rawTodayWorkouts = allRecentWorkouts.filter((w) => w.date === win.effectiveDate);

  let overnightSpo2Vals: number[];
  let baselineOvernightSpo2ByDate: Map<string, number[]> | undefined;
  let todayWorkouts: WorkoutSummary[];
  if (db.getSpO2SamplesWithTimestampsByDateRange) {
    const batchedSpo2 = await db.getSpO2SamplesWithTimestampsByDateRange(
      win.spo2BatchStart,
      win.spo2BatchEnd,
      userId,
    );
    ({ overnightSpo2Vals, baselineOvernightSpo2ByDate, todayWorkouts } = assembleDailySpo2FromBatch(
      batchedSpo2,
      overnightWindow,
      win.spo2Dates,
      primaryEpisodeByDate,
      rawTodayWorkouts,
    ));
  } else {
    [overnightSpo2Vals, todayWorkouts] = await Promise.all([
      overnightWindow
        ? db.getSpO2SamplesByTimestampRange(overnightWindow.startTime, overnightWindow.endTime, userId)
        : Promise.resolve([]),
      Promise.all(
        rawTodayWorkouts.map(async (w) => {
          const windowVals = await db.getSpO2SamplesByTimestampRange(
            w.startTime - 1800,
            w.endTime + 1800,
            userId,
          );
          return summarizeWorkoutSpO2(w, windowVals);
        }),
      ),
    ]);
    baselineOvernightSpo2ByDate = new Map(
      await Promise.all(
        nightWindows(win.spo2Dates, primaryEpisodeByDate).map(
          async ({ date, startTime, endTime }): Promise<[string, number[]]> => [
            date,
            await db.getSpO2SamplesByTimestampRange(startTime, endTime, userId),
          ],
        ),
      ),
    );
  }

  const baselineSleepRows = sleepRows.filter(
    (s) => s.date >= win.baselineStart && s.date <= win.effectiveDate,
  );

  return computeDailyOverview({
    effectiveDate: win.effectiveDate,
    timeZone,
    todayInTz: win.todayInTz,
    nowHourInTz: win.nowHourInTz,
    profile,
    sleepRows: baselineSleepRows,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    hrSummaries,
    spo2Map,
    overnightSpo2Vals,
    baselineOvernightSpo2ByDate,
    todayStressSamples: stressMap.get(win.effectiveDate) ?? [],
    stepsMap,
    todayHourlySteps: hourlyStepsMap.get(win.effectiveDate) ?? [],
    todayMinuteSteps: minuteStepsMap.get(win.effectiveDate) ?? [],
    activeMinutesByDate,
    standHoursByDate,
    sleepRatings,
    recoveryTunings,
    strengthSessions,
    activityLabels,
    caloriesMap,
    allRecentWorkouts,
    carryWorkouts,
    todayWorkouts,
  });
}
