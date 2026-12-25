import {
  buildDailyOverviewAsync,
  DEFAULT_NOTIFICATION_PREFS,
  formatDateInTz,
  NOTIFICATION_IDS,
  type NotificationLedger,
  type NotificationPrefs,
  type PlannedNotification,
  planNotifications,
  type ProfileLanguage,
  updateRecoveryTuningAsync,
} from '@miband-pulse/core';
import type { MobileHealthStore } from './sqliteStore';

/** What the app needs from the platform; the Capacitor plugin in the app, a fake in tests. */
export interface NotificationDriver {
  checkPermission(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  /** Shows (atSec null) or schedules a notification; the same id replaces a pending one. */
  send(n: { id: number; title: string; body: string; atSec: number | null }): Promise<void>;
  cancel(id: number): Promise<void>;
}

/** Small key-value store for the "already sent today" ledger. */
export interface LedgerStorage {
  get(): NotificationLedger;
  set(ledger: NotificationLedger): void;
}

/** Builds the notification text in the user's language. */
export type NotificationTextFn = (
  n: PlannedNotification,
  lang: ProfileLanguage,
) => Promise<{ title: string; body: string }>;

const LEDGER_KEY = 'mibandPulse.notificationLedger';

export function createLocalStorageLedger(): LedgerStorage {
  return {
    get() {
      try {
        const raw = globalThis.localStorage?.getItem(LEDGER_KEY);
        return raw ? (JSON.parse(raw) as NotificationLedger) : {};
      } catch {
        return {};
      }
    },
    set(ledger) {
      try {
        globalThis.localStorage?.setItem(LEDGER_KEY, JSON.stringify(ledger));
      } catch {
        // Storage full or unavailable: worst case a notification repeats once.
      }
    },
  };
}

/** Driver backed by @capacitor/local-notifications (loaded lazily, native only). */
export function createCapacitorNotificationDriver(): NotificationDriver {
  const load = () => import('@capacitor/local-notifications').then((m) => m.LocalNotifications);
  return {
    async checkPermission() {
      const ln = await load();
      return (await ln.checkPermissions()).display === 'granted';
    },
    async requestPermission() {
      const ln = await load();
      return (await ln.requestPermissions()).display === 'granted';
    },
    async send({ id, title, body, atSec }) {
      const ln = await load();
      await ln.cancel({ notifications: [{ id }] }).catch(() => undefined);
      await ln.schedule({
        notifications: [
          {
            id,
            title,
            body,
            ...(atSec != null ? { schedule: { at: new Date(atSec * 1000), allowWhileIdle: true } } : {}),
          },
        ],
      });
    },
    async cancel(id) {
      const ln = await load();
      await ln.cancel({ notifications: [{ id }] });
    },
  };
}

export interface MobileNotifierOptions {
  store: MobileHealthStore;
  driver: NotificationDriver;
  ledger: LedgerStorage;
  text: NotificationTextFn;
  getTimeZone: () => string;
  now?: () => number;
}

/**
 * Runs after each sync and settings change: sends today's once-a-day notifications that are due
 * and (re)schedules tonight's bedtime reminder. Does nothing while every switch is off or the
 * permission is not granted.
 */
export class MobileNotifier {
  private running: Promise<void> | null = null;
  private rerun = false;

  constructor(private readonly opts: MobileNotifierOptions) {}

  /** Coalesces overlapping calls into at most one extra run. */
  run(): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.rerun = false;
          await this.runOnce();
        } while (this.rerun);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async runOnce(): Promise<void> {
    const { store, driver, ledger, text, getTimeZone } = this.opts;
    const profile = await store.getUserProfile();
    const prefs: NotificationPrefs = profile.notifications ?? DEFAULT_NOTIFICATION_PREFS;
    const anyOn = Object.values(prefs).some(Boolean);
    if (!anyOn) {
      await driver.cancel(NOTIFICATION_IDS.bedtime).catch(() => undefined);
      return;
    }
    if (!(await driver.checkPermission().catch(() => false))) return;

    const tz = getTimeZone();
    const nowSec = Math.floor((this.opts.now?.() ?? Date.now()) / 1000);
    const today = formatDateInTz(nowSec, tz);
    await updateRecoveryTuningAsync(store, today, tz);
    const overview = await buildDailyOverviewAsync(store, today, tz);
    const plan = planNotifications(overview, prefs, ledger.get(), nowSec, tz);

    for (const n of plan.immediate) {
      await driver.send({ id: n.id, atSec: null, ...(await text(n, profile.language)) });
    }
    ledger.set(plan.ledger);

    if (plan.bedtime) {
      await driver.send({
        id: plan.bedtime.id,
        atSec: plan.bedtime.atSec,
        ...(await text(plan.bedtime, profile.language)),
      });
    } else {
      await driver.cancel(NOTIFICATION_IDS.bedtime).catch(() => undefined);
    }
  }
}
