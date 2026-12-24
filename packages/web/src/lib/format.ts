/**
 * Shared client-side date, time, and unit formatting helpers.
 */

// Explicit locales: a locale-less formatter follows the browser, so a Chinese browser would
// leak Chinese into the English UI. All three app languages use 24 h `HH:MM` and `1,234`.
const HHMM_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const NUMBER_FORMATTER = new Intl.NumberFormat('en-US');

/** Group digits as `1,234` (same in every app language); never follows the browser locale. */
export function formatNumber(n: number): string {
  return NUMBER_FORMATTER.format(n);
}

/** Shift a `YYYY-MM-DD` calendar string by `deltaDays` (UTC-based, DST-safe). */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/** "2026-12-22" as a short month and day in the given locale, e.g. "Dec 22". */
export function formatShortDate(isoDate: string, intlLocale: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(intlLocale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** Format a UTC offset in minutes as compact `UTC+8`, `UTC-5`, or `UTC+5:30`. */
export function formatUtcOffsetShort(offsetMin: number): string {
  const rounded = Math.round(offsetMin);
  const sign = rounded >= 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, '0')}`;
}

/** Format a Unix timestamp in seconds as `HH:MM` in the local browser timezone. */
export function formatClockHm(tsSec: number): string {
  return HHMM_FORMATTER.format(new Date(tsSec * 1000));
}

/**
 * Format a Unix timestamp (seconds) as `HH:MM` using the recorded UTC offset when valid
 * (preserving local wall-clock sleep/nap times across timezones), falling back to the
 * browser timezone otherwise.
 */
export function formatClockHmWithOffset(tsSec: number, tzOffsetMin?: number | null): string {
  if (
    tzOffsetMin != null &&
    Number.isFinite(tzOffsetMin) &&
    tzOffsetMin >= -720 &&
    tzOffsetMin <= 840
  ) {
    const shifted = new Date((tsSec + Math.round(tzOffsetMin) * 60) * 1000);
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  return formatClockHm(tsSec);
}

/** Format minutes after local midnight (0–1439) as `HH:MM`. */
export function formatMinuteOfDay(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Parse `HH:MM` into minutes after midnight; `null` when invalid. */
export function parseMinuteOfDay(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  return h < 24 && mm < 60 ? h * 60 + mm : null;
}
