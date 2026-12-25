import { sleepRatingPoints } from './sleepRating.js';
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
  spo2Avg?: number | null;
  baselineHrvValues: number[];
  baselineRhrValues: number[];
  /** When true (during active cross-timezone circadian adaptation), softens negative HRV/RHR Z-scores by 0.65x. */
  jetLagProtection?: boolean;
  /** Overnight breathing rate (breaths/min). Used only by the no-HRV formula. */
  breathRate?: number | null;
  /** Prior nights' breathing rates for the 60-day baseline. Used only by the no-HRV formula. */
  baselineBreathRates?: number[];
  /**
   * Where the night's heart-rate low point fell, as % of the sleep span (0 = falling asleep,
   * 100 = waking; see `calculateOvernightHrDip`). Used only by the no-HRV formula.
   */
  hrDipPct?: number | null;
  /** Points to take off for sleep lost before last night (see `createCarryover`). */
  sleepLossPenalty?: number;
  /** How the user says they feel, 1 (awful) to 5 (great); null when they have not said. */
  sleepRating?: number | null;
  /** What was learned from earlier answers; left out until it has proved itself. */
  tuning?: { offset: number; lossScale: number } | null;
}

/** Set on a recovery score that was carried from an earlier day because there was no sleep. */
export interface CarriedRecovery {
  fromDate: string;
  awakeHours: number;
}

export interface RecoveryResult {
  score: number | null;
  zone: 'green' | 'yellow' | 'red' | 'calibrating' | 'pending';
  calibrating: boolean;
  hrvComponent: number | null;
  rhrComponent: number | null;
  sleepComponent: number | null;
  hrvBaseline: BaselineStats | null;
  rhrBaseline: BaselineStats | null;
  hrvDeltaPct: number | null;
  rhrDeltaBpm: number | null;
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
  /** No-HRV formula only: heart-rate low point timing sub-score (earlier = better). */
  hrDipComponent?: number | null;
  /** Mean of the breathing rate baseline (breaths/min), when it has at least 3 nights. */
  breathBaseline?: number | null;
}

export function recoveryZoneForScore(score: number): 'green' | 'yellow' | 'red' {
  return score >= 67 ? 'green' : score >= 34 ? 'yellow' : 'red';
}

/** HRV formula weights (Plews / Buchheit lnRMSSD approach); they renormalize over what is available. */
export const HRV_RECOVERY_WEIGHTS = { hrv: 0.45, rhr: 0.3, sleep: 0.25 } as const;

/** No-HRV formula weights; they renormalize over the components available that night. */
export const NO_HRV_RECOVERY_WEIGHTS = { rhr: 0.45, sleep: 0.3, breath: 0.15, hrDip: 0.1 } as const;

/**
 * Sub-score for the timing of the overnight heart-rate low point. An early low point is the
 * usual sign of a restful night; a late one often follows late meals, alcohol or evening
 * training. 85 when it falls within the first 40% of the night, then 0.75 points lower per
 * percentage point later, down to 40 at the very end (50% = 78, 75% = 59).
 *
 * A fixed scale is used rather than a personal baseline because a baseline would need every
 * night's heart rate for the past 60 days, which Today and Trends do not load.
 */
export function hrDipTimingSubScore(hrDipPct: number): number {
  const pct = Math.max(0, Math.min(100, hrDipPct));
  return Math.round(Math.max(40, Math.min(85, 85 - Math.max(0, pct - 40) * 0.75)));
}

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
 * would turn tiny night-to-night changes into large Z-scores. The breathing floor matches
 * `evaluateBreathStatus`.
 */
const MIN_STD_HRV_MS = 5;
const MIN_STD_LN_HRV = 0.12;
const MIN_STD_RHR_BPM = 2.5;
const MIN_STD_BREATH = 1.0;

/** Prior nights a baseline needs before Z-scores apply; until then the component is neutral. */
const MIN_BASELINE_NIGHTS = 3;
/** Nights of history before the score stops being labelled as calibrating. */
const CALIBRATION_NIGHTS = 7;
/** Sub-score for a value exactly at the personal baseline (and for a baseline still too short). */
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

/**
 * Calculates daily Recovery (0–100) using rolling 60-day personal baselines:
 *   - Overnight ln(HRV) Z-score (weight 45%)
 *   - Resting Heart Rate inverted Z-score (weight 30%)
 *   - Sleep performance score (weight 25%)
 *
 * Gracefully renormalizes weights when HRV or RHR is absent for a given day.
 *
 * Bands without HRV (no HRV tonight and none in the baseline) use the no-HRV formula instead,
 * `NO_HRV_RECOVERY_WEIGHTS`:
 *   - Resting HR inverted Z-score (45%)
 *   - Sleep performance score (30%)
 *   - Overnight breathing rate inverted Z-score vs. its 60-day baseline (15%; needs >= 3 prior
 *     nights, SD floor 1.0 br/min as in `evaluateBreathStatus`). A rise in breathing rate often
 *     comes before illness.
 *   - Heart-rate low point timing (10%, `hrDipTimingSubScore`).
 * Missing components drop out and the remaining weights renormalize. Bands that send HRV on
 * some nights keep the original formula on every night.
 */
export function calculateRecovery(input: RecoveryInput): RecoveryResult {
  const notes: string[] = [];

  // HRV baseline in log-space (Plews / Buchheit lnRMSSD method)
  const validHrv = input.baselineHrvValues.filter(
    (v) => Number.isFinite(v) && v >= HRV_VALID_MIN_MS && v <= HRV_VALID_MAX_MS,
  );
  const validRhr = input.baselineRhrValues.filter(
    (v) => Number.isFinite(v) && v >= RHR_VALID_MIN_BPM && v <= RHR_VALID_MAX_BPM,
  );

  const rawHrvStats = computeStats(validHrv, MIN_STD_HRV_MS);
  const lnHrvStats = computeStats(
    validHrv.map((v) => Math.log(v)),
    MIN_STD_LN_HRV,
  );
  const rhrStats = computeStats(validRhr, MIN_STD_RHR_BPM);

  let hrvComponent: number | null = null;
  let hrvDeltaPct: number | null = null;
  let jetLagDamped = false;
  if (
    input.hrvMs != null &&
    Number.isFinite(input.hrvMs) &&
    input.hrvMs >= HRV_VALID_MIN_MS &&
    input.hrvMs <= HRV_VALID_MAX_MS
  ) {
    if (lnHrvStats && rawHrvStats) {
      // Compare delta against geometric baseline mean exp(mean(ln HRV)) so its sign always
      // matches the ln(HRV) Z-score (avoids Jensen's inequality sign contradiction).
      const geoMean = Math.exp(lnHrvStats.mean);
      hrvDeltaPct = Math.round(((input.hrvMs - geoMean) / geoMean) * 100);
      if (validHrv.length >= MIN_BASELINE_NIGHTS) {
        const rawZ = (Math.log(input.hrvMs) - lnHrvStats.mean) / lnHrvStats.std;
        const z = input.jetLagProtection && rawZ < 0 ? rawZ * JET_LAG_NEGATIVE_Z_DAMPING : rawZ;
        if (input.jetLagProtection && rawZ < 0) jetLagDamped = true;
        hrvComponent = zScoreToSubScore(z);
      } else {
        // One or two prior nights are too few to judge a deviation, so stay neutral rather than
        // swing the score on a baseline that is mostly noise.
        hrvComponent = NEUTRAL_SUBSCORE;
      }
    } else {
      // No baseline yet (first night with HRV).
      hrvComponent = NEUTRAL_SUBSCORE;
    }
  } else {
    notes.push('no_hrv');
  }

  let rhrComponent: number | null = null;
  let rhrDeltaBpm: number | null = null;
  if (
    input.restingHrBpm != null &&
    Number.isFinite(input.restingHrBpm) &&
    input.restingHrBpm >= RHR_VALID_MIN_BPM &&
    input.restingHrBpm <= RHR_VALID_MAX_BPM
  ) {
    if (rhrStats) {
      rhrDeltaBpm = Math.round((input.restingHrBpm - rhrStats.mean) * 10) / 10;
      if (validRhr.length >= MIN_BASELINE_NIGHTS) {
        // Lower RHR than baseline = better recovery (inverted Z-score)
        const rawZ = (rhrStats.mean - input.restingHrBpm) / rhrStats.std;
        const z = input.jetLagProtection && rawZ < 0 ? rawZ * JET_LAG_NEGATIVE_Z_DAMPING : rawZ;
        if (input.jetLagProtection && rawZ < 0) jetLagDamped = true;
        rhrComponent = zScoreToSubScore(z);
      } else {
        rhrComponent = NEUTRAL_SUBSCORE;
      }
    } else {
      rhrComponent = NEUTRAL_SUBSCORE;
    }
  }

  if (jetLagDamped) {
    notes.push('jet_lag_protected');
  }

  const sleepComponent =
    input.sleepScore != null && Number.isFinite(input.sleepScore) ? input.sleepScore : null;

  // Calibrating whenever an active baseline-driven component has < 7 days of personal history.
  const calibrating =
    (hrvComponent != null && validHrv.length < CALIBRATION_NIGHTS) ||
    (rhrComponent != null && validRhr.length < CALIBRATION_NIGHTS);

  // Weighted combination with dynamic renormalization.
  // When one physiological baseline is established (>= 3d) and the other is still unestablished
  // (< 3d, e.g. upgrading from a non-HRV band to an HRV band), omit the placeholder 70 from the
  // weighted average so it cannot dilute an established illness/fatigue signal by 45%.
  const hrvEstablished = hrvComponent != null && validHrv.length >= MIN_BASELINE_NIGHTS;
  const rhrEstablished = rhrComponent != null && validRhr.length >= MIN_BASELINE_NIGHTS;
  const includeHrvWeight = hrvComponent != null && (hrvEstablished || !rhrEstablished);
  const includeRhrWeight = rhrComponent != null && (rhrEstablished || !hrvEstablished);
  const noHrvMode = hrvComponent == null && validHrv.length === 0;
  let breathComponent: number | null = null;
  let hrDipComponent: number | null = null;
  let breathBaseline: number | null = null;
  if (noHrvMode) {
    const validBreath = (input.baselineBreathRates ?? []).filter(
      (v) => Number.isFinite(v) && v >= BREATH_VALID_MIN && v <= BREATH_VALID_MAX,
    );
    const breathStats =
      validBreath.length >= MIN_BASELINE_NIGHTS ? computeStats(validBreath, MIN_STD_BREATH) : null;
    breathBaseline = breathStats ? Math.round(breathStats.mean * 10) / 10 : null;
    if (
      breathStats &&
      input.breathRate != null &&
      Number.isFinite(input.breathRate) &&
      input.breathRate >= BREATH_VALID_MIN &&
      input.breathRate <= BREATH_VALID_MAX
    ) {
      // Lower breathing rate than baseline = better (inverted Z-score), same mapping as RHR.
      breathComponent = zScoreToSubScore((breathStats.mean - input.breathRate) / breathStats.std);
    }
    if (input.hrDipPct != null && Number.isFinite(input.hrDipPct)) {
      hrDipComponent = hrDipTimingSubScore(input.hrDipPct);
    }
  }

  const weighted: Array<{ score: number; weight: number }> = [];
  if (noHrvMode) {
    const w = NO_HRV_RECOVERY_WEIGHTS;
    if (rhrComponent != null) weighted.push({ score: rhrComponent, weight: w.rhr });
    if (sleepComponent != null) weighted.push({ score: sleepComponent, weight: w.sleep });
    if (breathComponent != null) weighted.push({ score: breathComponent, weight: w.breath });
    if (hrDipComponent != null) weighted.push({ score: hrDipComponent, weight: w.hrDip });
  } else {
    const w = HRV_RECOVERY_WEIGHTS;
    if (includeHrvWeight && hrvComponent != null) weighted.push({ score: hrvComponent, weight: w.hrv });
    if (includeRhrWeight && rhrComponent != null) weighted.push({ score: rhrComponent, weight: w.rhr });
    if (sleepComponent != null) weighted.push({ score: sleepComponent, weight: w.sleep });
  }
  const modeFields = {
    mode: (noHrvMode ? 'no_hrv' : 'hrv') as 'hrv' | 'no_hrv',
    breathComponent,
    hrDipComponent,
    breathBaseline,
  };

  if (weighted.length === 0) {
    notes.push('awaiting_sleep');
    return {
      score: null,
      zone: 'pending',
      calibrating,
      hrvComponent,
      rhrComponent,
      sleepComponent,
      hrvBaseline: rawHrvStats && lnHrvStats
        ? {
            mean: Math.round(Math.exp(lnHrvStats.mean) * 10) / 10,
            std: Math.round(rawHrvStats.std * 10) / 10,
            count: rawHrvStats.count,
          }
        : null,
      rhrBaseline: rhrStats
        ? {
            mean: Math.round(rhrStats.mean * 10) / 10,
            std: Math.round(rhrStats.std * 10) / 10,
            count: rhrStats.count,
          }
        : null,
      hrvDeltaPct,
      rhrDeltaBpm,
      spo2Penalty: 0,
      notes,
      ...modeFields,
    };
  }

  const totalWeight = weighted.reduce((acc, w) => acc + w.weight, 0);
  let score = weighted.reduce((acc, w) => acc + w.score * (w.weight / totalWeight), 0);

  // Subtle penalty if overnight SpO2 drops abnormally (< 94%)
  let spo2Penalty = 0;
  if (input.spo2Avg != null && input.spo2Avg > 0 && input.spo2Avg < 94) {
    spo2Penalty = Math.min(15, Math.round((94 - input.spo2Avg) * 5));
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
  const hasBaselineComponent = hrvComponent != null || rhrComponent != null;
  const allBaselineUnestablished =
    hasBaselineComponent &&
    (hrvComponent == null || validHrv.length < 3) &&
    (rhrComponent == null || validRhr.length < 3);
  const zone: RecoveryResult['zone'] = allBaselineUnestablished
    ? 'calibrating'
    : recoveryZoneForScore(finalScore);

  return {
    score: finalScore,
    zone,
    calibrating,
    hrvComponent,
    rhrComponent,
    sleepComponent,
    hrvBaseline: rawHrvStats && lnHrvStats
      ? {
          mean: Math.round(Math.exp(lnHrvStats.mean) * 10) / 10,
          std: Math.round(rawHrvStats.std * 10) / 10,
          count: rawHrvStats.count,
        }
      : null,
    rhrBaseline: rhrStats
      ? {
          mean: Math.round(rhrStats.mean * 10) / 10,
          std: Math.round(rhrStats.std * 10) / 10,
          count: rhrStats.count,
        }
      : null,
    hrvDeltaPct,
    rhrDeltaBpm,
    spo2Penalty,
    sleepLossPenalty,
    sleepRatingAdjustment,
    baseScore,
    lossPoints: sleepLossPenalty,
    tuningAdjustment,
    notes,
    ...modeFields,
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
