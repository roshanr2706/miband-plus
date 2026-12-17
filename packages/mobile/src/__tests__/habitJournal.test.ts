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

describe('Mobile habit journal', () => {
  it('in-memory store replaces, prunes and clears entries', async () => {
    const store = new InMemoryHealthStore();
    await store.saveHabitLog('2026-12-10', { alcohol: true });
    await store.saveHabitLog('2026-12-11', { alcohol: false });
    await store.saveHabitLog('2026-12-11', { alcohol: true });
    expect([...(await store.getHabitLogByDateRange('2026-12-01', '2026-12-31'))]).toEqual([
      ['2026-12-10', { alcohol: true }],
      ['2026-12-11', { alcohol: true }],
    ]);
    await store.clearHealthMetrics();
    expect((await store.getHabitLogByDateRange('2026-12-01', '2026-12-31')).size).toBe(0);
  });

  it('serves the habit routes and refreshes the cached response after a save', async () => {
    const tz = 'Asia/Taipei';
    const store = new InMemoryHealthStore();
    const { adapter } = createMobileBackendAdapter({
      store,
      credentials: new InMemoryCredentialStore(),
      transport: stubTransport,
      getTimeZone: () => tz,
      platform: 'android',
    });
    const today = formatDateInTz(Math.floor(Date.now() / 1000), tz);
    const yesterday = shiftIsoDate(today, -1);
    const before = await adapter.request<{ loggedDays: number }>('/api/habits');
    expect(before.loggedDays).toBe(0);
    await adapter.request('/api/habits/log', {
      method: 'PUT',
      body: JSON.stringify({ date: yesterday, done: ['screens_in_bed'] }),
    });
    const after = await adapter.request<{ loggedDays: number; log: Array<{ date: string; done: string[] }> }>(
      '/api/habits',
    );
    expect(after.loggedDays).toBe(1);
    expect(after.log).toEqual([{ date: yesterday, done: ['screens_in_bed'] }]);
    await expect(
      adapter.request('/api/habits/log', {
        method: 'PUT',
        body: JSON.stringify({ date: shiftIsoDate(today, 2), done: [] }),
      }),
    ).rejects.toThrow('Invalid habit log payload.');
  });
});
