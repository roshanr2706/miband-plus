import { useEffect, useState } from 'react';
import type { PulseApiClient } from '../../lib/api';
import { type Lang, useCopy } from '../../lib/i18n';
import type { NotificationPrefs, UserProfileSettings } from '../../lib/types';
import { Card } from '../ui';

const DEFAULT_PREFS: NotificationPrefs = {
  recoveryReady: false,
  bedtime: false,
  strainTarget: false,
  warningSigns: false,
  sleepCheckIn: false,
};

interface NotificationsCardProps {
  lang: Lang;
  api: PulseApiClient;
  profile: UserProfileSettings | null;
}

/** Phone notification switches (native app only). Turning one on asks for permission first. */
export function NotificationsCard({ lang, api, profile }: NotificationsCardProps) {
  const t = useCopy(lang);
  const [prefs, setPrefs] = useState<NotificationPrefs>(profile?.notifications ?? DEFAULT_PREFS);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profile) setPrefs(profile.notifications ?? DEFAULT_PREFS);
  }, [profile]);

  const rows: Array<{ key: keyof NotificationPrefs; label: string }> = [
    { key: 'recoveryReady', label: t.notifRecoveryLabel },
    { key: 'sleepCheckIn', label: t.notifSleepLabel },
    { key: 'bedtime', label: t.notifBedtimeLabel },
    { key: 'strainTarget', label: t.notifStrainLabel },
    { key: 'warningSigns', label: t.notifWarningLabel },
  ];

  const toggle = async (key: keyof NotificationPrefs) => {
    if (busy) return;
    const next = { ...prefs, [key]: !prefs[key] };
    setBusy(true);
    setError(false);
    try {
      if (next[key]) {
        const perm = await api.requestNotificationPermission();
        if (!perm.granted) {
          setDenied(true);
          return;
        }
        setDenied(false);
      }
      const res = await api.updateSettings({ notifications: next });
      setPrefs(res.profile.notifications ?? next);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{t.notifSettingsTitle}</h3>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{t.notifSettingsHint}</p>
      <div className="mt-3 space-y-2.5">
        {rows.map(({ key, label }) => (
          <div key={key} className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-800 dark:text-zinc-100">{label}</span>
            <button
              type="button"
              role="switch"
              aria-checked={prefs[key]}
              aria-label={label}
              disabled={busy}
              onClick={() => void toggle(key)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-60 ${
                prefs[key] ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                  prefs[key] ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        ))}
      </div>
      {denied && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{t.notifPermissionDenied}</p>}
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{t.notifSaveFailed}</p>}
    </Card>
  );
}
