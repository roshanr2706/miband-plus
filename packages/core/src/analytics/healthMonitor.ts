import { checkBreathRate, isValidBreathRate } from './breathing.js';
import { computeStats, MIN_BASELINE_NIGHTS } from './recovery.js';
import { isValidSpo2, SPO2_LOW_FOR_ANYONE, spo2DropSeverity, usualOvernightSpo2 } from './spo2.js';
import { round1, round2 } from './stats.js';

export type HealthSignalKey = 'rhr' | 'hrv' | 'spo2' | 'breath_rate';
export type HealthSignalSeverity = 'normal' | 'elevated' | 'alert' | 'no_data';
export type HealthMonitorStatus = 'normal' | 'watch' | 'alert' | 'calibrating';
export type HealthMonitorReasonCode =
  | 'rhr_hrv_strain'
  | 'low_spo2'
  | 'spo2_under_90'
  | 'rhr_spike'
  | 'hrv_drop'
  | 'breath_rate_elevated';

export interface HealthMonitorSignal {
  key: HealthSignalKey;
  severity: HealthSignalSeverity;
  value: number | null;
  /** Baseline mean; for SpO2 the person's usual level (a median). */
  baselineMean: number | null;
  zScore: number | null;
  /** Signed delta vs. baseline (bpm for RHR, % for HRV, % pts for SpO2, br/min for breath_rate). */
  delta: number | null;
}

export interface HealthMonitorInput {
  hrvMs: number | null;
  restingHrBpm: number | null;
  /** Outlier-resistant overnight SpO2 median (requires >= 3 overnight samples). */
  overnightSpo2Median?: number | null;
  breathRate?: number | null;
  baselineHrvValues: number[];
  baselineRhrValues: number[];
  baselineSpo2Values?: number[];
  baselineBreathRateValues?: number[];
  /** When true (active cross-timezone adaptation), suppresses marginal RHR/HRV-only `watch` alerts while keeping all `alert` & SpO2/breath alerts. */
  jetLagProtection?: boolean;
  /** The last recorded night before this one, for the two-night rule. */
  previousNight?: HealthMonitorResult | null;
}

export interface HealthMonitorResult {
  status: HealthMonitorStatus;
  flaggedCount: number;
  signals: HealthMonitorSignal[];
  reasonCodes: HealthMonitorReasonCode[];
  /** True when physiological anomalies are strong enough to recommend resting/capping daily strain. */
  recommendRest: boolean;
}

/** A resting HR rise (bpm) that alerts on the first night; the median rise in Mishra 2020. */
const RHR_RISE_ALERT_AT_ONCE_BPM = 7;

/** That night something had moved from the usual. A level that is always under 90% has not. */
const wasUnusual = (night: HealthMonitorResult | null | undefined): boolean =>
  night != null &&
  (night.status === 'watch' || night.status === 'alert') &&
  night.reasonCodes.some((code) => code !== 'spo2_under_90');

/**
 * Compares the night's resting HR, ln(HRV), SpO2 and breathing rate with the person's own usual
 * over the last 60 days. It says how unusual the night was, not why: hard training, alcohol, heat,
 * travel, stress and illness all look alike here.
 *
 * Deviations are judged from `MIN_BASELINE_NIGHTS` nights on. `alert` needs two recorded nights in
 * a row (Alavi 2022 also waited for two), or one with a large resting HR rise and a second signal.
 */
export function calculateHealthMonitor(input: HealthMonitorInput): HealthMonitorResult {
  const validRhr = input.baselineRhrValues.filter(
    (v) => Number.isFinite(v) && v >= 30 && v <= 130,
  );
  const validHrv = input.baselineHrvValues.filter(
    (v) => Number.isFinite(v) && v >= 5 && v <= 300,
  );

  // 1. Resting Heart Rate signal
  const rhrSignal: HealthMonitorSignal = {
    key: 'rhr',
    severity: 'no_data',
    value: null,
    baselineMean: null,
    zScore: null,
    delta: null,
  };
  let rhrCalibrated = false;
  if (
    input.restingHrBpm != null &&
    Number.isFinite(input.restingHrBpm) &&
    input.restingHrBpm >= 30 &&
    input.restingHrBpm <= 130
  ) {
    rhrSignal.value = round1(input.restingHrBpm);
    if (validRhr.length >= MIN_BASELINE_NIGHTS) {
      const stats = computeStats(validRhr, 2.5);
      if (stats) {
        rhrCalibrated = true;
        const delta = round1(input.restingHrBpm - stats.mean);
        const z = (input.restingHrBpm - stats.mean) / stats.std;
        rhrSignal.baselineMean = round1(stats.mean);
        rhrSignal.delta = delta;
        rhrSignal.zScore = round2(z);
        if (z >= 2.0 && delta >= 4.0) {
          rhrSignal.severity = 'alert';
        } else if (z >= 1.5 && delta >= 3.0) {
          rhrSignal.severity = 'elevated';
        } else {
          rhrSignal.severity = 'normal';
        }
      }
    }
  }

  // 2. Overnight ln(HRV) signal
  const hrvSignal: HealthMonitorSignal = {
    key: 'hrv',
    severity: 'no_data',
    value: null,
    baselineMean: null,
    zScore: null,
    delta: null,
  };
  let hrvCalibrated = false;
  if (
    input.hrvMs != null &&
    Number.isFinite(input.hrvMs) &&
    input.hrvMs >= 5 &&
    input.hrvMs <= 300
  ) {
    hrvSignal.value = round1(input.hrvMs);
    if (validHrv.length >= MIN_BASELINE_NIGHTS) {
      const lnStats = computeStats(
        validHrv.map((v) => Math.log(v)),
        0.12,
      );
      if (lnStats) {
        hrvCalibrated = true;
        const geoMean = Math.exp(lnStats.mean);
        const deltaPct = Math.round(((input.hrvMs - geoMean) / geoMean) * 100);
        const z = (Math.log(input.hrvMs) - lnStats.mean) / lnStats.std;
        hrvSignal.baselineMean = round1(geoMean);
        hrvSignal.delta = deltaPct;
        hrvSignal.zScore = round2(z);
        if (z <= -1.5) {
          hrvSignal.severity = 'alert';
        } else if (z <= -1.0) {
          hrvSignal.severity = 'elevated';
        } else {
          hrvSignal.severity = 'normal';
        }
      }
    }
  }

  // 3. Overnight SpO2 median signal, judged against the person's own usual level
  const spo2Signal: HealthMonitorSignal = {
    key: 'spo2',
    severity: 'no_data',
    value: null,
    baselineMean: null,
    zScore: null,
    delta: null,
  };
  let spo2Evaluated = false;
  let spo2Under90 = false;
  let spo2Dropped = false;
  if (isValidSpo2(input.overnightSpo2Median)) {
    const val = round1(input.overnightSpo2Median);
    const usual = usualOvernightSpo2(input.baselineSpo2Values ?? []);
    const drop = spo2DropSeverity(val, usual);
    spo2Under90 = val < SPO2_LOW_FOR_ANYONE;
    spo2Dropped = drop !== 'normal';
    spo2Evaluated = usual != null || spo2Under90;
    spo2Signal.value = val;
    spo2Signal.baselineMean = usual;
    spo2Signal.delta = usual != null ? round1(val - usual) : null;
    if (spo2Evaluated) {
      spo2Signal.severity = drop === 'normal' && spo2Under90 ? 'elevated' : drop;
    }
  }

  // 4. Overnight Respiratory Rate signal (when reported by band)
  const breathSignal: HealthMonitorSignal = {
    key: 'breath_rate',
    severity: 'no_data',
    value: null,
    baselineMean: null,
    zScore: null,
    delta: null,
  };
  let breathEvaluated = false;
  if (isValidBreathRate(input.breathRate)) {
    breathEvaluated = true;
    const check = checkBreathRate(input.breathRate, input.baselineBreathRateValues ?? []);
    breathSignal.value = round1(input.breathRate);
    breathSignal.baselineMean = check.usual;
    breathSignal.delta = check.delta;
    breathSignal.zScore = check.zScore;
    breathSignal.severity =
      check.level === 'high' ? 'alert' : check.level === 'elevated' ? 'elevated' : 'normal';
  }

  const signals: HealthMonitorSignal[] = [rhrSignal, hrvSignal, spo2Signal, breathSignal];
  const flaggedSignals = signals.filter(
    (s) => s.severity === 'alert' || s.severity === 'elevated',
  );
  // A steady level under 90 is shown, but only a drop from the usual says tonight is different.
  const unusualCount = flaggedSignals.length - (spo2Under90 && !spo2Dropped ? 1 : 0);
  const alertSignals = signals.filter((s) => s.severity === 'alert');

  const rhrAlert = rhrSignal.severity === 'alert';
  const hrvAlert = hrvSignal.severity === 'alert';
  const spo2Alert = spo2Signal.severity === 'alert';
  const breathAlert = breathSignal.severity === 'alert';

  const rhrFlagged = rhrAlert || rhrSignal.severity === 'elevated';
  const hrvFlagged = hrvAlert || hrvSignal.severity === 'elevated';

  const reasonCodes: HealthMonitorReasonCode[] = [];
  if (rhrFlagged && hrvFlagged) {
    reasonCodes.push('rhr_hrv_strain');
  } else {
    if (rhrAlert) reasonCodes.push('rhr_spike');
    if (hrvAlert) reasonCodes.push('hrv_drop');
  }
  if (spo2Alert) reasonCodes.push('low_spo2');
  if (spo2Under90) reasonCodes.push('spo2_under_90');
  if (breathAlert) reasonCodes.push('breath_rate_elevated');

  const isVeryUnusual =
    (rhrAlert && hrvAlert) ||
    spo2Alert ||
    alertSignals.length >= 2 ||
    (rhrSignal.zScore != null && rhrSignal.zScore >= 2.5 && unusualCount >= 2);
  const alertsAtOnce = (rhrSignal.delta ?? 0) >= RHR_RISE_ALERT_AT_ONCE_BPM && unusualCount >= 2;
  const isAlert = isVeryUnusual && (alertsAtOnce || wasUnusual(input.previousNight));

  const isUnusual = input.jetLagProtection
    ? breathAlert ||
      (rhrSignal.zScore != null && rhrSignal.zScore >= 2.5 && (rhrSignal.delta ?? 0) >= 6.0) ||
      (hrvSignal.zScore != null && hrvSignal.zScore <= -2.5) ||
      (rhrAlert && hrvFlagged) ||
      (hrvAlert && rhrFlagged)
    : (rhrFlagged && hrvFlagged) ||
      rhrAlert ||
      breathAlert ||
      (hrvSignal.zScore != null && hrvSignal.zScore <= -2.0);
  const isWatch = !isAlert && (isVeryUnusual || isUnusual || spo2Under90);

  const hasAnyEvaluated = rhrCalibrated || hrvCalibrated || spo2Evaluated || breathEvaluated;

  const status: HealthMonitorStatus = isAlert
    ? 'alert'
    : isWatch
      ? 'watch'
      : hasAnyEvaluated
        ? 'normal'
        : 'calibrating';

  return {
    status,
    flaggedCount: flaggedSignals.length,
    signals,
    reasonCodes: status === 'alert' || status === 'watch' ? reasonCodes : [],
    recommendRest: status === 'alert',
  };
}
