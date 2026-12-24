import { describe, expect, it } from 'vitest';
import { countMet, weekRows } from '../components/today/WeeklyPlanCard';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { WeekSummary } from '../lib/types';

const targets = { cardioMin: 150, avgStrainPct: 35, bedtimeSpreadMin: 30 };
const week: WeekSummary = {
  weekStart: '2026-12-07',
  weekEnd: '2026-12-13',
  daysElapsed: 7,
  cardioMin: 120,
  avgStrainPct: 38.4,
  bedtimeSpreadMin: 20,
  bedtimeNights: 6,
  bedtimeCarried: false,
  nights: 6,
  avgSleepScore: 81,
  avgRecovery: 66,
  met: { cardio: false, strain: true, bedtime: true },
};

describe('Weekly plan card helpers', () => {
  it('shows each target with progress', () => {
    const rows = weekRows(copy.en, week, targets);
    expect(rows.map((r) => r.value)).toEqual(['120 / 150 min', '38% / 35%', '±20 / ±30 min']);
    expect(rows[0].progress).toBeCloseTo(0.8);
    expect(rows[2].progress).toBe(1);
    expect(countMet(week)).toBe(2);
  });

  it('explains when bedtime consistency is not known yet', () => {
    const rows = weekRows(copy.en, { ...week, bedtimeNights: 1, bedtimeSpreadMin: null, met: { ...week.met, bedtime: null } }, targets);
    expect(rows[2]).toMatchObject({ value: '1 of 3 nights', progress: null, met: null });
  });

  it('says when the spread borrows nights from last week', () => {
    const rows = weekRows(copy.en, { ...week, bedtimeNights: 3, bedtimeCarried: true }, targets);
    expect(rows[2]).toMatchObject({ label: 'Bedtime consistency (last 3 nights)', value: '±20 / ±30 min' });
  });

  it('has every weekly string in every language with the same placeholders', () => {
    const keys = Object.keys(copy.en).filter((k) => k.startsWith('weekly') && !k.startsWith('weeklyAerobic') && k !== 'weeklyProgress');
    expect(keys.length).toBe(21);
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) {
        const v = copy[code][k as keyof typeof copy.en] as string;
        expect(v, `${code}.${k}`).toBeTruthy();
        expect(ph(v), `${code}.${k}`).toBe(ph(copy.en[k as keyof typeof copy.en] as string));
      }
    }
  });

  it('demo mode serves a weekly plan', async () => {
    const { demoApiRequest } = await import('../lib/demoData');
    const res = await demoApiRequest<{ thisWeek: WeekSummary; lastWeek: WeekSummary }>('/api/weekly-plan');
    expect(res.lastWeek.daysElapsed).toBe(7);
    expect(res.lastWeek.cardioMin).toBeGreaterThan(0);
  });
});
