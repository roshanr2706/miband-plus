import { sleepRatingPoints } from './sleepRating.js';
import { spo2RecoveryPenalty, usualOvernightSpo2 } from './spo2.js';
import { medianSorted } from './stats.js';

export interface BaselineStats {
  mean: number;
  std: number;
  count: number;
}

export interface RecoveryInput {
  hrvMs: number | null;
  restingHrBpm: number | null;
  sleepScore: number | null;
  /** Median SpO2 (%) of the night. */
  spo2Avg?: number | null;
  /** Earlier nights' median SpO2, for the person's usual level (see `usualOvernightSpo2`). */
  baselineSpo2Values?: number[];
  baselineHrvValues: number[];
  baselineRhrValues: number[];
  /** When true (during active cross-timezone circadian adaptation), softens negative HRV/RHR Z-scores by 0.65x. */
  jetLagProtection?: boolean;
  /** Overnight breathing rate (breaths/min). Used only by the no-HRV formula. */
  breathRate?: number | null;
  /** Prior nights' breathing rates for the 60-day baseline. Used only by the no-HRV formula. */
  baselineBreathRates?: number[];
  /** Average heart rate of the main sleep (bpm). Used only by the no-HRV formula. */
  sleepHrBpm?: number | null;
  /** Prior nights' average sleeping heart rates for the 60-day baseline (no-HRV formula). */
  baselineSleepHrValues?: number[];
  /**
   * Weights to use in place of the shared ones, by component. A key that is left out (or is not a
   * number of 0 or more) keeps its shared weight; a key the formula in use does not have is ignored.
   */
  weights?: RecoveryWeights;
  /** Points to take off for sleep lost before last night (see `createCarryover`). */
  sleepLossPenalty?: number;
  /** How the user says they feel, 1 (awful) to 5 (great); null when they have not said. */
  sleepRating?: number | null;
  /** What was learned from earlier answers; left out until it has proved itself. */
  tuning?: { offset: number; lossScale: number } | null;
}

/** The parts a recovery score is made of. */
export type RecoveryComponentKey = 'hrv' | 'rhr' | 'sleepHr' | 'sleep' | 'breath';
export type RecoveryWeights = Partial<Record<RecoveryComponentKey, number>>;

/** Set on a recovery score that was carried from an earlier day because there was no sleep. */
export interface CarriedRecovery {
  fromDate: string;
  awakeHours: number;
}

export interface RecoveryResult {
  score: number | null;
  zone: 'green' | 'yellow' | 'red' | 'calibrating' | 'pending';
  /** A baseline used in the score is still short, or none is long enough to use yet. */
  calibrating: boolean;
  /**
   * Sub-scores, 0 to 100. Null when there was no reading tonight or its baseline is still too
   * short to judge it, and then the component is not in the score.
   */
  hrvComponent: number | null;
  rhrComponent: number | null;
  sleepComponent: number | null;
  hrvBaseline: BaselineStats | null;
  rhrBaseline: BaselineStats | null;
  hrvDeltaPct: number | null;
  rhrDeltaBpm: number | null;
  /**
   * The value `rhrDeltaBpm` compares with `rhrBaseline`: tonight's resting HR, or its average
   * sleeping HR while there are too few nights from the same source (see `createNightlyVitals`).
   */
  rhrBpm?: number | null;
  /** SDs above (+) or below (-) the usual HRV and resting HR, before any jet lag softening. */
  hrvZScore?: number | null;
  rhrZScore?: number | null;
  /** The share of the score each component got tonight; they add up to 1. */
  weights?: RecoveryWeights;
  spo2Penalty: number;
  /** Points taken off for sleep lost before last night, such as a night spent awake. */
  sleepLossPenalty?: number;
  /** Points added (or taken off, below 0) for how the user says they feel. */
  sleepRatingAdjustment?: number;
  /** The score before the answer and before anything learned; learning compares answers with this. */
  baseScore?: number | null;
  /** Points of `baseScore` taken off for lost sleep, or for the hours awake on a carried score. */
  lossPoints?: number;
  /** Points added (or taken off) by what was learned from earlier answers. */
  tuningAdjustment?: number;
  /** Set when there was no sleep: the score is an earlier day's, run down by the hours awake. */
  carried?: CarriedRecovery;
  notes: string[];
  /**
   * `hrv`: the band records overnight HRV (or the HRV baseline has data) and the original
   * formula applies. `no_hrv`: no HRV tonight and none in the baseline (for example a Xiaomi
   * Smart Band 10), so the no-HRV formula applies (see `calculateRecovery`).
   */
  mode?: 'hrv' | 'no_hrv';
  /** No-HRV formula only: breathing rate sub-score (lower than baseline = better). */
  breathComponent?: number | null;
  /** Mean of the breathing rate baseline (breaths/min), once it is long enough to use. */
  breathBaseline?: number | null;
  /** No-HRV formula only: average sleeping heart rate sub-score (lower than baseline = better). */
  sleepHrComponent?: number | null;
  /** No-HRV formula only: tonight's average sleeping heart rate (bpm). */
  sleepHrBpm?: number | null;
  /** Mean of the sleeping heart rate baseline (bpm), once it is long enough to use. */
  sleepHrBaseline?: number | null;
}

export function recoveryZoneForScore(score: number): 'green' | 'yellow' | 'red' {
  return score >= 67 ? 'green' : score >= 34 ? 'yellow' : 'red';
}

/**
 * HRV formula weights; they renormalize over what is available. App's own choice: no study gives
 * weights (Doherty 2025). HRV and resting HR count the same because studies disagree on which
 * says more (Altini and Plews 2021, Nuuttila 2024, Flatt 2018).
 */
export const HRV_RECOVERY_WEIGHTS = { hrv: 0.375, rhr: 0.375, sleep: 0.25 } as const;

/**
 * No-HRV formula weights; they renormalize over the components available that night. App's own
 * choice. Average sleeping HR is in because it followed training overload (Nuuttila 2024) and
 * alcohol (Pietilä 2018).
 */
export const NO_HRV_RECOVERY_WEIGHTS = {
  rhr: 0.3,
  sleepHr: 0.25,
  sleep: 0.3,
  breath: 0.15,
} as const;

/** Baselines this long or longer are Winsorized before the mean and SD are taken. */
const WINSOR_MIN_SAMPLES = 7;
/** Scales a median absolute deviation to a standard deviation for normally distributed data. */
const MAD_TO_SIGMA = 1.4826;
/** Values further than this many robust SDs from the median are pulled in to that limit. */
const WINSOR_SIGMAS = 3;

/**
 * Mean, sample standard deviation (never below `minStd`) and count of a baseline. Baselines of
 * at least `WINSOR_MIN_SAMPLES` values are first Winsorized at the median ± 3 robust SDs, so a
 * single fever or loose-strap night cannot widen the SD for weeks and hide real fatigue. A
 * single value gets `minStd` as its SD. Returns null for an empty list.
 */
export function computeStats(values: number[], minStd: number): BaselineStats | null {
  if (values.length === 0) return null;
  // Apply MAD Winsorization on >= 7-day baselines so a single fever or loose-strap artifact
  // night cannot inflate std for 60 days and mask genuine fatigue spikes.
  let sample = values;
  if (values.length >= WINSOR_MIN_SAMPLES) {
    const sorted = [...values].sort((a, b) => a - b);
    const med = medianSorted(sorted);
    const absDevs = sorted.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const mad = medianSorted(absDevs);
    const robustSigma = Math.max(minStd * 0.5, MAD_TO_SIGMA * mad);
    const halfSpan = WINSOR_SIGMAS * robustSigma;
    sample = values.map((v) => Math.max(med - halfSpan, Math.min(med + halfSpan, v)));
  }
  const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
  const variance =
    sample.length > 1
      ? sample.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (sample.length - 1)
      : minStd ** 2;
  return {
    mean,
    std: Math.max(minStd, Math.sqrt(variance)),
    count: values.length,
  };
}

/**
 * Maps a Z-score to a 5–100 recovery sub-score centered at 70 when at personal baseline:
 *   z = +2.0 -> 100, z = +1.5 -> 93, z = 0 -> 70, z = -1.5 -> 31, z = -2.5 -> 5.
 * Asymmetric negative slope ensures severe illness/fatigue reliably reaches the Red zone.
 */
/** Plausible overnight HRV (RMSSD, ms). Readings outside are sensor artifacts and are ignored. */
const HRV_VALID_MIN_MS = 5;
const HRV_VALID_MAX_MS = 300;
/** Plausible resting heart rate (bpm), the same physiological range used across the app. */
const RHR_VALID_MIN_BPM = 30;
const RHR_VALID_MAX_BPM = 130;
/** Plausible sleeping breathing rate (breaths/min). */
const BREATH_VALID_MIN = 6;
const BREATH_VALID_MAX = 40;

/**
 * Standard-deviation floors for each baseline. Without them a very steady person's baseline
 * would turn tiny night-to-night changes into large Z-scores.
 */
const MIN_STD_HRV_MS = 5;
const MIN_STD_LN_HRV = 0.12;
export const MIN_STD_RHR_BPM = 2.5;
/** Mean plus one SD of people's own night-to-night SDs, 0.51 + 0.20 (Miller 2020). */
const MIN_STD_BREATH = 0.7;

/**
 * Prior nights a baseline needs before tonight is compared with it. For over 80% of people a
 * usual resting HR was settled after seven nights (Alavi 2022).
 */
export const MIN_BASELINE_NIGHTS = 7;
/** Nights of history before the score stops being labelled as calibrating (app's own choice). */
export const CALIBRATION_NIGHTS = 14;
/** Sub-score for a value exactly at the personal baseline. */
const NEUTRAL_SUBSCORE = 70;
/** Factor that softens negative HRV and resting-HR Z-scores while adapting to a new time zone. */
const JET_LAG_NEGATIVE_Z_DAMPING = 0.65;

/** Sub-score of a reading one SD worse than usual. */
const ONE_SD_WORSE = NEUTRAL_SUBSCORE - 26;

const clampScore = (score: number) => Math.round(Math.max(1, Math.min(100, score)));

function zScoreToSubScore(z: number): number {
  const clamped = Math.max(-2.5, Math.min(2.0, z));
  const score = clamped >= 0 ? NEUTRAL_SUBSCORE + clamped * 15 : NEUTRAL_SUBSCORE + clamped * 26;
  return Math.round(Math.max(5, Math.min(100, score)));
}

const inRange = (min: number, max: number) => (v: number | null | undefined): v is number =>
  v != null && Number.isFinite(v) && v >= min && v <= max;
const isValidHrv = inRange(HRV_VALID_MIN_MS, HRV_VALID_MAX_MS);
const isValidRhr = inRange(RHR_VALID_MIN_BPM, RHR_VALID_MAX_BPM);
const isValidBreath = inRange(BREATH_VALID_MIN, BREATH_VALID_MAX);

const roundedBaseline = (mean: number, stats: BaselineStats): BaselineStats => ({
  mean: Math.round(mean * 10) / 10,
  std: Math.round(stats.std * 10) / 10,
  count: stats.count,
});

/** `shared` with every usable value of `custom` in its place; `shared` when nothing is left over 0. */
function resolveWeights(
  shared: RecoveryWeights,
  custom: RecoveryWeights | undefined,
  used: RecoveryComponentKey[],
): RecoveryWeights {
  const isWeight = inRange(0, Number.MAX_VALUE);
  const merged: RecoveryWeights = {};
  for (const key of used) merged[key] = isWeight(custom?.[key]) ? custom[key] : shared[key];
  return used.some((key) => (merged[key] ?? 0) > 0) ? merged : shared;
}

/**
 * Calculates daily Recovery (0–100) using rolling 60-day personal baselines
 * (`HRV_RECOVERY_WEIGHTS`):
 *   - Overnight ln(HRV) Z-score
 *   - Resting heart rate inverted Z-score
 *   - Sleep performance score
 *
 * Bands without HRV (no HRV tonight and none in the baseline) use the no-HRV formula instead
 * (`NO_HRV_RECOVERY_WEIGHTS`):
 *   - Resting heart rate inverted Z-score
 *   - Average sleeping heart rate inverted Z-score
 *   - Sleep performance score
 *   - Overnight breathing rate inverted Z-score. A rise often comes with illness.
 *
 * A component counts once it has a reading tonight and `MIN_BASELINE_NIGHTS` earlier nights to
 * compare it with. The others drop out and the remaining weights renormalize. While a new user has
 * no baseline that long, there is no score and the zone is `calibrating`. The same goes for a night
 * whose heart readings have nothing to be compared with, as after a change of band. Bands that send
 * HRV on some nights keep the HRV formula on every night.
 */
export function calculateRecovery(input: RecoveryInput): RecoveryResult {
  const notes: string[] = [];

  // HRV baseline in log-space (Plews / Buchheit lnRMSSD method)
  const validHrv = input.baselineHrvValues.filter(isValidHrv);
  const validRhr = input.baselineRhrValues.filter(isValidRhr);
  const rawHrvStats = computeStats(validHrv, MIN_STD_HRV_MS);
  const lnHrvStats = computeStats(
    validHrv.map((v) => Math.log(v)),
    MIN_STD_LN_HRV,
  );
  const rhrStats = computeStats(validRhr, MIN_STD_RHR_BPM);
  const hrvTonight = isValidHrv(input.hrvMs) ? input.hrvMs : null;
  const noHrvMode = hrvTonight == null && validHrv.length === 0;

  let jetLagDamped = false;
  /** Softens a worse-than-usual Z-score while adapting to a new time zone. */
  const damped = (z: number): number => {
    if (!input.jetLagProtection || z >= 0) return z;
    jetLagDamped = true;
    return z * JET_LAG_NEGATIVE_Z_DAMPING;
  };

  let hrvComponent: number | null = null;
  let hrvDeltaPct: number | null = null;
  let hrvZScore: number | null = null;
  if (hrvTonight == null) {
    notes.push('no_hrv');
  } else if (lnHrvStats && lnHrvStats.count >= MIN_BASELINE_NIGHTS) {
    // Compare delta against geometric baseline mean exp(mean(ln HRV)) so its sign always
    // matches the ln(HRV) Z-score (avoids Jensen's inequality sign contradiction).
    const geoMean = Math.exp(lnHrvStats.mean);
    hrvDeltaPct = Math.round(((hrvTonight - geoMean) / geoMean) * 100);
    hrvZScore = (Math.log(hrvTonight) - lnHrvStats.mean) / lnHrvStats.std;
    hrvComponent = zScoreToSubScore(damped(hrvZScore));
  }

  let rhrComponent: number | null = null;
  let rhrDeltaBpm: number | null = null;
  let rhrZScore: number | null = null;
  if (isValidRhr(input.restingHrBpm) && rhrStats && rhrStats.count >= MIN_BASELINE_NIGHTS) {
    rhrDeltaBpm = Math.round((input.restingHrBpm - rhrStats.mean) * 10) / 10;
    rhrZScore = (input.restingHrBpm - rhrStats.mean) / rhrStats.std;
    // Lower than baseline = better recovery (inverted Z-score)
    rhrComponent = zScoreToSubScore(damped(-rhrZScore));
  }

  let sleepHrComponent: number | null = null;
  let sleepHrBaseline: number | null = null;
  let breathComponent: number | null = null;
  let breathBaseline: number | null = null;
  if (noHrvMode) {
    const sleepHrStats = computeStats(
      (input.baselineSleepHrValues ?? []).filter(isValidRhr),
      MIN_STD_RHR_BPM,
    );
    if (sleepHrStats && sleepHrStats.count >= MIN_BASELINE_NIGHTS) {
      sleepHrBaseline = Math.round(sleepHrStats.mean * 10) / 10;
      if (isValidRhr(input.sleepHrBpm)) {
        const z = (sleepHrStats.mean - input.sleepHrBpm) / sleepHrStats.std;
        sleepHrComponent = zScoreToSubScore(damped(z));
      }
    }
    const breathStats = computeStats(
      (input.baselineBreathRates ?? []).filter(isValidBreath),
      MIN_STD_BREATH,
    );
    if (breathStats && breathStats.count >= MIN_BASELINE_NIGHTS) {
      breathBaseline = Math.round(breathStats.mean * 10) / 10;
      if (isValidBreath(input.breathRate)) {
        breathComponent = zScoreToSubScore((breathStats.mean - input.breathRate) / breathStats.std);
      }
    }
  }
  if (jetLagDamped) notes.push('jet_lag_protected');

  const sleepComponent =
    input.sleepScore != null && Number.isFinite(input.sleepScore) ? input.sleepScore : null;

  const scores: Record<RecoveryComponentKey, number | null> = {
    hrv: hrvComponent,
    rhr: rhrComponent,
    sleepHr: sleepHrComponent,
    sleep: sleepComponent,
    breath: breathComponent,
  };
  const used = (Object.keys(scores) as RecoveryComponentKey[]).filter((key) => scores[key] != null);
  const baselineNights: RecoveryWeights = {
    hrv: validHrv.length,
    rhr: validRhr.length,
    sleepHr: (input.baselineSleepHrValues ?? []).filter(isValidRhr).length,
    breath: (input.baselineBreathRates ?? []).filter(isValidBreath).length,
  };
  const comparedKeys = used.filter((key) => key !== 'sleep');
  const hasHeartReading = hrvTonight != null || isValidRhr(input.restingHrBpm);
  const hasLongBaseline = Object.values(baselineNights).some((n) => n >= MIN_BASELINE_NIGHTS);
  // The band does read the body, tonight or before, but no baseline is long enough yet to judge it.
  // Sleep alone must not stand in for a heart reading, however long the other baselines are.
  const nothingToCompare =
    comparedKeys.length === 0 &&
    (hasHeartReading
      ? !hasLongBaseline || sleepComponent != null
      : !hasLongBaseline && Object.values(baselineNights).some((n) => n > 0));
  const calibrating =
    nothingToCompare ||
    comparedKeys.some((key) => (baselineNights[key] ?? 0) < CALIBRATION_NIGHTS);

  const result = {
    calibrating,
    hrvComponent,
    rhrComponent,
    sleepComponent,
    hrvBaseline:
      rawHrvStats && lnHrvStats ? roundedBaseline(Math.exp(lnHrvStats.mean), rawHrvStats) : null,
    rhrBaseline: rhrStats ? roundedBaseline(rhrStats.mean, rhrStats) : null,
    hrvDeltaPct,
    rhrDeltaBpm,
    rhrBpm: rhrComponent != null ? input.restingHrBpm : null,
    hrvZScore,
    rhrZScore,
    notes,
    mode: (noHrvMode ? 'no_hrv' : 'hrv') as 'hrv' | 'no_hrv',
    breathComponent,
    breathBaseline,
    sleepHrBpm: noHrvMode && isValidRhr(input.sleepHrBpm) ? input.sleepHrBpm : null,
    sleepHrComponent,
    sleepHrBaseline,
  };

  if (nothingToCompare) {
    return { ...result, score: null, zone: 'calibrating', spo2Penalty: 0, weights: {} };
  }
  if (used.length === 0) {
    notes.push('awaiting_sleep');
    return { ...result, score: null, zone: 'pending', spo2Penalty: 0, weights: {} };
  }

  const base = resolveWeights(
    noHrvMode ? NO_HRV_RECOVERY_WEIGHTS : HRV_RECOVERY_WEIGHTS,
    input.weights,
    used,
  );
  const totalWeight = used.reduce((sum, key) => sum + (base[key] ?? 0), 0);
  const weights: RecoveryWeights = {};
  for (const key of used) weights[key] = (base[key] ?? 0) / totalWeight;
  let score = used.reduce((sum, key) => sum + (scores[key] ?? 0) * (weights[key] ?? 0), 0);

  const spo2Penalty = spo2RecoveryPenalty(
    input.spo2Avg,
    usualOvernightSpo2(input.baselineSpo2Values ?? []),
  );
  if (spo2Penalty > 0) {
    score -= spo2Penalty;
    notes.push('low_spo2');
  }
  const sleepLossPenalty = Math.max(0, input.sleepLossPenalty ?? 0);
  if (sleepLossPenalty > 0) {
    score -= sleepLossPenalty;
    notes.push('sleep_loss');
  }
  const baseScore = clampScore(score);
  // A learned bonus is held back when this night already shows something wrong.
  const troubled =
    sleepLossPenalty > 0 ||
    spo2Penalty > 0 ||
    (rhrComponent != null && rhrComponent < ONE_SD_WORSE) ||
    (hrvComponent != null && hrvComponent < ONE_SD_WORSE) ||
    (sleepHrComponent != null && sleepHrComponent < ONE_SD_WORSE) ||
    (breathComponent != null && breathComponent < ONE_SD_WORSE);
  let tuningAdjustment = 0;
  if (input.tuning) {
    const { offset, lossScale } = input.tuning;
    tuningAdjustment = Math.round(
      (offset > 0 && troubled ? 0 : offset) - (lossScale - 1) * sleepLossPenalty,
    );
    score += tuningAdjustment;
  }
  const sleepRatingAdjustment = sleepRatingPoints(input.sleepRating, sleepLossPenalty);
  score += sleepRatingAdjustment;

  const finalScore = clampScore(score);
  return {
    ...result,
    score: finalScore,
    zone: recoveryZoneForScore(finalScore),
    weights,
    spo2Penalty,
    sleepLossPenalty,
    sleepRatingAdjustment,
    baseScore,
    lossPoints: sleepLossPenalty,
    tuningAdjustment,
  };
}

export type HrvTrendStatus =
  | 'balanced'
  | 'unbalanced_low'
  | 'low'
  | 'unbalanced_high'
  | 'calibrating';

export interface HrvStatusResult {
  status: HrvTrendStatus;
  /** 7-day rolling geometric mean of overnight HRV (ms). */
  rolling7dGeoMean: number | null;
  /** 60-day personal geometric baseline mean of overnight HRV (ms, MAD-Winsorized). */
  baselineGeoMean: number | null;
  /** Standardized Z-score of 7d mean ln(HRV) against 60d personal ln(HRV) baseline. */
  zScore: number | null;
  /** Signed percentage difference of 7d geometric mean vs. 60d baseline. */
  deltaPct: number | null;
  recent7dCount: number;
  baselineCount: number;
  /** Lower bound of personal balanced corridor in ms (-0.5 SD SWC in ln space). */
  balancedLowMs: number | null;
  /** Upper bound of personal balanced corridor in ms (+1.0 SD in ln space). */
  balancedHighMs: number | null;
}

/**
 * Computes 7-day rolling overnight HRV adaptation status against the personal 60-day
 * ln(rMSSD) baseline using Plews / Laursen / Buchheit Smallest Worthwhile Change (SWC = 0.5 SD):
 *   - `balanced`:        -0.5 <= z <= +1.0 (absorbs positive fitness gains without false alerts)
 *   - `unbalanced_low`:  -1.0 <= z < -0.5  (mild downward autonomic trend)
 *   - `low`:             z < -1.0          (pronounced autonomic suppression)
 *   - `unbalanced_high`: z > +1.0          (markedly elevated; monitor for parasympathetic saturation)
 *   - `calibrating`:     fewer than 3 valid nights in the 7d window or < 14 nights in 60d baseline.
 */
export function calculateHrvStatus(
  recent7dHrvValues: number[],
  baseline60dHrvValues: number[],
): HrvStatusResult {
  const valid7d = recent7dHrvValues.filter((v) => Number.isFinite(v) && v >= 5 && v <= 300);
  const valid60d = baseline60dHrvValues.filter((v) => Number.isFinite(v) && v >= 5 && v <= 300);

  const ln7dMean =
    valid7d.length > 0
      ? valid7d.reduce((sum, v) => sum + Math.log(v), 0) / valid7d.length
      : null;
  const rolling7dGeoMean = ln7dMean != null ? Math.round(Math.exp(ln7dMean) * 10) / 10 : null;

  const lnBaseStats =
    valid60d.length > 0
      ? computeStats(
          valid60d.map((v) => Math.log(v)),
          0.12,
        )
      : null;
  const baselineGeoMean = lnBaseStats ? Math.round(Math.exp(lnBaseStats.mean) * 10) / 10 : null;

  if (valid7d.length < 3 || valid60d.length < 14 || ln7dMean == null || !lnBaseStats) {
    return {
      status: 'calibrating',
      rolling7dGeoMean,
      baselineGeoMean,
      zScore: null,
      deltaPct: null,
      recent7dCount: valid7d.length,
      baselineCount: valid60d.length,
      balancedLowMs: null,
      balancedHighMs: null,
    };
  }

  const z = (ln7dMean - lnBaseStats.mean) / lnBaseStats.std;
  const exp7d = Math.exp(ln7dMean);
  const expBase = Math.exp(lnBaseStats.mean);
  const deltaPct = Math.round(((exp7d - expBase) / expBase) * 100);
  const balancedLowMs = Math.round(Math.exp(lnBaseStats.mean - 0.5 * lnBaseStats.std) * 10) / 10;
  const balancedHighMs = Math.round(Math.exp(lnBaseStats.mean + 1.0 * lnBaseStats.std) * 10) / 10;

  let status: HrvTrendStatus;
  if (z < -1.0) status = 'low';
  else if (z < -0.5) status = 'unbalanced_low';
  else if (z > 1.0) status = 'unbalanced_high';
  else status = 'balanced';

  return {
    status,
    rolling7dGeoMean,
    baselineGeoMean,
    zScore: Math.round(z * 100) / 100,
    deltaPct,
    recent7dCount: valid7d.length,
    baselineCount: valid60d.length,
    balancedLowMs,
    balancedHighMs,
  };
}
