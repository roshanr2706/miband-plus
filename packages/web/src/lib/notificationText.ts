import type { PlannedNotification, ProfileLanguage } from '@miband-pulse/core';
import { formatMinuteOfDay } from './format';
import { ensureLocaleLoaded, formatMinutes } from './i18n';
import type { CopyDict } from './locales/types';

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function notificationTextFor(
  t: CopyDict,
  n: Pick<PlannedNotification, 'kind' | 'values'>,
): { title: string; body: string } {
  const v = n.values;
  switch (n.kind) {
    case 'recovery_ready':
      return { title: t.notifRecoveryTitle, body: fill(t.notifRecoveryBody, v) };
    case 'strain_target':
      return { title: t.notifStrainTitle, body: fill(t.notifStrainBody, v) };
    case 'warning_signs':
      return { title: t.notifWarningTitle, body: fill(t.notifWarningBody, v) };
    case 'sleep_check_in':
      return {
        title: t.notifSleepTitle,
        body: fill(t.notifSleepBody, { duration: formatMinutes(Number(v.duration)) }),
      };
    case 'bedtime':
      return {
        title: t.notifBedtimeTitle,
        body: fill(t.notifBedtimeBody, {
          bedtime: formatMinuteOfDay(Number(v.bedtime)),
          wake: formatMinuteOfDay(Number(v.wake)),
          need: formatMinutes(Number(v.need)),
        }),
      };
  }
}

/** Notification title and body in the user's language (used by the phone app). */
export async function buildNotificationText(
  n: Pick<PlannedNotification, 'kind' | 'values'>,
  lang: ProfileLanguage,
): Promise<{ title: string; body: string }> {
  return notificationTextFor(await ensureLocaleLoaded(lang), n);
}
