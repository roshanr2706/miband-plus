import type {
  AuthUser,
  DailyOverview as CoreDailyOverview,
  SyncStatusInfo,
} from '@miband-pulse/core';

export type {
  AuthUser,
  HabitDefinition,
  HabitImpact,
  HabitMetricImpact,
  HabitMetricKey,
  HabitsResponse,
  NotificationPrefs,
  WeeklyPlanResponse,
  WeeklyTargets,
  WeekSummary,
  DailySummary,
  SummaryLine,
  BodyAgeContribution,
  BodyAgeEstimate,
  BodyAgeResponse,
  BaselineStats,
  BedtimePlan,
  BreathStatus,
  CaloriesSource,
  CardioFitnessMethod,
  CardioFitnessRating,
  CardioFitnessResult,
  DatedDetectedActivity,
  DetectedActivityKind,
  ComparisonMetricKey,
  ComparisonMetricRow,
  ComparisonSentiment,
  ComparisonWindowStat,
  HealthMonitorReasonCode,
  HealthMonitorResult,
  HealthMonitorSignal,
  HealthMonitorStatus,
  HealthSignalKey,
  HealthSignalSeverity,
  HrvStatusResult,
  HrvTrendStatus,
  HrZoneMethod,
  HrZonesMinutes,
  LongRunCheck,
  MuscleGroup,
  WalkingHrTrend,
  OvernightHrDipResult,
  OvernightHrDipStatus,
  PeriodComparisonResult,
  ProfileLanguage,
  RecoveryResult,
  SleepAnalysisResult,
  SleepNapSummary,
  SleepNeedOffer,
  SleepRegularityResult,
  SleepRegularityStatus,
  SleepStage,
  StrengthExercise,
  StrengthRecord,
  StrengthResponse,
  StrengthSession,
  StrengthSet,
  StrainResult,
  StressAnalysisResult,
  StressBalanceStatus,
  StressHrvCorrelation,
  StressLevel,
  StressSource,
  StressSourcePreference,
  StressZonesMin,
  StressZonesPct,
  SyncStatusInfo,
  TargetAdviceCode,
  TargetStrainGuidance,
  TrainingLoadStatus,
  TrainingLoadSummary,
  TravelDirection,
  TravelStatusResult,
  TrendPoint,
  TrendsResponse,
  UserProfileSettings,
  UserRole,
  Vo2NormRange,
  WorkoutHrZonesSec,
  WorkoutSummary,
} from '@miband-pulse/core';

/**
 * Web/API DailyOverview envelope extending `@miband-pulse/core`'s `DailyOverview`
 * with backend connection & sync status fields returned by `/api/dashboard/*`.
 */
export interface DailyOverview extends CoreDailyOverview {
  miConnected?: boolean;
  syncStatus?: SyncStatusInfo;
  syncing?: boolean;
}

export interface MiStatusResponse {
  connected: boolean;
  userId: string | null;
  region: string | null;
  healthHost: string | null;
  deviceModelName?: string | null;
  syncing: boolean;
  syncStatus: SyncStatusInfo;
}

export interface FamilyMemberSummary extends AuthUser {
  miConnected: boolean;
  lastSyncAt: number | null;
}

export interface AccountInfoResponse {
  user: AuthUser;
  personalApiToken: string;
  authRequired: boolean;
  needsCurrentPassword?: boolean;
}
