import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StatusBanners } from '../components/layout/StatusBanners';
import {
  bandGapKey,
  bandGapSince,
  formatGapSince,
  readDismissedBandGap,
  storeDismissedBandGap,
} from '../lib/bandGap';
import { copy, type Lang } from '../lib/i18n';
import type { DailyOverview } from '../lib/types';

const HOUR = 3600;
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
const SYNCED = at('2026-12-24T14:00:00');

function day(lastBandDataAt: number | null, over: Partial<DailyOverview> = {}): DailyOverview {
  return {
    miConnected: true,
    syncStatus: { lastSyncAt: SYNCED, lastSyncStatus: 'ok', lastSyncError: null, lastCounts: null },
    lastBandDataAt,
    ...over,
  } as DailyOverview;
}

describe('bandGapSince', () => {
  it('reports the last reading once a sync finds nothing newer for 6 hours', () => {
    expect(bandGapSince(day(SYNCED - 6 * HOUR), false)).toBe(SYNCED - 6 * HOUR);
    expect(bandGapSince(day(SYNCED - 50 * HOUR), false)).toBe(SYNCED - 50 * HOUR);
    expect(bandGapSince(day(SYNCED - 6 * HOUR + 1), false)).toBeNull();
  });

  it('measures from the sync, not from now, so an unsynced app says nothing', () => {
    expect(bandGapSince(day(SYNCED + 60), false)).toBeNull();
  });

  it('stays quiet while syncing, after a failed sync, when disconnected or with no data yet', () => {
    const old = SYNCED - 20 * HOUR;
    expect(bandGapSince(day(old), true)).toBeNull();
    const failed = { ...day(old).syncStatus!, lastSyncStatus: 'error' as const };
    expect(bandGapSince(day(old, { syncStatus: failed }), false)).toBeNull();
    const never = { ...day(old).syncStatus!, lastSyncAt: null };
    expect(bandGapSince(day(old, { syncStatus: never }), false)).toBeNull();
    expect(bandGapSince(day(old, { syncStatus: undefined }), false)).toBeNull();
    expect(bandGapSince(day(old, { miConnected: false }), false)).toBeNull();
    expect(bandGapSince(day(null), false)).toBeNull();
    expect(bandGapSince(null, false)).toBeNull();
  });
});

describe('dismissing the band gap banner', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is remembered for this gap and this day only', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    expect(readDismissedBandGap()).toBeNull();
    storeDismissedBandGap(bandGapKey(100, '2026-12-24'));
    expect(readDismissedBandGap()).toBe(bandGapKey(100, '2026-12-24'));
    expect(readDismissedBandGap()).not.toBe(bandGapKey(100, '2026-12-25'));
    expect(readDismissedBandGap()).not.toBe(bandGapKey(200, '2026-12-24'));
  });

  it('does not throw without storage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(readDismissedBandGap()).toBeNull();
    expect(() => storeDismissedBandGap('x')).not.toThrow();
  });
});

describe('the banner', () => {
  const render = (lang: Lang, since: number | null) =>
    renderToString(
      createElement(StatusBanners, {
        lang,
        deferredInstallPrompt: null,
        onClearInstallPrompt: () => {},
        actionError: null,
        onDismissActionError: () => {},
        mobileSyncState: { syncing: false, phase: 'idle' } as never,
        syncing: false,
        daySyncing: false,
        updateCheck: null,
        updateBannerDismissed: false,
        onDismissUpdateBanner: () => {},
        bandGapSince: since,
        todayDate: '2026-12-24',
        onDismissBandGap: () => {},
      }),
    );

  it('gives the time, with the date when it was not today', () => {
    expect(formatGapSince(at('2026-12-24T07:05:00'), '2026-12-24', 'en-US')).toBe('07:05');
    expect(formatGapSince(at('2026-12-22T23:10:00'), '2026-12-24', 'en-US')).toBe('Dec 22, 23:10');
    expect(render('en', at('2026-12-22T23:10:00'))).toContain(
      'nothing new from your band since Dec 22, 23:10.',
    );
  });

  it('has a dismiss button in every language and is absent without a gap', () => {
    for (const lang of ['en', 'zh-TW', 'zh-CN'] as const) {
      const html = render(lang, SYNCED - 8 * HOUR);
      expect(html).toContain('06:00');
      expect(html).not.toContain('{time}');
      expect(html).toContain(`aria-label="${copy[lang].dismiss}"`);
      expect(render(lang, null)).not.toContain('06:00');
    }
  });
});
