import { describe, expect, it } from 'vitest';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import { buildNotificationText, notificationTextFor } from '../lib/notificationText';

describe('notification text', () => {
  it('fills every kind in English', () => {
    expect(notificationTextFor(copy.en, { kind: 'recovery_ready', values: { recovery: 72, sleep: 85 } })).toEqual({
      title: 'Recovery is ready',
      body: 'Recovery 72% · Sleep 85',
    });
    expect(notificationTextFor(copy.en, { kind: 'strain_target', values: { strain: 48, min: 40, max: 60 } }).body).toBe(
      "Strain 48% is in today's target of 40–60%.",
    );
    expect(notificationTextFor(copy.en, { kind: 'warning_signs', values: { count: 3 } }).body).toContain('3 body signals');
    expect(
      notificationTextFor(copy.en, { kind: 'bedtime', values: { bedtime: 1330, wake: 405, need: 450 } }).body,
    ).toBe('Bed by 22:10 gets you 7h 30m of sleep before 06:45.');
    expect(notificationTextFor(copy.en, { kind: 'sleep_check_in', values: { duration: 432 } })).toEqual({
      title: 'How did you sleep?',
      body: 'Your 7h 12m night has synced. Tap to rate it.',
    });
  });

  it('loads the language it is asked for', async () => {
    const zh = await buildNotificationText({ kind: 'recovery_ready', values: { recovery: 72, sleep: 85 } }, 'zh-TW');
    expect(zh.title).toBe('恢復度已出爐');
  });

  it('has every notification string in every language, with matching placeholders', () => {
    const keys = Object.keys(copy.en).filter((k) => k.startsWith('notif'));
    expect(keys.length).toBe(19);
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) {
        const v = copy[code][k as keyof typeof copy.en] as string;
        expect(v, `${code}.${k}`).toBeTruthy();
        const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
        expect(ph(v), `${code}.${k}`).toBe(ph(copy.en[k as keyof typeof copy.en] as string));
      }
    }
  });
});
