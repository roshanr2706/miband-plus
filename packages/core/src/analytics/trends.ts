import type { StressSample } from '../domain/types.js';
import {
  type AsyncPulseDataReader,
  DEFAULT_USER_ID,
  type PulseDataReader,
  type StoredWorkoutRow,
} from '../storage/types.js';
import { buildDateList, shiftIsoDate } from '../time/index.js';
import { createCarryover } from './carryover.js';
import { computePeriodComparison } from './comparison.js';
import {
  attachWorkoutVo2Estimates,
  attachWorkoutZones,
  averageSpo2,
  buildPrimaryOvernightMap,
  dayRestingHr,
  dedupeWorkoutRows,
  extractHrvFromPrimaryEpisode,
  extractSleepEnvelopeIntervalsForDate,
  extractSleepIntervalsForDate,
  getEpisodeWindow,
  groupSleepRowsByDate,
  isPartialDayForHr,
  meanValidRhr,
  resolveActiveCalories,
  type DatedDetectedActivity,
  resolveDetectedActivitiesForDate,
  resolveRestingHr,
  resolveRestingHrReading,
  type RestingHrSource,
  summarizeXiaomiActivity,
  xiaomiActivityWindowStart,
  resolveSleepRegularityForDate,
  summarizeWorkoutSpO2,
  usualRestingHrBpm,
  type TrendPoint,
  type TrendsResponse,
  type TrendsSnapshot,
  type WorkoutSummary,
} from './dashboardHelpers.js';
import { calculateBmrKcal, totalBurnKcal } from './energy.js';
import { calculateWalkingHrTrend } from './dailyLife.js';
import { calculateCardioFitness, trustedVo2Max } from './fitness.js';
import { buildFitnessTrend } from './fitnessTrend.js';
import { loadDayHrSummaries, loadDayHrSummariesAsync } from './hrSummary.js';
import { createLoadHistory } from './loadHistory.js';
import { checkLongRun } from './longRun.js';
import { createNightlyVitals } from './nightlyVitals.js';
import {
  assembleTrendsSpo2FromBatch,
  planTrendsQueryWindow,
} from './queryPlanner.js';
import { calculateHrvStatus, calculateRecovery, computeStats } from './recovery.js';
import { calculateRecoverySleepScore, calculateSleepAnalysis, scoredConsistency } from './sleep.js';
import {
  calculateDailyStrain,
  resolveEffectiveMaxHrForDate,
  whoCardioMinutes,
} from './strain.js';
import {
  calculateStressHrvCorrelation,
  resolveDailyStress,
  type StressSource,
} from './stress.js';
import {
  calculateTrainingLoad,
  TRAINING_LOAD_EWMA_DAYS,
} from './trainingLoad.js';

/**
 * Builds the Trends payload from a `TrendsSnapshot` that already holds every row the range needs
 * (see `planTrendsQueryWindow`). Pure: no I/O, so the sync and async entry points share it. Each
 * day gets the same recovery, strain, sleep and stress calculations as the Today screen, with its
 * own 60-day baseline, plus range-level fitness, training load and period comparisons.
 */
export function computeTrends(snapshot: TrendsSnapshot): TrendsResponse {
  const {
    clampedDays,
    timeZone,
    endDate,
    todayInTz,
    nowHourInTz,
    evalDates,
    profile,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    hrSummaries,
    spo2Map,
    overnightSpo2ByDate,
    stressByDate,
    stepsMap,
    hourlyStepsByDate,
    minuteStepsByDate,
    activeMinutesByDate,
    standHoursByDate,
    sleepRatings,
    recoveryTunings,
    strengthSessions,
    activityLabels,
    caloriesMap,
    allWorkouts,
    rangeWorkouts,
  } = snapshot;
  const strengthOn = (date: string) => strengthSessions?.filter((s) => s.date === date);

  const workoutCalsByDate = new Map<string, number>();
  const workoutsByDate = new Map<string, StoredWorkoutRow[]>();
  for (const w of allWorkouts) {
    if (w.calories != null && w.calories > 0) {
      workoutCalsByDate.set(w.date, (workoutCalsByDate.get(w.date) ?? 0) + w.calories);
    }
    const list = workoutsByDate.get(w.date);
    if (list) list.push(w);
    else workoutsByDate.set(w.date, [w]);
  }

  // Max HR per date (custom, else observed from that date's prior year of workouts, else age
  // formula). Resolved per date exactly like buildDailyOverview(date), so every Trends point
  // matches Today for the same date.
  const maxHrByDate = new Map<string, number>();
  const maxHrFor = (date: string): number => {
    let v = maxHrByDate.get(date);
    if (v === undefined) {
      v = resolveEffectiveMaxHrForDate(profile.age, profile.customMaxHr, allWorkouts, date);
      maxHrByDate.set(date, v);
    }
    return v;
  };

  const allDatesInFetch = buildDateList(endDate, evalDates.length + 60);
  const nightlyVitals = createNightlyVitals({
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    workouts: allWorkouts,
    overnightSpo2For: (date) => overnightSpo2ByDate.get(date) ?? [],
  });
  const dailyHrv = new Map<string, number>();
  const dailyRhr = new Map<string, number>();
  const dailyRhrSource = new Map<string, RestingHrSource>();
  for (const d of allDatesInFetch) {
    const sess = sleepByDate.get(d) ?? [];
    const hrv = extractHrvFromPrimaryEpisode(primaryEpisodeByDate.get(d)).avg;
    if (hrv != null) dailyHrv.set(d, hrv);
    const rhr = resolveRestingHrReading(d, rhrMap, sess);
    if (rhr) {
      dailyRhr.set(d, rhr.bpm);
      dailyRhrSource.set(d, rhr.source);
    }
  }

  const computeRollingRhrBaseline = (targetDate: string): number | null => {
    const winStart = shiftIsoDate(targetDate, -60);
    const vals: number[] = [];
    for (const [bd, val] of dailyRhr.entries()) {
      if (bd >= winStart && bd < targetDate) vals.push(val);
    }
    return usualRestingHrBpm(vals) ?? dailyRhr.get(targetDate) ?? null;
  };

  // Compute Cardio Fitness using the exact same 60-day RHR baseline ending on the date
  // as buildDailyOverview so VO2 max & Fitness Age never jump when toggling 7D / 30D / 60D.
  const fitnessWindowStart = shiftIsoDate(endDate, -60);
  const fitnessOn = (date: string) => {
    const from = shiftIsoDate(date, -60);
    return calculateCardioFitness({
      age: profile.age,
      sex: profile.sex,
      customMaxHr: maxHrFor(date),
      weightKg: profile.weightKg,
      restingHrBaseline: computeRollingRhrBaseline(date),
      workouts: allWorkouts.filter((w) => w.date >= from && w.date <= date),
    });
  };
  const cardioFitness = fitnessOn(endDate);
  // Match buildDailyOverview(w.date): evaluate each workout's VO2 max using the rolling 60-day
  // RHR baseline as of that workout's own date rather than endDate's baseline.
  const enrichedRangeWorkouts = attachWorkoutVo2Estimates(
    rangeWorkouts,
    profile,
    (wDate) => computeRollingRhrBaseline(wDate),
    maxHrFor,
  );

  // Match Today's 1-day lookback sleep debt + 60-day rolling baselines + overnight SpO2
  // so every date has identical Recovery, Sleep, Strain & Active Calories across Today and Trends.
  const prev0 = shiftIsoDate(evalDates[0], -1);
  const prev0Hr = hrByDate.get(prev0) ?? [];
  const prev0Rhr = dailyRhr.get(prev0) ?? computeRollingRhrBaseline(prev0);
  const loadHistory = createLoadHistory({
    profile,
    summaries: hrSummaries,
    restingHrFor: (date) =>
      dailyRhr.get(date) ?? resolveRestingHr(date, rhrMap, sleepByDate.get(date) ?? []),
    maxHrFor,
  });
  const carryover = createCarryover({
    profile,
    timeZone,
    todayInTz,
    nowHourInTz,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    workouts: allWorkouts,
    overnightSpo2For: (date) => overnightSpo2ByDate.get(date) ?? [],
    maxHrFor,
    sleepRatings,
    tunings: recoveryTunings,
    strengthSessions,
  });
  let prevHr = prev0Hr;
  let prevCeiling = carryover.strainCeiling(evalDates[0]);
  let prevStrainRhr = prev0Rhr;
  let prevStrain = calculateDailyStrain(prev0Hr, {
    age: profile.age,
    sex: profile.sex,
    customMaxHr: maxHrFor(evalDates[0]),
    restingHr: prev0Rhr,
    strength: strengthOn(prev0),
    ceilingTrimp: prevCeiling,
  });
  const stressSourceByDate = new Map<string, StressSource>();
  const zoneLimitsByDate = new Map<string, { maxHr: number; restingHr: number }>();
  const detectedByDate = new Map<string, DatedDetectedActivity[]>();
  const allEvalPoints: TrendPoint[] = evalDates.map((d) => {
    const baselineStart = shiftIsoDate(d, -60);
    const baseRhr: number[] = [];
    for (const [bd, val] of dailyRhr.entries()) {
      if (bd >= baselineStart && bd < d) baseRhr.push(val);
    }
    const dayRhrBaseline = meanValidRhr(baseRhr);

    const sess = sleepByDate.get(d) ?? [];
    const hr = hrByDate.get(d) ?? [];
    const hrvMs = dailyHrv.get(d) ?? null;
    const restingHrBpm = dailyRhr.get(d) ?? null;
    const effectiveRhr = restingHrBpm ?? dayRhrBaseline;
    const usualRestingHr = usualRestingHrBpm(baseRhr) ?? restingHrBpm;
    const dayMaxHr = maxHrFor(d);
    // Today(d) scores yesterday's strain with d's max HR and, when yesterday has no resting HR (no
    // sleep), d's own baseline, on d's ceiling; re-score it if any differs.
    const prevRhr = dailyRhr.get(shiftIsoDate(d, -1)) ?? dayRhrBaseline;
    const strainCeiling = carryover.strainCeiling(d);
    if (
      prevStrain.maxHrUsed !== dayMaxHr ||
      prevStrainRhr !== prevRhr ||
      prevCeiling !== strainCeiling
    ) {
      prevStrain = calculateDailyStrain(prevHr, {
        age: profile.age,
        sex: profile.sex,
        customMaxHr: dayMaxHr,
        restingHr: prevRhr,
        strength: strengthOn(shiftIsoDate(d, -1)),
        ceilingTrimp: strainCeiling,
      });
    }
    const priorSleepDebtMin = carryover.priorSleepDebtMin(d);
    const consistencyScore = scoredConsistency(
      resolveSleepRegularityForDate(d, sleepByDate, timeZone),
    );
    const sleep = calculateSleepAnalysis(
      sess,
      profile.baseSleepNeedMin,
      priorSleepDebtMin,
      prevStrain.strainPct,
      consistencyScore,
      profile.age,
    );
    const strain = calculateDailyStrain(hr, {
      age: profile.age,
      sex: profile.sex,
      customMaxHr: dayMaxHr,
      restingHr: effectiveRhr,
      zoneMethod: profile.hrZoneMethod,
      strength: strengthOn(d),
      ceilingTrimp: strainCeiling,
    });
    zoneLimitsByDate.set(d, { maxHr: strain.maxHrUsed, restingHr: strain.restingHrUsed });
    const overnightSpo2 = overnightSpo2ByDate.get(d) ?? [];
    const morningRecovery = calculateRecovery({
      ...nightlyVitals.recoveryVitalsFor(d),
      // Same strain-free sleep score as buildDailyOverview (see calculateRecoverySleepScore).
      sleepScore: calculateRecoverySleepScore(
        sess,
        profile.baseSleepNeedMin,
        priorSleepDebtMin,
        sleep,
        consistencyScore,
        profile.age,
      ),
      sleepLossPenalty: carryover.sleepLossPenalty(d),
      fullSleepLoss: carryover.fullSleepLossPoints(d),
      sleepRating: sleepRatings?.get(d),
      tuning: carryover.tuning(d),
    });
    const recovery = carryover.applyToRecovery(d, morningRecovery);
    const runningStrain = carryover.runningStrain(d);

    // Compute per-date rolling calibrated VO2 max (w.date in [d-60, d]) so historical
    // activeCalories match buildDailyOverview(d) without future-workout lookahead.
    let dayCalibratedVo2: number | null = null;
    if (allWorkouts.length > 0 && (dayRhrBaseline != null || restingHrBpm != null)) {
      const dayWorkouts = allWorkouts.filter((w) => w.date >= baselineStart && w.date <= d);
      if (dayWorkouts.length > 0) {
        dayCalibratedVo2 = trustedVo2Max(
          calculateCardioFitness({
            age: profile.age,
            sex: profile.sex,
            customMaxHr: dayMaxHr,
            weightKg: profile.weightKg,
            restingHrBaseline: usualRestingHr,
            workouts: dayWorkouts,
          }),
        );
      }
    }

    const daySleepIntervals = extractSleepIntervalsForDate(d, sleepByDate);
    const daySleepEnvelopes = extractSleepEnvelopeIntervalsForDate(d, sleepByDate);
    const prevDate = shiftIsoDate(d, -1);
    const dayStressWorkouts = [
      ...(workoutsByDate.get(prevDate) ?? []),
      ...(workoutsByDate.get(d) ?? []),
      ...(strengthOn(prevDate) ?? []),
      ...(strengthOn(d) ?? []),
    ];
    const dayStressBaselineRhr = usualRestingHr;
    const dayDetected = resolveDetectedActivitiesForDate({
      date: d,
      dayHr: hr,
      prevDayHr: hrByDate.get(prevDate) ?? [],
      sleepIntervals: daySleepIntervals,
      workouts: dayStressWorkouts,
      thresholdRhr: dayStressBaselineRhr,
      strainRhr: effectiveRhr,
      strainCeiling,
      profile: { ...profile, customMaxHr: dayMaxHr },
      minuteSteps: minuteStepsByDate?.get(d) ?? [],
      hourlySteps: hourlyStepsByDate?.get(d) ?? [],
      activeMinutesByDate,
      labels: activityLabels,
    });
    if (dayDetected.listed.length > 0) detectedByDate.set(d, dayDetected.listed);
    const { stress: dayStress } = resolveDailyStress({
      preference: profile.stressSource,
      deviceSamples: stressByDate.get(d) ?? [],
      sleepIntervals: daySleepIntervals,
      sleepEnvelopes: daySleepEnvelopes,
      hrSamples: hr,
      baselineRhrBpm: dayStressBaselineRhr,
      age: profile.age,
      customMaxHr: dayMaxHr,
      workouts: [...dayStressWorkouts, ...dayDetected.stressExclusions],
      hourlySteps: hourlyStepsByDate?.get(d) ?? [],
      minuteSteps: minuteStepsByDate?.get(d) ?? [],
    });
    if (dayStress.source && dayStress.source !== 'none') {
      stressSourceByDate.set(d, dayStress.source);
    }
    const daySpo2Vals = spo2Map.get(d) ?? [];
    // Prefer overnight sleep-window SpO2 (matching TodayView), falling back to calendar day readings.
    const spo2Avg =
      overnightSpo2.length > 0 ? averageSpo2(overnightSpo2) : averageSpo2(daySpo2Vals);
    prevStrain = strain;
    prevHr = hr;
    prevCeiling = strainCeiling;
    prevStrainRhr = effectiveRhr;

    return {
      date: d,
      recoveryScore: recovery.score,
      recoveryZone: recovery.zone,
      recoveryBase: recovery.baseScore ?? null,
      recoveryLossPoints: recovery.lossPoints ?? 0,
      dayRestingHrBpm: dayRestingHr(hr, daySleepIntervals),
      hasHrData: hr.length > 0,
      worn: loadHistory.isWorn(d),
      wornMin: hrSummaries.get(d)?.wornMin ?? 0,
      strainPct: strain.strainPct,
      strainIndex: strain.strainIndex,
      runningStrainPct: runningStrain.strainPct,
      runningStrainIndex: runningStrain.strainIndex,
      rawTrimp: strain.rawTrimp,
      aerobicMin: strain.vigorousMin,
      cardioMin: whoCardioMinutes(strain),
      sleepScore: sleep.score,
      sleepDurationMin: sleep.durationMin,
      hrvMs,
      restingHrBpm,
      restingHrSource: dailyRhrSource.get(d) ?? null,
      spo2Avg,
      stressAvg: dayStress.avg,
      highStressMin: dayStress.highStressMin,
      steps: stepsMap.get(d) ?? 0,
      ...summarizeXiaomiActivity(d, activeMinutesByDate, standHoursByDate),
      activeCalories: resolveActiveCalories(
        hr,
        { ...profile, customMaxHr: dayMaxHr },
        effectiveRhr,
        Math.max(caloriesMap.get(d) ?? 0, workoutCalsByDate.get(d) ?? 0),
        dayCalibratedVo2,
        daySleepIntervals,
        stepsMap.get(d) ?? 0,
        workoutsByDate.get(d) ?? [],
        {
          minuteSteps: minuteStepsByDate?.get(d) ?? [],
          hourlySteps: hourlyStepsByDate?.get(d) ?? [],
          labels: activityLabels,
        },
      ).kcal,
    };
  });
  const bmrCalories = calculateBmrKcal(profile);
  for (const p of allEvalPoints) p.totalCalories = totalBurnKcal(bmrCalories, p.activeCalories);

  const points = allEvalPoints.slice(-clampedDays);
  const periodComparison = computePeriodComparison({
    targetDate: endDate,
    isTargetToday: endDate === todayInTz,
    dailyPoints: allEvalPoints,
  });

  // Training load ending at endDate, from the same load history as `computeDailyOverview`, so it is
  // the same on Today and over 7, 30 or 60 days.
  const endDateHr = hrByDate.get(endDate) ?? [];
  const loadEntries = loadHistory.loadEntries(endDate, TRAINING_LOAD_EWMA_DAYS, {
    strain: prevStrain,
    hasHr: endDateHr.length > 0,
    isPartialDay: isPartialDayForHr(endDate, todayInTz, endDateHr, nowHourInTz),
  });
  const trainingLoad = {
    ...calculateTrainingLoad(loadEntries),
    longRun: checkLongRun(
      allWorkouts.filter((w) => w.date >= fitnessWindowStart),
      endDate,
    ),
  };

  const hrvList = points.map((p) => p.hrvMs).filter((v): v is number => v != null);
  const rhrList = points.map((p) => p.restingHrBpm).filter((v): v is number => v != null);

  // Anchor HRV/RHR baseline summary strictly to the prior 60 days [endDate-60 .. endDate-1]
  // using the exact same MAD-Winsorized computeStats math as recovery.ts & hrvStatus, so
  // baselines match Today 100% and never jump when toggling 7D / 30D / 60D.
  const hrvBaselinePrior60d: number[] = [];
  const hrvRecent7d: number[] = [];
  // Resting HR only, from the source of the latest value, because that is what the chart shows.
  const rhrBaselinePrior60d = nightlyVitals.restingHrBaselineFor(endDate);
  const recent7dStart = shiftIsoDate(endDate, -6);
  for (const [bd, val] of dailyHrv.entries()) {
    if (bd >= fitnessWindowStart && bd < endDate) hrvBaselinePrior60d.push(val);
    if (bd >= recent7dStart && bd <= endDate) hrvRecent7d.push(val);
  }
  const effectiveHrvBase = (hrvBaselinePrior60d.length > 0 ? hrvBaselinePrior60d : hrvList).filter(
    (v) => Number.isFinite(v) && v >= 5 && v <= 300,
  );
  const effectiveRhrBase = (rhrBaselinePrior60d.length > 0 ? rhrBaselinePrior60d : rhrList).filter(
    (v) => Number.isFinite(v) && v >= 30 && v <= 130,
  );
  const lnHrvStats = computeStats(
    effectiveHrvBase.map((v) => Math.log(v)),
    0.12,
  );
  const rawHrvStats = computeStats(effectiveHrvBase, 5);
  const rhrStats = computeStats(effectiveRhrBase, 2.5);
  const hrvBaselineMean = lnHrvStats ? Math.round(Math.exp(lnHrvStats.mean) * 10) / 10 : null;
  const hrvBaselineStd =
    rawHrvStats && effectiveHrvBase.length >= 2 ? Math.round(rawHrvStats.std * 10) / 10 : null;
  const rhrBaselineMean = rhrStats ? Math.round(rhrStats.mean * 10) / 10 : null;
  const rhrBaselineStd =
    rhrStats && effectiveRhrBase.length >= 2 ? Math.round(rhrStats.std * 10) / 10 : null;
  const hrvStatus =
    hrvBaselinePrior60d.length > 0 || hrvRecent7d.length > 0
      ? calculateHrvStatus(hrvRecent7d, hrvBaselinePrior60d)
      : null;

  const calVals = points.map((p) => p.activeCalories).filter((v) => v > 0);
  const avgActiveCalories =
    calVals.length > 0 ? Math.round(calVals.reduce((a, b) => a + b, 0) / calVals.length) : null;

  const stressVals = points.map((p) => p.stressAvg).filter((v): v is number => v != null);
  const avgStress =
    stressVals.length > 0
      ? Math.round(stressVals.reduce((a, b) => a + b, 0) / stressVals.length)
      : null;
  let hasAutonomicStress = false;
  let hasDeviceStress = false;
  for (const p of points) {
    const src = stressSourceByDate.get(p.date);
    if (src === 'autonomic') hasAutonomicStress = true;
    else if (src === 'device') hasDeviceStress = true;
  }
  const stressSource: StressSource = hasAutonomicStress
    ? 'autonomic'
    : hasDeviceStress
      ? 'device'
      : 'none';
  const stressHrvCorrelation = calculateStressHrvCorrelation(
    points.map((p) => ({ date: p.date, stressAvg: p.stressAvg, hrvMs: p.hrvMs })),
  );

  return {
    days: clampedDays,
    hasHrv: dailyHrv.size > 0,
    hrvBaselineMean,
    hrvBaselineStd,
    hrvStatus,
    rhrBaselineMean,
    rhrBaselineStd,
    trainingLoad,
    cardioFitness,
    avgActiveCalories,
    bmrCalories,
    avgTotalCalories: avgActiveCalories != null ? totalBurnKcal(bmrCalories, avgActiveCalories) : null,
    avgStress,
    stressSource,
    stressHrvCorrelation,
    periodComparison,
    workouts: attachWorkoutZones(
      enrichedRangeWorkouts,
      hrByDate,
      (d) => zoneLimitsByDate.get(d) ?? { maxHr: maxHrFor(d), restingHr: 60 },
      profile.hrZoneMethod,
    ),
    fitnessTrend: buildFitnessTrend(enrichedRangeWorkouts, cardioFitness, fitnessOn),
    walkingHr: calculateWalkingHrTrend(evalDates, hrByDate, minuteStepsByDate),
    detectedActivities: points.flatMap((p) => detectedByDate.get(p.date) ?? []),
    points,
  };
}

/**
 * Trends for the `days` (clamped to 7–90) ending on `endDate` from a synchronous reader such as the
 * server's SQLite store. Loads the rows `planTrendsQueryWindow` asks for, then calls `computeTrends`.
 */
export function buildTrends(
  db: PulseDataReader,
  days: number,
  endDate: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): TrendsResponse {
  const win = planTrendsQueryWindow(days, endDate, timeZone);
  const profile = db.getUserProfile(userId);

  const sleepRows = db.getSleepSessionsByDateRange(win.sleepFetchStart, win.sleepFetchEnd, userId);
  const rhrMap = db.getRestingHrRange(win.historyStart, win.hrFetchEnd, userId);
  const hrByDate = db.getHeartRateByDateRange(win.hrFetchStart, win.hrFetchEnd, userId);
  const strengthSessions = db.getStrengthSessionsByDateRange?.(
    win.hrSummaryStart,
    win.hrFetchEnd,
    userId,
  );
  const hrSummaries = loadDayHrSummaries(db, win, hrByDate, endDate, userId, strengthSessions);
  const spo2Map = db.getSpO2ByDateRange(win.evalDates[0], endDate, userId);
  const stressByDate =
    db.getStressByDateRange?.(win.evalDates[0], endDate, userId) ??
    new Map<string, StressSample[]>();
  const stepsMap = db.getStepsByDateRange(win.evalDates[0], endDate, userId);
  const hourlyStepsByDate =
    db.getHourlyStepsByDateRange?.(win.evalDates[0], endDate, userId) ??
    new Map<string, Array<{ ts: number; steps: number }>>();
  const minuteStepsByDate =
    db.getMinuteStepsByDateRange?.(win.evalDates[0], endDate, userId) ??
    new Map<string, Array<{ ts: number; steps: number }>>();
  const activityStart = xiaomiActivityWindowStart(win.evalDates[0]);
  const activeMinutesByDate = db.getActiveMinutesByDateRange?.(activityStart, endDate, userId);
  const standHoursByDate = db.getStandHoursByDateRange?.(activityStart, endDate, userId);
  const recoveryTunings = db.getRecoveryTuningByDateRange?.(win.historyStart, endDate, userId);
  const sleepRatings = db.getSleepRatingsByDateRange?.(win.historyStart, endDate, userId);
  const activityLabels =
    db.getActivityLabelsByDateRange?.(shiftIsoDate(win.evalDates[0], -1), endDate, userId) ?? [];
  const caloriesMap = db.getCaloriesByDateRange(win.evalDates[0], endDate, userId);
  const allWorkouts = dedupeWorkoutRows(db.getWorkoutsByDateRange(win.workoutStart, endDate, userId));

  const sleepByDate = groupSleepRowsByDate(sleepRows);
  const primaryEpisodeByDate = buildPrimaryOvernightMap(sleepByDate);

  const rawRangeWorkouts = allWorkouts.filter((w) => w.date >= win.dates[0] && w.date <= endDate);
  let overnightSpo2ByDate: Map<string, number[]>;
  let rangeWorkouts: WorkoutSummary[];

  if (db.getSpO2SamplesWithTimestampsByDateRange) {
    const batchedSpo2 = db.getSpO2SamplesWithTimestampsByDateRange(
      win.spo2BatchStart,
      win.spo2BatchEnd,
      userId,
    );
    ({ overnightSpo2ByDate, rangeWorkouts } = assembleTrendsSpo2FromBatch(
      batchedSpo2,
      win.spo2Dates,
      primaryEpisodeByDate,
      rawRangeWorkouts,
    ));
  } else {
    overnightSpo2ByDate = new Map<string, number[]>();
    for (const d of win.spo2Dates) {
      const primaryEp = primaryEpisodeByDate.get(d);
      if (primaryEp) {
        const epWin = getEpisodeWindow(primaryEp);
        overnightSpo2ByDate.set(
          d,
          db.getSpO2SamplesByTimestampRange(epWin.startTime, epWin.endTime, userId),
        );
      }
    }
    rangeWorkouts = rawRangeWorkouts.map((w) =>
      summarizeWorkoutSpO2(
        w,
        db.getSpO2SamplesByTimestampRange(w.startTime - 1800, w.endTime + 1800, userId),
      ),
    );
  }

  return computeTrends({
    clampedDays: win.clampedDays,
    timeZone,
    endDate,
    todayInTz: win.todayInTz,
    nowHourInTz: win.nowHourInTz,
    evalDates: win.evalDates,
    profile,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    hrSummaries,
    spo2Map,
    overnightSpo2ByDate,
    stressByDate,
    stepsMap,
    hourlyStepsByDate,
    minuteStepsByDate,
    activeMinutesByDate,
    standHoursByDate,
    sleepRatings,
    recoveryTunings,
    strengthSessions,
    activityLabels,
    caloriesMap,
    allWorkouts,
    rangeWorkouts,
  });
}

/**
 * Async variant of `buildTrends` for readers whose queries return promises (the mobile SQLite
 * store). The result is identical for the same data.
 */
export async function buildTrendsAsync(
  db: AsyncPulseDataReader,
  days: number,
  endDate: string,
  userId = DEFAULT_USER_ID,
  timeZone = 'Asia/Taipei',
): Promise<TrendsResponse> {
  const win = planTrendsQueryWindow(days, endDate, timeZone);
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
    stressByDate,
    stepsMap,
    hourlyStepsByDate,
    minuteStepsByDate,
    activeMinutesByDate,
    standHoursByDate,
    caloriesMap,
    rawAllWorkouts,
    batchedSpo2,
    hrSummaries,
  ] = await Promise.all([
    db.getUserProfile(userId),
    db.getSleepSessionsByDateRange(win.sleepFetchStart, win.sleepFetchEnd, userId),
    db.getRestingHrRange(win.historyStart, win.hrFetchEnd, userId),
    rawHr,
    db.getSpO2ByDateRange(win.evalDates[0], endDate, userId),
    db.getStressByDateRange
      ? db.getStressByDateRange(win.evalDates[0], endDate, userId)
      : Promise.resolve(new Map<string, StressSample[]>()),
    db.getStepsByDateRange(win.evalDates[0], endDate, userId),
    db.getHourlyStepsByDateRange
      ? db.getHourlyStepsByDateRange(win.evalDates[0], endDate, userId)
      : Promise.resolve(new Map<string, Array<{ ts: number; steps: number }>>()),
    db.getMinuteStepsByDateRange
      ? db.getMinuteStepsByDateRange(win.evalDates[0], endDate, userId)
      : Promise.resolve(new Map<string, Array<{ ts: number; steps: number }>>()),
    db.getActiveMinutesByDateRange
      ? db.getActiveMinutesByDateRange(xiaomiActivityWindowStart(win.evalDates[0]), endDate, userId)
      : Promise.resolve(undefined),
    db.getStandHoursByDateRange
      ? db.getStandHoursByDateRange(xiaomiActivityWindowStart(win.evalDates[0]), endDate, userId)
      : Promise.resolve(undefined),
    db.getCaloriesByDateRange(win.evalDates[0], endDate, userId),
    db.getWorkoutsByDateRange(win.workoutStart, endDate, userId),
    db.getSpO2SamplesWithTimestampsByDateRange
      ? db.getSpO2SamplesWithTimestampsByDateRange(win.spo2BatchStart, win.spo2BatchEnd, userId)
      : Promise.resolve(null),
    loadDayHrSummariesAsync(db, win, rawHr, endDate, userId, strengthRows),
  ]);
  const allWorkouts = dedupeWorkoutRows(rawAllWorkouts);
  const recoveryTunings = await db.getRecoveryTuningByDateRange?.(
    win.historyStart,
    endDate,
    userId,
  );
  const strengthSessions = await strengthRows;
  const sleepRatings = await db.getSleepRatingsByDateRange?.(win.historyStart, endDate, userId);
  const activityLabels = db.getActivityLabelsByDateRange
    ? await db.getActivityLabelsByDateRange(shiftIsoDate(win.evalDates[0], -1), endDate, userId)
    : [];

  const sleepByDate = groupSleepRowsByDate(sleepRows);
  const primaryEpisodeByDate = buildPrimaryOvernightMap(sleepByDate);

  const rawRangeWorkouts = allWorkouts.filter((w) => w.date >= win.dates[0] && w.date <= endDate);
  let overnightSpo2ByDate: Map<string, number[]>;
  let rangeWorkouts: WorkoutSummary[];

  if (batchedSpo2 != null) {
    ({ overnightSpo2ByDate, rangeWorkouts } = assembleTrendsSpo2FromBatch(
      batchedSpo2,
      win.spo2Dates,
      primaryEpisodeByDate,
      rawRangeWorkouts,
    ));
  } else {
    overnightSpo2ByDate = new Map<string, number[]>();
    const overnightSpo2Entries = await Promise.all(
      win.spo2Dates.map(async (d): Promise<[string, number[]] | null> => {
        const primaryEp = primaryEpisodeByDate.get(d);
        if (!primaryEp) return null;
        const epWin = getEpisodeWindow(primaryEp);
        const vals = await db.getSpO2SamplesByTimestampRange(epWin.startTime, epWin.endTime, userId);
        return [d, vals];
      }),
    );
    for (const entry of overnightSpo2Entries) {
      if (entry) overnightSpo2ByDate.set(entry[0], entry[1]);
    }
    rangeWorkouts = await Promise.all(
      rawRangeWorkouts.map(async (w) => {
        const windowVals = await db.getSpO2SamplesByTimestampRange(
          w.startTime - 1800,
          w.endTime + 1800,
          userId,
        );
        return summarizeWorkoutSpO2(w, windowVals);
      }),
    );
  }

  return computeTrends({
    clampedDays: win.clampedDays,
    timeZone,
    endDate,
    todayInTz: win.todayInTz,
    nowHourInTz: win.nowHourInTz,
    evalDates: win.evalDates,
    profile,
    sleepByDate,
    primaryEpisodeByDate,
    rhrMap,
    hrByDate,
    hrSummaries,
    spo2Map,
    overnightSpo2ByDate,
    stressByDate,
    stepsMap,
    hourlyStepsByDate,
    minuteStepsByDate,
    activeMinutesByDate,
    standHoursByDate,
    sleepRatings,
    recoveryTunings,
    strengthSessions,
    activityLabels,
    caloriesMap,
    allWorkouts,
    rangeWorkouts,
  });
}
