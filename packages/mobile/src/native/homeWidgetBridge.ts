import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ProfileLanguage } from '@miband-pulse/core';
import { HomeWidgetUpdater, type HomeWidgetBridge, type WidgetLabels } from './homeWidget';
import type { MobileSyncManager } from './mobileSync';
import type { MobileHealthStore } from './sqliteStore';

const PulseWidget = registerPlugin<HomeWidgetBridge>('PulseWidget');

/**
 * Android only: refreshes the home screen widget at start-up and after every completed sync.
 * Failures are ignored; the widget keeps its last values.
 */
export function attachHomeWidget(
  store: MobileHealthStore,
  syncManager: MobileSyncManager,
  getTimeZone: () => string,
  getLabels: (lang: ProfileLanguage) => Promise<WidgetLabels>,
): void {
  if (Capacitor.getPlatform() !== 'android') return;
  const updater = new HomeWidgetUpdater({
    store,
    bridge: PulseWidget,
    getTimeZone,
    getLabels,
  });
  const refresh = () => void updater.refresh().catch(() => undefined);
  let lastSyncAt: number | null | undefined;
  syncManager.subscribe(() => {
    void store
      .getSyncStatus()
      .then((s) => {
        if (s.lastSyncStatus !== 'ok' || s.lastSyncAt === lastSyncAt) return;
        lastSyncAt = s.lastSyncAt;
        refresh();
      })
      .catch(() => undefined);
  });
  refresh();
}
