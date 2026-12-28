import { describe, expect, it } from 'vitest';
import { summaryLineText, summaryText } from '../components/today/DailySummaryCard';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { SummaryLine } from '../lib/types';

const ALL: SummaryLine[] = [
  { code: 'calibrating', values: { score: 60 } },
  { code: 'recovery_green', values: { score: 78 } },
  { code: 'recovery_yellow', values: { score: 55 } },
  { code: 'recovery_red', values: { score: 31 } },
  { code: 'hrv_low', values: { pct: 24 } },
  { code: 'hrv_high', values: { pct: 15 } },
  { code: 'rhr_high', values: { bpm: 5 } },
  { code: 'rhr_low', values: { bpm: 4 } },
  { code: 'sleep_short', values: { debtMin: 95 } },
  { code: 'sleep_good', values: { score: 90 } },
  { code: 'awake_long', values: { hours: 29 } },
  { code: 'advice_rest', values: {} },
  { code: 'advice_train', values: { min: 45, max: 65 } },
  { code: 'advice_easy', values: { max: 65 } },
  { code: 'advice_done', values: { strain: 50 } },
];

describe('Daily summary text', () => {
  it('reads as plain sentences in English', () => {
    expect(
      summaryText(copy.en, {
        headline: ALL[3],
        reasons: [ALL[4], ALL[8]],
        advice: ALL[13],
      }),
    ).toEqual({
      title: 'Not recovered yet',
      details: [
        'Overnight HRV is 24% below your normal.',
        'You slept 1h 35m less than you needed.',
        'Keep today light and stay under 65% strain.',
      ].join(' '),
    });
    expect(summaryText(copy.en, { headline: null, reasons: [], advice: null }).title).toBe('No recovery score yet');
  });

  it('fills every placeholder for every code in every language', () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const line of ALL) {
        const text = summaryLineText(copy[code], line);
        expect(text, `${code}.${line.code}`).toBeTruthy();
        expect(text, `${code}.${line.code}`).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it('has all 18 strings in every language', () => {
    const keys = Object.keys(copy.en).filter((k) => k.startsWith('summary'));
    expect(keys.length).toBe(18);
    for (const { code } of SUPPORTED_LANGUAGES) for (const k of keys) expect(copy[code][k as keyof typeof copy.en]).toBeTruthy();
  });
});
