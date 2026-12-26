import { describe, expect, it } from 'vitest';
import { bodyAgeDeltaText, bodyAgeRows, factorText, yearsText } from '../components/BodyAgeCard';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { BodyAgeEstimate } from '../lib/types';

const est = (bodyAge: number): BodyAgeEstimate => ({
  date: '2026-12-12',
  bodyAge,
  base: 36,
  baseSource: 'fitness_age',
  contributions: [],
  factorsAvailable: 4,
});

describe('Body age card helpers', () => {
  it('describes the gap to real age', () => {
    expect(bodyAgeDeltaText(copy.en, est(34.6), 40)).toBe('5.4 years younger than your age');
    expect(bodyAgeDeltaText(copy.en, est(43), 40)).toBe('3.0 years older than your age');
    expect(bodyAgeDeltaText(copy.en, est(40.4), 40)).toBe('About your actual age');
  });

  it('formats factors and years', () => {
    expect(factorText(copy.en, { factor: 'steps', value: 9500, years: -1.3 })).toBe('Steps 9,500 a day');
    expect(factorText(copy.en, { factor: 'restingHr', value: null, years: 0 })).toBe('Resting HR – bpm');
    expect([yearsText(-1.3), yearsText(2), yearsText(0)]).toEqual(['−1.3', '+2.0', '±0']);
  });

  it('lists the VO2 max part too, so the rows add up to the total', () => {
    const contributions: BodyAgeEstimate['contributions'] = [
      { factor: 'restingHr', value: 55, years: -0.9 },
      { factor: 'steps', value: null, years: 0 },
    ];
    const rows = bodyAgeRows(copy.en, { ...est(35.1), base: 36, contributions }, 40);
    expect(rows.map((r) => [r.text, r.years])).toEqual([
      ['VO₂ max', -4],
      ['Resting HR 55 bpm', -0.9],
      ['Steps – a day', null],
    ]);
    expect(40 + rows.reduce((s, r) => s + (r.years ?? 0), 0)).toBeCloseTo(35.1, 6);
    // No VO2 max, no row.
    expect(bodyAgeRows(copy.en, { ...est(39.1), base: 40, baseSource: 'age', contributions }, 40)).toHaveLength(2);
  });

  it('labels it as an estimate in every language with matching placeholders', () => {
    const keys = Object.keys(copy.en).filter((k) => k.startsWith('bodyAge'));
    expect(keys.length).toBe(10);
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) {
        const v = copy[code][k as keyof typeof copy.en] as string;
        expect(v, `${code}.${k}`).toBeTruthy();
        expect(ph(v), `${code}.${k}`).toBe(ph(copy.en[k as keyof typeof copy.en] as string));
      }
    }
  });

  it('demo mode serves a body age trend', async () => {
    const { demoApiRequest } = await import('../lib/demoData');
    const res = await demoApiRequest<{ weeks: BodyAgeEstimate[]; isEstimate: boolean }>('/api/body-age');
    expect(res.isEstimate).toBe(true);
    expect(res.weeks.length).toBeGreaterThan(1);
  });
});
