import type { HabitsResponse } from '@miband-pulse/core';
import { shiftIsoDate } from '@miband-pulse/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { demoApiRequest } from '../lib/demoData';
import type { DailyOverview } from '../lib/types';

/** Demo mode shows what the app does after a few weeks of answers, with today still to answer. */
describe('demo answers and minute steps', { timeout: 60_000 }, () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T10:00:00Z'));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  const day = (date: string) => demoApiRequest<DailyOverview>(`/api/dashboard/day/${date}`);

  for (const userId of ['demo-alex', 'demo-jamie']) {
    it(`fills the last weeks for ${userId}`, async () => {
      await demoApiRequest('/api/auth/switch', { method: 'POST', body: JSON.stringify({ userId }) });
      const today = await demoApiRequest<DailyOverview>('/api/dashboard/today');
      expect(today.sleepRating).toBeNull();
      expect(today.learning?.answers).toBeGreaterThanOrEqual(21);

      const past = await Promise.all(Array.from({ length: 14 }, (_, i) => day(shiftIsoDate(today.date, -i - 1))));
      expect(past.filter((d) => d.sleepRating != null).length).toBeGreaterThanOrEqual(9);
      expect(past.filter((d) => d.sleepRating == null).length).toBeGreaterThan(0);
      expect(new Set(past.map((d) => d.sleepRating)).size).toBeGreaterThan(2);
    });

    it(`gives ${userId} steps by the minute that add up`, async () => {
      await demoApiRequest('/api/auth/switch', { method: 'POST', body: JSON.stringify({ userId }) });
      const { steps, hourlyStepsSeries, workouts } =
        await demoApiRequest<DailyOverview>('/api/dashboard/today');
      expect(hourlyStepsSeries?.reduce((sum, h) => sum + h.steps, 0)).toBe(steps);
      // The day holds at least the steps of its run.
      expect(steps).toBeGreaterThan(workouts.find((w) => w.category === 'running')?.steps ?? 0);
      expect(steps).toBeLessThan(20_000);
    });
  }

  it('counts only the minutes asleep as sleep, as the band does', async () => {
    const { sleep } = await demoApiRequest<DailyOverview>('/api/dashboard/today');
    expect(sleep.awakeMin).toBeGreaterThan(0);
    expect(sleep.primaryDurationMin).toBe(sleep.deepMin + sleep.lightMin + sleep.remMin);
  });

  it('still has a habit journal', async () => {
    expect((await demoApiRequest<HabitsResponse>('/api/habits')).loggedDays).toBeGreaterThanOrEqual(21);
  });
});
