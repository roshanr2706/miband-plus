/**
 * With English selected, no Chinese/Japanese/Korean characters may reach the screen, even when
 * the browser (and so every locale-less Intl / toLocale* call) is Chinese. Each screen is
 * rendered in English under a zh-CN browser, then a zh-TW browser.
 */
import { createElement, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const CJK = /[\u2E80-\u2FDF\u3000-\u30FF\u3100-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;

/** Synthetic Xiaomi-style text the app must not pass through in English. */
const ZH_SYNC_ERROR = '登录已过期，请重新登录';
const ZH_SPORT_KEY = '户外跑步';

function cjkContext(html: string): string[] {
  const out: string[] = [];
  const re = new RegExp(CJK.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 5) out.push(html.slice(Math.max(0, m.index - 60), m.index + 20));
  return out;
}

type Restore = () => void;

/** Makes every locale-less Intl and toLocale* call use `locale`, as in a browser set to it. */
function simulateBrowserLocale(locale: string): Restore {
  const restores: Restore[] = [];
  const pick = (l: unknown) => (l === undefined || (Array.isArray(l) && l.length === 0) ? locale : l);
  const wrapCtor = (name: 'DateTimeFormat' | 'NumberFormat' | 'PluralRules' | 'RelativeTimeFormat' | 'ListFormat') => {
    const Orig = (Intl as unknown as Record<string, new (...a: unknown[]) => unknown>)[name];
    function Patched(this: unknown, l?: unknown, o?: unknown) {
      return new Orig(pick(l), o);
    }
    Object.assign(Patched, Orig);
    Patched.prototype = Orig.prototype;
    (Patched as unknown as { supportedLocalesOf: unknown }).supportedLocalesOf = (Orig as unknown as { supportedLocalesOf: unknown }).supportedLocalesOf;
    (Intl as unknown as Record<string, unknown>)[name] = Patched;
    restores.push(() => {
      (Intl as unknown as Record<string, unknown>)[name] = Orig;
    });
  };
  (['DateTimeFormat', 'NumberFormat', 'PluralRules', 'RelativeTimeFormat', 'ListFormat'] as const).forEach(wrapCtor);
  const wrapProto = (proto: object, method: string) => {
    const orig = (proto as Record<string, (...a: unknown[]) => string>)[method];
    (proto as Record<string, unknown>)[method] = function (this: unknown, l?: unknown, o?: unknown) {
      return orig.call(this, pick(l), o);
    };
    restores.push(() => {
      (proto as Record<string, unknown>)[method] = orig;
    });
  };
  wrapProto(Number.prototype, 'toLocaleString');
  wrapProto(BigInt.prototype, 'toLocaleString');
  wrapProto(Date.prototype, 'toLocaleString');
  wrapProto(Date.prototype, 'toLocaleDateString');
  wrapProto(Date.prototype, 'toLocaleTimeString');
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: locale, languages: [locale], userAgent: 'node', onLine: true },
  });
  restores.push(() => {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });
  return () => restores.reverse().forEach((r) => r());
}

function installBrowserGlobals(): Restore {
  const store = new Map<string, string>([['miband_pulse_lang_v1', 'en']]);
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '', hostname: 'localhost', origin: 'http://localhost' },
      matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  return () => {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else delete (globalThis as { window?: unknown }).window;
  };
}

for (const browserLocale of ['zh-CN', 'zh-TW']) {
  describe(`English UI under a ${browserLocale} browser`, () => {
    let restore: Restore[] = [];
    const screens: Record<string, () => ReactElement | Promise<ReactElement>> = {};

    beforeAll(async () => {
      restore = [simulateBrowserLocale(browserLocale), installBrowserGlobals()];
      // Fresh modules so module-level formatters are created under the Chinese browser.
      vi.resetModules();
      const { App } = await import('../App');
      const { TodayView } = await import('../components/TodayView');
      const { TrendsView } = await import('../components/TrendsView');
      const { ActivityView } = await import('../components/ActivityView');
      const { SettingsView } = await import('../components/SettingsView');
      const { MiAccountCard } = await import('../components/settings/MiAccountCard');
      const { ProfileSettingsCard } = await import('../components/settings/ProfileSettingsCard');
      const { AccountCard } = await import('../components/settings/AccountCard');
      const { FamilyMembersCard } = await import('../components/settings/FamilyMembersCard');
      const { ShortcutsTokenCard } = await import('../components/settings/ShortcutsTokenCard');
      const { AppUpdateAndPrivacyCard } = await import('../components/settings/AppUpdateAndPrivacyCard');
      const { LocalStorageCard } = await import('../components/settings/LocalStorageCard');
      const { UnlockScreen } = await import('../components/UnlockScreen');
      const { AppFooter } = await import('../components/AppFooter');
      const { InstallBanner } = await import('../components/InstallBanner');
      const { ErrorBoundary } = await import('../components/ErrorBoundary');
      const { WorkoutsCard } = await import('../components/WorkoutsCard');
      const { PulseApiClient } = await import('../lib/api');
      const { demoApiRequest } = await import('../lib/demoData');
      type T = typeof import('../lib/types');
      type DailyOverview = import('../lib/types').DailyOverview;
      type TrendsResponse = import('../lib/types').TrendsResponse;
      type UserProfileSettings = import('../lib/types').UserProfileSettings;
      void (null as unknown as T);

      const api = new PulseApiClient();
      const today = await demoApiRequest<DailyOverview>('/api/dashboard/today');
      const trends30 = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=30');
      const trends7 = await demoApiRequest<TrendsResponse>('/api/dashboard/trends?days=7');
      const { profile } = await demoApiRequest<{ profile: UserProfileSettings }>('/api/settings');
      const user = { id: 'default', username: 'demo', displayName: 'Demo', role: 'admin' } as never;
      const noop = () => {};
      const asyncNoop = async () => {};
      const lastSyncAt = Math.floor(Date.parse('2026-12-12T07:42:00Z') / 1000);
      const miStatus = {
        connected: true,
        userId: '1000001',
        region: 'cn',
        healthHost: null,
        deviceModelName: 'Xiaomi Smart Band 9',
        syncing: false,
        syncStatus: {
          lastSyncAt,
          lastSyncStatus: 'error',
          lastSyncError: ZH_SYNC_ERROR,
          lastAttemptAt: lastSyncAt,
          consecutiveFailures: 1,
        },
      } as never;
      const todayProps = {
        lang: 'en' as const,
        data: today,
        loading: false,
        syncing: false,
        selectedDate: today.date,
        todayDate: today.date,
        isToday: true,
        onShiftDate: noop,
        onSelectDate: noop,
        onGoToday: noop,
        onSyncNow: noop,
        onGoSettings: noop,
        deviceName: 'Xiaomi Smart Band 9',
      };
      const foreignWorkout = { ...trends30.workouts[0], sportKey: ZH_SPORT_KEY, category: ZH_SPORT_KEY };
      const boundary = new ErrorBoundary({ children: null });
      boundary.state = { hasError: true, message: ZH_SYNC_ERROR };

      Object.assign(screens, {
        app: () => createElement(App),
        todayOverview: () => createElement(TodayView, { ...todayProps, initialSub: 'overview' }),
        todayHealth: () => createElement(TodayView, { ...todayProps, initialSub: 'health' }),
        todayRecovery: () => createElement(TodayView, { ...todayProps, initialSub: 'recovery' }),
        todayStrain: () => createElement(TodayView, { ...todayProps, initialSub: 'strain' }),
        trends30: () => createElement(TrendsView, { lang: 'en', trends: trends30, days: 30, onChangeDays: noop }),
        trends7: () => createElement(TrendsView, { lang: 'en', trends: trends7, days: 7, onChangeDays: noop }),
        activity: () => createElement(ActivityView, { lang: 'en', trends: trends30, days: 30, onChangeDays: noop }),
        workoutsWithUnknownSport: () =>
          createElement(WorkoutsCard, { lang: 'en', workouts: [foreignWorkout, ...trends30.workouts], days: 30, loading: false }),
        settings: () =>
          createElement(SettingsView, {
            lang: 'en',
            theme: 'light',
            onToggleTheme: noop,
            authRequired: true,
            api,
            currentUser: user,
            onLock: noop,
            onDataChanged: noop,
            onChangeLang: noop,
            onUserUpdated: noop,
            onSessionTokenChanged: noop,
            onUsersChanged: noop,
          }),
        miAccount: () =>
          createElement(MiAccountCard, {
            lang: 'en',
            api,
            userId: 'default',
            isStandalone: false,
            initialLoading: false,
            miStatus,
            bgSyncing: false,
            externalError: ZH_SYNC_ERROR,
            onRefresh: asyncNoop,
            onDataChanged: noop,
          }),
        profile: () =>
          createElement(ProfileSettingsCard, {
            lang: 'en',
            api,
            initialLoading: false,
            initialProfile: profile,
            onChangeLang: noop,
            onDataChanged: noop,
          }),
        account: () =>
          createElement(AccountCard, { lang: 'en', api, activeUser: user, needsCurrentPassword: true, onAccountSaved: noop }),
        family: () =>
          createElement(FamilyMembersCard, {
            lang: 'en',
            api,
            authRequired: true,
            activeUser: user,
            members: [{ ...(user as object), miConnected: true, lastSyncAt } as never],
            onMembersUpdated: noop,
            onSelfUpdated: noop,
            onUsersChanged: noop,
          }),
        shortcuts: () =>
          createElement(ShortcutsTokenCard, { lang: 'en', api, userId: 'default', personalToken: 'tok-demo', onTokenRotated: noop }),
        appUpdate: () => createElement(AppUpdateAndPrivacyCard, { lang: 'en', localAdapter: null }),
        localStorage: () =>
          createElement(LocalStorageCard, {
            lang: 'en',
            localAdapter: { getStorageStats: async () => null } as never,
            syncBusy: false,
            bgSyncing: false,
            onCleared: asyncNoop,
          }),
        unlock: () =>
          createElement(UnlockScreen, {
            lang: 'en',
            theme: 'light',
            hasPasswordAuth: true,
            initialError: ZH_SYNC_ERROR,
            onUnlocked: noop,
            onChangeLang: noop,
            onToggleTheme: noop,
          }),
        footer: () => createElement(AppFooter, { lang: 'en' }),
        installBanner: () => createElement(InstallBanner, { lang: 'en' }),
        errorBoundary: () => boundary.render() as ReactElement,
      });
    });

    it('the error page follows ?lang=en when no language was saved', async () => {
      const storage = globalThis.localStorage as Storage;
      const win = globalThis.window as unknown as { location: { search: string } };
      storage.removeItem('miband_pulse_lang_v1');
      win.location.search = '?lang=en';
      try {
        const { ErrorBoundary } = await import('../components/ErrorBoundary');
        const b = new ErrorBoundary({ children: null });
        b.state = { hasError: true, message: 'x' };
        const html = renderToString(b.render() as ReactElement);
        expect(html).toContain('Something went wrong');
        expect(cjkContext(html)).toEqual([]);
      } finally {
        win.location.search = '';
        storage.setItem('miband_pulse_lang_v1', 'en');
      }
    });

    afterAll(() => {
      restore.reverse().forEach((r) => r());
      vi.resetModules();
    });

    it('the simulated browser really is Chinese', () => {
      expect(new Date(Date.UTC(2026, 11, 12, 7, 42)).toLocaleDateString(undefined, { month: 'long' })).toMatch(CJK);
      expect(new Intl.DateTimeFormat().resolvedOptions().locale).toBe(browserLocale);
    });

    for (const name of [
      'app',
      'todayOverview',
      'todayHealth',
      'todayRecovery',
      'todayStrain',
      'trends30',
      'trends7',
      'activity',
      'workoutsWithUnknownSport',
      'settings',
      'miAccount',
      'profile',
      'account',
      'family',
      'shortcuts',
      'appUpdate',
      'localStorage',
      'unlock',
      'footer',
      'installBanner',
      'errorBoundary',
    ]) {
      it(`${name} has no CJK characters in English`, async () => {
        const html = renderToString(await screens[name]());
        // The install banner waits for a browser install prompt, so it renders nothing here.
        if (name !== 'installBanner') expect(html.length).toBeGreaterThan(0);
        expect(cjkContext(html)).toEqual([]);
      });
    }
  });
}
