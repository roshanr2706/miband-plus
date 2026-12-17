import { classifyErrorMessage } from './analytics/errorClassifier';
import { copy, type Lang } from './i18n';

/** Chinese, Japanese and Korean characters (incl. full-width punctuation). */
export const CJK_RE =
  /[\u2E80-\u2FDF\u3000-\u30FF\u3100-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;

export function hasCjk(text: string | null | undefined): boolean {
  return !!text && CJK_RE.test(text);
}

/**
 * Text for an error that may come straight from Xiaomi's servers. Xiaomi often answers in
 * Chinese whatever the app language is; in English that text is replaced by an English message
 * for the same kind of error. Chinese UIs and English text pass through unchanged.
 */
export function displayRemoteError(raw: string, lang: Lang): string;
export function displayRemoteError(raw: string | null | undefined, lang: Lang): string | null;
export function displayRemoteError(raw: string | null | undefined, lang: Lang): string | null {
  if (!raw) return raw ?? null;
  if (lang !== 'en' || !hasCjk(raw)) return raw;
  const t = copy[lang];
  switch (classifyErrorMessage(raw)) {
    case 'rate_limited':
      return t.remoteErrRateLimited;
    case 'captcha':
      return t.remoteErrCaptcha;
    case 'otp_invalid':
      return t.remoteErrOtp;
    case 'invalid_credentials':
      return t.remoteErrCredentials;
    case 'auth_expired':
      return t.remoteErrAuthExpired;
    default:
      return t.remoteErrGeneric;
  }
}
