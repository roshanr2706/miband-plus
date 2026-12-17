import { describe, expect, it } from 'vitest';
import { localizeSportName } from '../components/workouts/workoutMeta';
import { formatClockHm, formatNumber } from '../lib/format';
import { copy, languageLabel, SUPPORTED_LANGUAGES } from '../lib/i18n';
import { displayRemoteError, hasCjk } from '../lib/remoteError';

describe('displayRemoteError', () => {
  // Synthetic Xiaomi-style messages, one per kind.
  const cases: Array<[string, keyof typeof copy.en]> = [
    ['请求过于频繁，请稍后再试', 'remoteErrRateLimited'],
    ['请输入图形验证码', 'remoteErrCaptcha'],
    ['验证码错误', 'remoteErrOtp'],
    ['密码错误', 'remoteErrCredentials'],
    ['登录已过期', 'remoteErrAuthExpired'],
    ['系统繁忙', 'remoteErrGeneric'],
  ];

  it('replaces Chinese server text with an English message of the same kind in English', () => {
    for (const [raw, key] of cases) {
      const out = displayRemoteError(raw, 'en');
      expect(out, raw).toBe(copy.en[key]);
      expect(hasCjk(out)).toBe(false);
    }
  });

  it('passes English text, empty values and Chinese UIs through unchanged', () => {
    expect(displayRemoteError('Request failed (HTTP 502)', 'en')).toBe('Request failed (HTTP 502)');
    expect(displayRemoteError(null, 'en')).toBeNull();
    expect(displayRemoteError('密码错误', 'zh-CN')).toBe('密码错误');
    expect(displayRemoteError('密碼錯誤', 'zh-TW')).toBe('密碼錯誤');
  });
});

describe('English-only helpers', () => {
  it('names languages in English in the English UI and natively otherwise', () => {
    const labels = SUPPORTED_LANGUAGES.map((o) => languageLabel(o, 'en'));
    expect(labels).toEqual(['Chinese (Traditional)', 'Chinese (Simplified)', 'English']);
    expect(SUPPORTED_LANGUAGES.map((o) => languageLabel(o, 'zh-TW'))).toEqual(SUPPORTED_LANGUAGES.map((o) => o.nativeLabel));
  });

  it('shows a generic English name for an unknown Chinese sport key', () => {
    expect(localizeSportName('户外跑步', '户外跑步', 'en')).toBe('Workout');
    expect(localizeSportName('户外跑步', '户外跑步', 'zh-CN')).toBe('户外跑步');
    expect(localizeSportName('outdoor_running', 'running', 'en')).toBe(copy.en.sportOutdoorRunning);
    expect(localizeSportName('table_tennis', 'other', 'en')).toBe('Table Tennis');
  });

  it('formats numbers and clock times without the browser locale', () => {
    expect(formatNumber(12345)).toBe('12,345');
    expect(formatClockHm(Date.UTC(2026, 11, 12, 7, 5) / 1000)).toMatch(/^\d{2}:\d{2}$/);
  });

  it('has the new strings in every language', () => {
    const keys = ['remoteErrRateLimited', 'remoteErrCaptcha', 'remoteErrOtp', 'remoteErrCredentials', 'remoteErrAuthExpired', 'remoteErrGeneric', 'sportUnknown', 'languageNameZhTw', 'languageNameZhCn', 'otpPromptGeneric'] as const;
    for (const { code } of SUPPORTED_LANGUAGES) for (const k of keys) expect(copy[code][k], `${code}.${k}`).toBeTruthy();
    for (const k of keys) expect(hasCjk(copy.en[k]), k).toBe(false);
  });
});
