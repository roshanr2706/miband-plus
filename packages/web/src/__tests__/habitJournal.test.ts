import { describe, expect, it } from 'vitest';
import { formatImpactDelta, habitLabel } from '../components/today/HabitJournalCard';
import { copy, SUPPORTED_LANGUAGES } from '../lib/i18n';
import type { HabitMetricImpact } from '../lib/types';

const impact = (metric: HabitMetricImpact['metric'], delta: number | null): HabitMetricImpact => ({
  metric,
  delta,
  withMean: null,
  withoutMean: null,
  withDays: 5,
  withoutDays: 20,
  strength: 'moderate',
  worse: true,
});

describe('Habit journal card helpers', () => {
  it('labels built-in habits from the locale and custom ones by their own label', () => {
    expect(habitLabel(copy.en, { id: 'late_caffeine', label: null })).toBe('Caffeine after 2 pm');
    expect(habitLabel(copy['zh-TW'], { id: 'alcohol', label: null })).toBe('飲酒');
    expect(habitLabel(copy.en, { id: 'c-1', label: 'Nap after 4 pm' })).toBe('Nap after 4 pm');
  });

  it('formats next-day differences', () => {
    expect(formatImpactDelta(impact('restingHrBpm', 3.14))).toBe('+3.1 bpm');
    expect(formatImpactDelta(impact('sleepScore', -6.4))).toBe('−6');
    expect(formatImpactDelta(impact('recoveryScore', null))).toBe('');
  });

  it('has every habit string in every language', () => {
    const keys = Object.keys(copy.en).filter((k) => k.startsWith('habit'));
    expect(keys.length).toBe(23);
    for (const { code } of SUPPORTED_LANGUAGES) {
      for (const k of keys) expect(copy[code][k as keyof typeof copy.en], `${code}.${k}`).toBeTruthy();
    }
  });
});

describe('Demo habit journal', () => {
  it('serves a seeded journal with impact and accepts a new entry', async () => {
    const { demoApiRequest } = await import('../lib/demoData');
    const res = await demoApiRequest<{ loggedDays: number; impact: Array<{ habit: { id: string }; status: string }>; log: Array<{ date: string }> }>(
      '/api/habits',
    );
    expect(res.loggedDays).toBe(28);
    expect(res.impact.find((i) => i.habit.id === 'screens_in_bed')?.status).toBe('ready');
    const last = res.log.at(-1)!.date;
    await demoApiRequest('/api/habits/log', { method: 'PUT', body: JSON.stringify({ date: last, done: [] }) });
    const after = await demoApiRequest<{ log: Array<{ date: string; done: string[] }> }>('/api/habits');
    expect(after.log.at(-1)).toEqual({ date: last, done: [] });
  });
});
