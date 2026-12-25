import {
  buildDailyOverviewAsync,
  type DailyOverview,
  formatDateInTz,
  type ProfileLanguage,
  updateRecoveryTuningAsync,
} from '@miband-pulse/core';
import type { MobileHealthStore } from './sqliteStore';

/** Values the Android widget shows; labels arrive translated. */
export interface WidgetPayload {
  date: string;
  recovery: number | null;
  zone: string;
  strain: number | null;
  sleep: number | null;
  labelRecovery: string;
  labelStrain: string;
  labelSleep: string;
  footer: string;
}

export interface WidgetLabels {
  recovery: string;
  strain: string;
  sleep: string;
  /** e.g. "Updated {time}". */
  updated: string;
}

export interface HomeWidgetBridge {
  update(payload: WidgetPayload): Promise<unknown>;
}

/** Builds the widget values from today's overview. */
export function buildWidgetPayload(
  overview: Pick<DailyOverview, 'date' | 'recovery' | 'runningStrain' | 'sleep'>,
  labels: WidgetLabels,
  updatedClock: string,
): WidgetPayload {
  const recoveryReady =
    (overview.sleep.hasOvernight || overview.recovery.carried != null) &&
    overview.recovery.score != null;
  return {
    date: overview.date,
    recovery: recoveryReady ? Math.round(overview.recovery.score as number) : null,
    zone: recoveryReady ? overview.recovery.zone : '',
    strain: Math.round(overview.runningStrain.strainPct),
    sleep: overview.sleep.hasOvernight && overview.sleep.score != null ? Math.round(overview.sleep.score) : null,
    labelRecovery: labels.recovery,
    labelStrain: labels.strain,
    labelSleep: labels.sleep,
    footer: labels.updated.replace('{time}', updatedClock),
  };
}

export interface HomeWidgetUpdaterOptions {
  store: MobileHealthStore;
  bridge: HomeWidgetBridge;
  getTimeZone: () => string;
  getLabels: (lang: ProfileLanguage) => Promise<WidgetLabels>;
  now?: () => number;
}

/** Pushes today's numbers to the Android home screen widget (after each sync). */
export class HomeWidgetUpdater {
  constructor(private readonly opts: HomeWidgetUpdaterOptions) {}

  async refresh(): Promise<WidgetPayload> {
    const { store, bridge, getTimeZone, getLabels } = this.opts;
    const tz = getTimeZone();
    const nowSec = Math.floor((this.opts.now?.() ?? Date.now()) / 1000);
    const today = formatDateInTz(nowSec, tz);
    await updateRecoveryTuningAsync(store, today, tz);
    const [profile, overview] = await Promise.all([
      store.getUserProfile(),
      buildDailyOverviewAsync(store, today, tz),
    ]);
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(nowSec * 1000));
    const payload = buildWidgetPayload(overview, await getLabels(profile.language), clock);
    await bridge.update(payload);
    return payload;
  }
}
