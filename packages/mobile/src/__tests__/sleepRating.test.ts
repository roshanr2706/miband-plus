import { formatDateInTz, type MiHttpTransport, shiftIsoDate } from '@miband-pulse/core';
import { describe, expect, it } from 'vitest';
import { createMobileBackendAdapter } from '../native/mobileBackend.js';
import { InMemoryCredentialStore } from '../native/secureCredentials.js';
import { InMemoryHealthStore } from '../native/sqliteStore.js';

const stubTransport: MiHttpTransport = {
  request: async () => {
    throw new Error('network not used in this test');
  },
} as unknown as MiHttpTransport;

describe('Mobile sleep ratings', () => {
  it('in-memory store replaces and clears ratings', async () => {
    const store = new InMemoryHealthStore();
    await store.saveSleepRating('2026-12-10', 2);
    await store.saveSleepRating('2026-12-10', 5);
    expect([...(await store.getSleepRatingsByDateRange('2026-12-01', '2026-12-31'))]).toEqual([
      ['2026-12-10', 5],
    ]);
    await store.clearHealthMetrics();
    expect((await store.getSleepRatingsByDateRange('2026-12-01', '2026-12-31')).size).toBe(0);
  });

  it('saves a rating and refreshes the cached day', async () => {
    const tz = 'America/Dawson_Creek';
    const { adapter } = createMobileBackendAdapter({
      store: new InMemoryHealthStore(),
      credentials: new InMemoryCredentialStore(),
      transport: stubTransport,
      getTimeZone: () => tz,
      platform: 'android',
    });
    const today = formatDateInTz(Math.floor(Date.now() / 1000), tz);
    const ratingToday = async () =>
      (await adapter.request<{ sleepRating: number | null }>('/api/dashboard/today')).sleepRating;
    const put = (date: string, rating: number) =>
      adapter.request('/api/sleep/rating', { method: 'PUT', body: JSON.stringify({ date, rating }) });

    expect(await ratingToday()).toBeNull();
    await put(today, 4);
    expect(await ratingToday()).toBe(4);
    await expect(put(shiftIsoDate(today, 1), 4)).rejects.toThrow('Invalid sleep rating payload.');
  });
});
